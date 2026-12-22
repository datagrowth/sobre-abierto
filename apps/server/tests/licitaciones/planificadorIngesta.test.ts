import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { on } from 'node:events';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { abrirNucleo } from '../../src/nucleo/db.js';
import { abrirLicitaciones, guardarSyncEstado, syncEstado } from '../../src/dominios/licitaciones/store.js';
import { pedirRecuperacion } from '../../src/dominios/licitaciones/recuperacionIntervalos.js';
import { FUENTES } from '../../src/dominios/licitaciones/placsp/fuentes.js';
import {
  PlanificadorIngesta,
  agendaSqlite,
  retrasoFuente,
} from '../../src/dominios/licitaciones/planificadorIngesta.js';
import type { FuenteActiva } from '../../src/dominios/licitaciones/fuentes.js';
import type { DesdeIngesta } from '../../src/dominios/licitaciones/protocolo.js';

function reloj() {
  let ahora = Date.parse('2026-10-01T10:00:00Z');
  let secuencia = 0;
  const tareas = new Map<number, { cuando: number; hacer: () => void }>();
  return {
    ahora: () => ahora,
    programar(hacer: () => void, ms: number) {
      const id = ++secuencia;
      tareas.set(id, { cuando: ahora + ms, hacer });
      return () => tareas.delete(id);
    },
    avanzar(ms = 0) {
      ahora += ms;
      for (const [id, tarea] of tareas) {
        if (tarea.cuando > ahora) continue;
        tareas.delete(id);
        tarea.hacer();
      }
    },
  };
}

test('should_let_the_second_feed_progress_while_the_first_is_waiting_for_network_and_queue_manual_requests', async () => {
  const r = reloj();
  const visitas: FuenteActiva[] = [];
  let resolver: (() => void) | null = null;
  const p = new PlanificadorIngesta({
    fuentes: ['perfiles', 'agregadas'],
    intervaloMs: () => 60_000,
    ahora: r.ahora,
    programar: r.programar,
    ejecutar: async (f) => {
      visitas.push(f);
      if (f === 'perfiles' && visitas.filter((v) => v === f).length === 1)
        await new Promise<void>((fin) => {
          resolver = fin;
        });
      return { error: null };
    },
  });
  p.iniciar();
  r.avanzar();
  await setImmediate();
  assert.deepEqual(visitas, ['perfiles', 'agregadas']);
  assert.equal(p.estado().perfiles?.en_curso, true);
  assert.equal(p.estado().agregadas?.en_curso, false);
  p.pedir();
  p.pedir(); // varias peticiones pendientes se unen, nunca se ejecutan en paralelo.
  r.avanzar();
  await setImmediate();
  assert.equal(visitas.filter((v) => v === 'perfiles').length, 1);
  assert.equal(p.estado().perfiles?.manual_pendiente, true);
  assert.equal(visitas.filter((v) => v === 'agregadas').length, 2);
  (resolver as (() => void) | null)?.();
  await setImmediate();
  r.avanzar();
  await setImmediate();
  assert.equal(visitas.filter((v) => v === 'perfiles').length, 2);
  assert.equal(p.estado().perfiles?.manual_pendiente, false);
  p.parar();
});

test('should_isolate_thrown_errors_respect_retry_after_even_for_manual_requests_and_reset_backoff_on_success', async () => {
  const r = reloj();
  const visitas: FuenteActiva[] = [];
  const p = new PlanificadorIngesta({
    fuentes: ['perfiles', 'agregadas'],
    intervaloMs: () => 60_000,
    ahora: r.ahora,
    programar: r.programar,
    azar: () => 0.5,
    ejecutar: async (f) => {
      visitas.push(f);
      const n = visitas.filter((v) => v === f).length;
      if (f === 'perfiles' && n === 1) return { error: 'HTTP 429', reintentarDespuesMs: 180_000 };
      if (f === 'agregadas' && n === 1) throw new Error('red privada');
      return { error: null };
    },
  });
  p.iniciar();
  r.avanzar();
  await setImmediate();
  assert.equal(p.estado().perfiles?.fallos, 1);
  assert.equal(p.estado().agregadas?.fallos, 1);
  p.pedir();
  r.avanzar(60_000);
  await setImmediate();
  assert.equal(visitas.filter((v) => v === 'perfiles').length, 1);
  assert.equal(p.estado().perfiles?.manual_pendiente, true);
  assert.equal(visitas.filter((v) => v === 'agregadas').length, 2);
  assert.equal(p.estado().agregadas?.fallos, 0);
  r.avanzar(120_000);
  await setImmediate();
  assert.equal(visitas.filter((v) => v === 'perfiles').length, 2);
  assert.equal(p.estado().perfiles?.fallos, 0);
  p.parar();
});

