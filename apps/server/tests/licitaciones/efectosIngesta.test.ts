import assert from 'node:assert/strict';
import { on } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { Worker } from 'node:worker_threads';
import { abrirNucleo } from '../../src/nucleo/db.js';
import { abrirLicitaciones, guardarLicitacion, type Db } from '../../src/dominios/licitaciones/store.js';
import { crearLotes, tocaCribar } from '../../src/dominios/licitaciones/criba.js';
import { prefiltrar } from '../../src/dominios/licitaciones/prefiltro.js';
import { aplicarEfectosIngesta, encolarEfectoIngesta } from '../../src/dominios/licitaciones/efectosIngesta.js';
import type { DesdeIngesta } from '../../src/dominios/licitaciones/protocolo.js';
import { licitacion } from '../helpers/sinteticas.js';

const ahora = Date.parse('2026-10-02T10:00:00Z');
const abierta = { titulo: 'Servicio de datos', publicada: '2026-10-01', limite: '2026-11-01T10:00:00' };

function baseTemporal(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'efectos-'));
  abrirNucleo(dir).close();
  let db = abrirLicitaciones(dir);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return {
    db,
    dir,
    reiniciar() {
      db.close();
      db = abrirLicitaciones(dir);
      return db;
    },
  };
}

function pendientes(db: Db) {
  return db.prepare('SELECT COUNT(*) FROM ingesta_efectos_pendientes').pluck().get();
}

test('should_retry_prefilter_and_lot_review_together_after_a_failure_before_acknowledgement', (t) => {
  const base = baseTemporal(t);
  let db = base.db;
  const nueva = licitacion(abierta);
  const previa = licitacion(abierta);
  guardarLicitacion(db, previa);
  assert.equal(prefiltrar(db, [previa.id], ahora), 1);
  db.prepare(`UPDATE oportunidades SET lotes_prefiltro = '["1"]' WHERE licitacion_id = ?`).run(previa.id);
  db.transaction(() => {
    guardarLicitacion(db, nueva);
    db.prepare("UPDATE licitaciones SET presentacion_lotes = '2' WHERE id = ?").run(previa.id);
    encolarEfectoIngesta(db, nueva.id);
    encolarEfectoIngesta(db, previa.id);
    encolarEfectoIngesta(db, nueva.id);
  })();
  db = base.reiniciar();
  const oportunidades = () =>
    db.prepare('SELECT licitacion_id, lotes_prefiltro FROM oportunidades ORDER BY licitacion_id').all();
  assert.equal(pendientes(db), 2);
  db.exec(`CREATE TEMP TRIGGER fallo BEFORE DELETE ON ingesta_efectos_pendientes
    BEGIN SELECT RAISE(ABORT, 'fallo al confirmar'); END`);
  assert.equal(aplicarEfectosIngesta(db, ahora).error?.code, 'efectos_ingesta_fallidos');
  assert.equal(pendientes(db), 2);
  assert.deepEqual(oportunidades(), [{ licitacion_id: previa.id, lotes_prefiltro: '["1"]' }]);

  db = base.reiniciar();
  assert.equal(aplicarEfectosIngesta(db, ahora).data?.candidatas, 1);
  assert.equal(pendientes(db), 0);
  assert.deepEqual(oportunidades(), [
    { licitacion_id: nueva.id, lotes_prefiltro: null },
    { licitacion_id: previa.id, lotes_prefiltro: null },
  ]);
  // Si el hilo cae antes de avisar, la vuelta del servidor encuentra las candidatas sin lote.
  db = base.reiniciar();
  assert.equal(aplicarEfectosIngesta(db, ahora).data?.candidatas, 0);
  assert.equal(tocaCribar(db, 2, 1, ahora), true);
  assert.equal(crearLotes(db, 2).length, 1);
  assert.deepEqual(crearLotes(db, 2), []);
});

