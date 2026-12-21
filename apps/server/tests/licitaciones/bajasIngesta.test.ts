import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { abrirNucleo } from '../../src/nucleo/db.js';
import { FUENTES } from '../../src/dominios/licitaciones/placsp/fuentes.js';
import { procesarPagina } from '../../src/dominios/licitaciones/sincronizar.js';
import { procesarAtomHistorico } from '../../src/dominios/licitaciones/historico.js';
import {
  abrirLicitaciones,
  guardarLicitacion,
  marcarBorrada,
  obtenerLicitacion,
} from '../../src/dominios/licitaciones/store.js';
import { licitacion } from '../helpers/sinteticas.js';

function base(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bajas-ingesta-'));
  abrirNucleo(dir).close();
  let db = abrirLicitaciones(dir);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return {
    get db() {
      return db;
    },
    reiniciar() {
      db.close();
      db = abrirLicitaciones(dir);
    },
  };
}

function ejemplo() {
  return licitacion({ titulo: 'Servicio de datos de ejemplo', publicada: '2026-10-01', limite: '2026-10-30T12:00:00' });
}

test('should_keep_a_removal_received_before_the_tender_through_restarts_and_same_version', (t) => {
  const b = base(t);
  const l = ejemplo();
  const cuando = '2026-10-01T10:00:00Z';
  marcarBorrada(b.db, l.atom_id, cuando, 'ANULADA');
  b.reiniciar();
  guardarLicitacion(b.db, l);
  assert.equal(obtenerLicitacion(b.db, l.id)?.borrada_motivo, 'ANULADA');
  guardarLicitacion(b.db, { ...l, actualizada_en: '2026-10-01T12:00:00+02:00' });
  assert.equal(obtenerLicitacion(b.db, l.id)?.borrada_motivo, 'ANULADA');
  guardarLicitacion(b.db, { ...l, actualizada_en: '2026-10-01T10:00:01Z' });
  assert.equal(obtenerLicitacion(b.db, l.id)?.borrada_en, null);
});

test('should_compare_removal_instants_not_lexical_timestamps_and_keep_duplicate_removals_idempotent', (t) => {
  const { db } = base(t);
  const l = { ...ejemplo(), actualizada_en: '2026-10-01T07:00:00Z' };
  guardarLicitacion(db, l);
  marcarBorrada(db, l.atom_id, '2026-10-01T10:00:00+02:00', 'CERRADA');
  marcarBorrada(db, l.atom_id, '2026-10-01T09:00:00Z', 'ANULADA');
  assert.equal(obtenerLicitacion(db, l.id)?.borrada_motivo, 'ANULADA');
  marcarBorrada(db, l.atom_id, '2026-10-01T10:00:00+01:00', 'CERRADA');
  assert.equal(obtenerLicitacion(db, l.id)?.borrada_motivo, 'ANULADA');
  guardarLicitacion(db, l);
  assert.equal(obtenerLicitacion(db, l.id)?.borrada_motivo, 'ANULADA');
});

test('should_not_apply_an_old_removal_after_a_newer_tender_version', (t) => {
  const { db } = base(t);
  const l = ejemplo();
  guardarLicitacion(db, l);
  marcarBorrada(db, l.atom_id, '2026-10-01T09:00:00Z', 'CERRADA');
  assert.equal(obtenerLicitacion(db, l.id)?.borrada_en, null);
});

test('should_report_same_timestamp_changes_but_not_identical_replays', (t) => {
  const { db } = base(t);
  const l = ejemplo();
  assert.equal(guardarLicitacion(db, l), 'nueva');
  assert.equal(guardarLicitacion(db, l), 'igual');
  const cambio = { ...l, titulo: 'Servicio de datos corregido' };
  assert.equal(guardarLicitacion(db, cambio), 'actualizada');
  assert.equal(obtenerLicitacion(db, l.id)?.titulo, cambio.titulo);
  assert.equal(guardarLicitacion(db, { ...cambio, actualizada_en: '2026-10-01T12:00:00+02:00' }), 'igual');
});