test('should_bound_exponential_backoff_and_honor_retry_after_as_a_minimum', () => {
  assert.equal(retrasoFuente(60_000, 1, 0.5), 60_000);
  assert.equal(retrasoFuente(60_000, 2, 0.5), 120_000);
  assert.ok(retrasoFuente(60_000, 200, 1) <= 6 * 60 * 60_000);
  assert.equal(retrasoFuente(60_000, 1, 0, 360_000), 360_000);
});

test('should_resume_manual_requests_and_the_provider_cooldown_after_reopening_the_database', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agenda-'));
  abrirNucleo(dir).close();
  let db = abrirLicitaciones(dir);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const r = reloj();
  let llamadas = 0;
  const crear = () =>
    new PlanificadorIngesta({
      fuentes: ['perfiles'],
      intervaloMs: () => 60_000,
      ahora: r.ahora,
      programar: r.programar,
      persistencia: agendaSqlite(db),
      ejecutar: async () => (++llamadas === 1 ? { error: 'HTTP 429', reintentarDespuesMs: 180_000 } : { error: null }),
    });
  let p = crear();
  p.iniciar();
  r.avanzar();
  await setImmediate();
  // El servidor registra una petición aun si el hilo muere antes de recibir el mensaje.
  agendaSqlite(db).pedir(['perfiles']);
  p.parar();
  db.close();
  db = abrirLicitaciones(dir);
  p = crear();
  p.iniciar();
  r.avanzar(60_000);
  await setImmediate();
  assert.equal(llamadas, 1);
  assert.equal(p.estado().perfiles?.manual_pendiente, true);
  r.avanzar(120_000);
  await setImmediate();
  assert.equal(llamadas, 2);
  assert.equal(p.estado().perfiles?.manual_pendiente, false);
  p.parar();
});

test('should_isolate_failure_to_claim_a_source_in_the_persistent_agenda', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agenda-fallo-'));
  abrirNucleo(dir).close();
  const db = abrirLicitaciones(dir);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  db.exec(`CREATE TRIGGER fallo BEFORE UPDATE ON ingesta_planificacion
    WHEN NEW.fuente='perfiles' AND NEW.en_curso=1 BEGIN SELECT RAISE(ABORT, 'fallo de agenda'); END`);
  const r = reloj();
  const visitas: FuenteActiva[] = [];
  const p = new PlanificadorIngesta({
    fuentes: ['perfiles', 'agregadas'],
    intervaloMs: () => 60_000,
    ahora: r.ahora,
    programar: r.programar,
    azar: () => 0.5,
    persistencia: agendaSqlite(db),
    ejecutar: async (f) => {
      visitas.push(f);
      return { error: null };
    },
  });
  p.iniciar();
  r.avanzar();
  await setImmediate();
  assert.deepEqual(visitas, ['agregadas']);
  assert.equal(p.estado().perfiles?.fallos, 1);
  db.exec('DROP TRIGGER fallo');
  r.avanzar(60_000);
  await setImmediate();
  assert.equal(visitas.includes('perfiles'), true);
  p.parar();
});

test('should_ask_each_source_at_its_own_pace', async () => {
  const r = reloj();
  const visitas: FuenteActiva[] = [];
  const p = new PlanificadorIngesta({
    fuentes: ['agregadas', 'boe'],
    intervaloMs: (f) => (f === 'boe' ? 180_000 : 60_000),
    ahora: r.ahora,
    programar: r.programar,
    ejecutar: async (f) => {
      visitas.push(f);
      return { error: null };
    },
  });
  p.iniciar();
  for (const ms of [0, 60_000, 60_000, 60_000]) {
    r.avanzar(ms);
    await setImmediate();
  }
  assert.equal(visitas.filter((f) => f === 'agregadas').length, 4);
  assert.equal(visitas.filter((f) => f === 'boe').length, 2);
  p.parar();
});

test('should_ingest_the_healthy_feed_in_the_real_worker_while_the_other_download_is_still_outstanding', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agenda-hilo-'));
  abrirNucleo(dir).close();
  abrirLicitaciones(dir).close();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const red = path.join(dir, 'red.mjs');
  fs.writeFileSync(
    red,
    `
    globalThis.fetch = async (url) => {
      if (String(url).includes('sindicacion_643')) return await new Promise(() => {});
      return new Response('<feed xmlns="http://www.w3.org/2005/Atom" xmlns:at="http://purl.org/atompub/tombstones/1.0"><at:deleted-entry ref="https://contrataciondelestado.es/sindicacion/PlataformasAgregadasSinMenores/1" when="2026-10-01T10:00:00Z"/></feed>');
    };
  `,
  );
  const hilo = new Worker(new URL('../../src/dominios/licitaciones/worker.ts', import.meta.url), {
    execArgv: ['--import', 'tsx', '--import', pathToFileURL(red).href],
    workerData: {
      dataDir: dir,
      fuentes: ['perfiles', 'agregadas'],
      maxPaginas: 1,
      syncMinutos: 30,
      historicoTodo: false,
    },
  });
  try {
    for await (const [msg] of on(hilo, 'message', { signal: AbortSignal.timeout(30_000) })) {
      const m = msg as DesdeIngesta;
      if (m.type === 'fatal') assert.fail(m.error);
      if (m.type !== 'estado' || !m.estado.fuentes.agregadas?.hasta) continue;
      assert.equal(m.estado.planificacion?.perfiles?.en_curso, true);
      assert.equal(m.estado.fuentes.perfiles?.hasta, null);
      assert.equal(m.estado.fuentes.agregadas.hasta, '2026-10-01T10:00:00Z');
      break;
    }
  } finally {
    await hilo.terminate();
  }
});