test('should_commit_pending_work_in_bounded_batches_and_resume_the_remainder', (t) => {
  const base = baseTemporal(t);
  const db = base.db;
  db.transaction(() => {
    for (let i = 0; i < 101; i++) {
      const l = licitacion(abierta);
      guardarLicitacion(db, l);
      encolarEfectoIngesta(db, l.id);
    }
  })();
  assert.deepEqual(aplicarEfectosIngesta(db, ahora).data, { candidatas: 100, quedan: true });
  const reabierta = base.reiniciar();
  assert.equal(pendientes(reabierta), 1);
  assert.deepEqual(aplicarEfectosIngesta(reabierta, ahora).data, { candidatas: 1, quedan: false });
  assert.equal(pendientes(reabierta), 0);
});

test('should_isolate_a_broken_record_and_continue_with_healthy_rows_in_this_and_the_next_batch', (t) => {
  const { db } = baseTemporal(t);
  const primera = licitacion(abierta);
  guardarLicitacion(db, primera);
  encolarEfectoIngesta(db, primera.id);
  db.transaction(() => {
    for (let i = 0; i < 100; i++) {
      const l = licitacion(abierta);
      guardarLicitacion(db, l);
      encolarEfectoIngesta(db, l.id);
    }
  })();
  db.exec(`CREATE TEMP TRIGGER fallo BEFORE DELETE ON ingesta_efectos_pendientes
    WHEN OLD.rowid = 1 BEGIN SELECT RAISE(ABORT, 'fallo en el primer registro'); END`);
  const tanda = aplicarEfectosIngesta(db, ahora);
  assert.deepEqual(tanda.data, {
    candidatas: 99,
    quedan: true,
    fallo: { cantidad: 1, causa: 'SQLITE_CONSTRAINT_TRIGGER' },
  });
  assert.equal(pendientes(db), 2);
  assert.deepEqual(aplicarEfectosIngesta(db, ahora, tanda.data.fallo.cantidad).data, { candidatas: 1, quedan: false });
  assert.equal(pendientes(db), 1);
  assert.equal(db.prepare('SELECT 1 FROM oportunidades WHERE licitacion_id = ?').get(primera.id), undefined);
  db.exec('DROP TRIGGER fallo');
  assert.equal(aplicarEfectosIngesta(db, ahora).data?.candidatas, 1);
  assert.equal(pendientes(db), 0);
});

test('should_retry_in_the_worker_without_network_or_repeated_notifications_after_startup_failure', async (t) => {
  const { db, dir } = baseTemporal(t);
  const l = licitacion({ ...abierta, limite: '2099-01-01T10:00:00' });
  guardarLicitacion(db, l);
  encolarEfectoIngesta(db, l.id);
  db.exec(`CREATE TRIGGER fallo BEFORE INSERT ON oportunidades
    BEGIN SELECT RAISE(ABORT, 'contenido privado del filtro'); END`);
  const hilo = new Worker(new URL('../../src/dominios/licitaciones/worker.ts', import.meta.url), {
    execArgv: ['--import', 'tsx'],
    workerData: { dataDir: dir, fuentes: [], maxPaginas: 1, syncMinutos: 30, historicoTodo: false },
    stderr: true,
    env: { ...process.env, NODE_ENV: 'development', LOG_LEVEL: 'error' },
  });
  let errores = '';
  hilo.stderr.setEncoding('utf8').on('data', (s: string) => {
    errores += s;
  });
  let vueltas = 0;
  const avisos: number[] = [];
  try {
    for await (const [msg] of on(hilo, 'message', { signal: AbortSignal.timeout(45_000) })) {
      const m = msg as DesdeIngesta;
      if (m.type === 'fatal') assert.fail(m.error);
      if (m.type === 'candidatas') avisos.push(m.nuevas);
      if (m.type !== 'estado') continue;
      vueltas++;
      assert.equal(pendientes(db), vueltas === 1 ? 1 : 0);
      assert.deepEqual(avisos, vueltas === 1 ? [] : [1]);
      if (vueltas === 1) db.exec('DROP TRIGGER fallo');
      if (vueltas === 3) break;
      hilo.postMessage({ type: 'sync' });
    }
  } finally {
    await hilo.terminate();
  }
  assert.match(errores, /SQLITE_CONSTRAINT_TRIGGER/);
  assert.doesNotMatch(errores, /contenido privado del filtro/);
});