function pagina(estado: string, fecha: string) {
  return `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
    <updated>${fecha}</updated><entry>
    <id>https://contrataciondelestado.es/sindicacion/licitacionesPerfilContratante/999999</id>
    <title>Servicio de datos de ejemplo</title><updated>${fecha}</updated>
    <ContractFolderStatus><ContractFolderID>EXP-9</ContractFolderID>
    <ContractFolderStatusCode>${estado}</ContractFolderStatusCode>
    <ProcurementProject><TypeCode>2</TypeCode></ProcurementProject></ContractFolderStatus>
    </entry></feed>`;
}

test('should_emit_state_change_only_for_the_effective_version_and_never_for_an_old_replay', (t) => {
  const { db } = base(t);
  const fecha = '2026-10-01T10:00:00Z';
  procesarPagina(db, FUENTES.perfiles, pagina('PUB', fecha));
  db.prepare(
    "INSERT INTO oportunidades (licitacion_id, estado, creada_en, actualizada_en) VALUES ('p-999999', 'nueva', ?, ?)",
  ).run(fecha, fecha);
  const eventos = () =>
    (db.prepare("SELECT COUNT(*) AS n FROM eventos WHERE tipo = 'licitacion.estado'").get() as { n: number }).n;
  procesarPagina(db, FUENTES.perfiles, pagina('ADJ', '2026-10-01T09:00:00Z'));
  assert.equal(eventos(), 0);
  procesarPagina(db, FUENTES.perfiles, pagina('ADJ', fecha));
  assert.equal(eventos(), 1);
  procesarPagina(db, FUENTES.perfiles, pagina('ADJ', fecha));
  assert.equal(eventos(), 1);
});

function seguida(db: ReturnType<typeof abrirLicitaciones>) {
  const fecha = '2026-10-01T11:00:00Z';
  procesarPagina(db, FUENTES.perfiles, pagina('PUB', fecha));
  db.prepare(
    "INSERT INTO oportunidades (licitacion_id, estado, creada_en, actualizada_en) VALUES ('p-999999', 'nueva', ?, ?)",
  ).run(fecha, fecha);
  return () => db.prepare("SELECT COUNT(*) FROM eventos WHERE tipo = 'licitacion.estado'").pluck().get();
}

test('should_not_emit_a_state_change_for_a_version_hidden_by_a_removal', (t) => {
  const { db } = base(t);
  const eventos = seguida(db);
  marcarBorrada(
    db,
    'https://contrataciondelestado.es/sindicacion/licitacionesPerfilContratante/999999',
    '2026-10-01T18:00:00Z',
    'CERRADA',
  );
  procesarPagina(db, FUENTES.perfiles, pagina('ADJ', '2026-10-01T16:00:00Z'));
  assert.equal(eventos(), 0);
  assert.ok(obtenerLicitacion(db, 'p-999999')?.borrada_en);
});

test('should_emit_only_the_effective_final_state_for_multiple_versions_in_a_replayed_page', (t) => {
  const { db } = base(t);
  const eventos = seguida(db);
  const fecha = '2026-10-01T16:00:00Z';
  const xml = pagina('ADJ', fecha).replace(
    '</feed>',
    pagina('EV', fecha).match(/<entry>[\s\S]*?<\/entry>/)![0] + '</feed>',
  );
  procesarPagina(db, FUENTES.perfiles, xml);
  assert.equal(eventos(), 1);
  procesarPagina(db, FUENTES.perfiles, xml);
  assert.equal(eventos(), 1);
});

test('should_reject_invalid_historical_versions_and_removals_from_other_collections', (t) => {
  const { db } = base(t);
  seguida(db);
  const atomId = 'https://contrataciondelestado.es/sindicacion/licitacionesPerfilContratante/999999';
  const sector = { todo: true, cpvs: [], palabras: [] };
  const baja = `<feed><at:deleted-entry ref="${atomId}" when="2026-10-01T18:00:00Z"/></feed>`;
  assert.equal(procesarAtomHistorico(db, FUENTES.agregadas, baja, sector).errores, 1);
  assert.equal(obtenerLicitacion(db, 'p-999999')?.borrada_en, null);
  marcarBorrada(db, atomId, '2026-10-01T18:00:00Z', 'CERRADA');
  const r = procesarAtomHistorico(db, FUENTES.perfiles, pagina('ADJ', 'fecha-invalida-2026'), sector);
  assert.equal(r.errores, 1);
  assert.ok(obtenerLicitacion(db, 'p-999999')?.borrada_en);
});