test('should_keep_observing_the_feed_if_the_archive_queue_is_full_and_retry_the_interval_after_capacity_returns', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agenda-saturada-'));
  abrirNucleo(dir).close();
  const db = abrirLicitaciones(dir);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const fecha = (hora: number) => `2024-10-01T${hora}:00:00Z`;
  const trabajo = {
    desde: fecha(13),
    objetivo: fecha(19),
    siguiente: FUENTES.perfiles.feed,
    ultimo_avance: null,
    estado: 'bloqueada' as const,
    motivo: 'Corte sin verificar.',
    paginas: 0,
    intentos: 3,
    rechazadas: 0,
  };
  guardarSyncEstado(db, {
    ...syncEstado(db, 'perfiles'),
    hasta: fecha(14),
    hasta_observado: fecha(19),
    cobertura_desde: fecha(12),
    recuperacion: trabajo,
  });
  for (let i = 0; i < 64; i++) {
    const dia = new Date(Date.UTC(2024, 0, i + 1)).toISOString().slice(0, 10);
    assert.equal(
      pedirRecuperacion(db, { fuente: 'agregadas', desde: dia, hasta: dia, motivo: 'manual', repetir: false }).error,
      null,
    );
  }
  db.exec("UPDATE recuperacion_piezas SET estado='esperando', proximo_intento='9999-12-31'");
  const red = path.join(dir, 'red.mjs');
  fs.writeFileSync(
    red,
    `
    globalThis.fetch = async (url) => {
      if (!String(url).endsWith('.atom')) return new Response(null, {status:503});
      return new Response('<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>https://contrataciondelestado.es/sindicacion/licitacionesPerfilContratante/20</id><updated>${fecha(20)}</updated><title>Novedad</title><ContractFolderStatus><ContractFolderStatusCode>PUB</ContractFolderStatusCode></ContractFolderStatus></entry><entry><id>https://contrataciondelestado.es/sindicacion/licitacionesPerfilContratante/12</id><updated>${fecha(12)}</updated><title>Anterior</title><ContractFolderStatus><ContractFolderStatusCode>PUB</ContractFolderStatusCode></ContractFolderStatus></entry></feed>');
    };
  `,
  );
  const vuelta = async () => {
    const hilo = new Worker(new URL('../../src/dominios/licitaciones/worker.ts', import.meta.url), {
      execArgv: ['--import', 'tsx', '--import', pathToFileURL(red).href],
      workerData: { dataDir: dir, fuentes: ['perfiles'], maxPaginas: 1, syncMinutos: 30, historicoTodo: false },
    });
    try {
      for await (const [msg] of on(hilo, 'message', { signal: AbortSignal.timeout(10_000) })) {
        const m = msg as DesdeIngesta;
        if (m.type === 'fatal') assert.fail(m.error);
        if (m.type === 'estado' && m.estado.fuentes.perfiles?.ultima && !m.estado.planificacion?.perfiles?.en_curso)
          return m.estado.fuentes.perfiles;
      }
      assert.fail('No termino la vuelta.');
    } finally {
      await hilo.terminate();
    }
  };
  const observada = await vuelta();
  assert.equal(observada.hasta_observado, fecha(20));
  assert.equal(observada.hasta, fecha(14));
  assert.deepEqual(observada.recuperacion, trabajo);
  assert.match(observada.ultimo_error ?? '', /registrar/);
  assert.ok(db.prepare("SELECT 1 FROM licitaciones WHERE id='p-20'").get());
  // Liberamos una pieza y simulamos el transcurso del backoff, sin borrar el checkpoint.
  db.exec(
    "UPDATE recuperacion_piezas SET estado='parcial' WHERE intervalo=1; UPDATE ingesta_planificacion SET proxima_ms=0, no_antes_ms=0",
  );
  const recuperada = await vuelta();
  assert.equal(recuperada.recuperacion, null);
  assert.equal(recuperada.hasta, fecha(19));
  assert.ok(
    db.prepare("SELECT 1 FROM recuperacion_intervalos WHERE fuente='perfiles' AND motivo='bloqueo_feed'").get(),
  );
});
