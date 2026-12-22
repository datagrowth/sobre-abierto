import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { abrirNucleo } from '../../src/nucleo/db.js';
import { guardarDeFuente, retirarDeFuente } from '../../src/dominios/licitaciones/observaciones.js';
import type { LicitacionData } from '../../src/dominios/licitaciones/placsp/mapper.js';
import { aplicarPagina } from '../../src/dominios/licitaciones/sincronizar.js';
import { abrirLicitaciones, obtenerLicitacion, type Db } from '../../src/dominios/licitaciones/store.js';
import { licitacion } from '../helpers/sinteticas.js';

const ficha = (id: string) =>
  `https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&idEvl=${encodeURIComponent(`${id}==`)}`;
const EVL = 'Ab+/cdEFghIJklMNopQRst';

function base(t: TestContext): Db {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'observaciones-'));
  abrirNucleo(dir).close();
  const db = abrirLicitaciones(dir);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return db;
}

function entrada(
  fuente: LicitacionData['fuente'],
  id: string,
  dia: string,
  cambios: Partial<LicitacionData> = {},
): LicitacionData {
  const l = licitacion({ titulo: `Servicio de datos (${fuente})`, publicada: dia, limite: '2027-01-15T14:00:00' });
  return { ...l, id, atom_id: `atom:${id}`, fuente, url: ficha(EVL), ...cambios };
}
const cuenta = (db: Db, tabla: string) => db.prepare(`SELECT COUNT(*) FROM ${tabla}`).pluck().get();

test('should_store_placsp_only_tenders_without_a_copy_per_source', (t) => {
  const db = base(t);
  assert.deepEqual(guardarDeFuente(db, entrada('perfiles', 'p-1', '2026-12-01')), { id: 'p-1', guardado: 'nueva' });
  assert.equal(guardarDeFuente(db, entrada('perfiles', 'p-1', '2026-12-02')).guardado, 'actualizada');
  assert.equal(cuenta(db, 'licitacion_fuentes'), 0);
});

test('should_keep_one_tender_and_its_first_id_whichever_source_comes_first', (t) => {
  for (const orden of [
    ['perfiles', 'boe'],
    ['boe', 'perfiles'],
  ] as const) {
    const db = base(t);
    const de = {
      perfiles: entrada('perfiles', 'p-1', '2026-12-01', { valor_estimado: null }),
      boe: entrada('boe', 'b-1', '2026-12-03', { valor_estimado: 500 }),
    };
    for (const f of orden) guardarDeFuente(db, de[f]);
    const primera = de[orden[0]];
    assert.equal(cuenta(db, 'licitaciones'), 1);
    const fila = obtenerLicitacion(db, primera.id)!;
    assert.deepEqual([fila.atom_id, fila.fuente], [primera.atom_id, primera.fuente]);
    assert.deepEqual([fila.titulo, fila.valor_estimado], ['Servicio de datos (perfiles)', 500]);
    assert.equal(guardarDeFuente(db, de.boe).guardado, 'igual', 'repetir una versión no cambia nada');
  }
});

test('should_update_the_tender_when_its_first_source_publishes_again', (t) => {
  const db = base(t);
  guardarDeFuente(db, entrada('boe', 'b-1', '2026-12-03'));
  guardarDeFuente(db, entrada('perfiles', 'p-1', '2026-12-04'));
  const r = guardarDeFuente(db, entrada('perfiles', 'p-1', '2026-12-05', { estado: 'ADJ' }));
  assert.deepEqual(r, { id: 'b-1', guardado: 'actualizada' });
  assert.equal(obtenerLicitacion(db, 'b-1')!.estado, 'ADJ');
  const vieja = guardarDeFuente(db, entrada('perfiles', 'p-1', '2026-12-01', { estado: 'PUB' }));
  assert.deepEqual(vieja, { id: 'b-1', guardado: 'igual' });
});

test('should_follow_an_entry_that_its_platform_publishes_again_under_another_number', (t) => {
  const db = base(t);
  guardarDeFuente(db, entrada('agregadas', 'a-1', '2026-12-01'));
  const r = guardarDeFuente(db, entrada('agregadas', 'a-2', '2026-12-10', { estado: 'EV' }));
  assert.deepEqual(r, { id: 'a-1', guardado: 'actualizada' });
  assert.equal(obtenerLicitacion(db, 'a-1')!.estado, 'EV');
  // La entrada vieja se retira después: la que la sustituyó sigue viva.
  assert.equal(retirarDeFuente(db, 'atom:a-1', '2026-12-11T10:00:00Z', 'Cierre'), null);
  assert.equal(obtenerLicitacion(db, 'a-1')!.borrada_en, null);
});

test('should_keep_the_republished_tender_alive_when_the_old_entry_is_cancelled', (t) => {
  const db = base(t);
  const estado = () => {
    const f = obtenerLicitacion(db, 'p-1')!;
    return [f.estado, f.fecha_limite, f.borrada_en];
  };
  const nueva = { fecha_limite: '2027-01-30T14:00:00' };
  guardarDeFuente(db, entrada('perfiles', 'p-1', '2026-12-01'));
  guardarDeFuente(db, entrada('perfiles', 'p-2', '2026-12-05', nueva));
  // Se anula y se retira la publicación vieja, no la que la sustituyó.
  assert.equal(guardarDeFuente(db, entrada('perfiles', 'p-1', '2026-12-06', { estado: 'ANUL' })).guardado, 'igual');
  assert.equal(retirarDeFuente(db, 'atom:p-1', '2026-12-07T10:00:00Z', 'Cierre'), null);
  assert.deepEqual(estado(), ['PUB', '2027-01-30T14:00:00', null]);
  // Y al anular la nueva, la vieja no la devuelve a la vida.
  guardarDeFuente(db, entrada('perfiles', 'p-2', '2026-12-20', { ...nueva, estado: 'ANUL' }));
  assert.equal(estado()[0], 'ANUL');
});

test('should_not_revive_a_cancelled_tender_with_its_older_entry', (t) => {
  const db = base(t);
  guardarDeFuente(db, entrada('perfiles', 'p-1', '2026-12-01'));
  guardarDeFuente(db, entrada('perfiles', 'p-2', '2026-12-05'));
  guardarDeFuente(db, entrada('perfiles', 'p-2', '2026-12-10', { estado: 'ANUL' }));
  assert.equal(obtenerLicitacion(db, 'p-1')!.estado, 'ANUL');
});

test('should_join_a_new_source_to_the_latest_of_two_tenders_already_repeated', (t) => {
  const db = base(t);
  guardarDeFuente(db, entrada('agregadas', 'a-1', '2026-12-01', { url: ficha('A'.repeat(22)) }));
  guardarDeFuente(db, entrada('agregadas', 'a-2', '2026-12-05'));
  db.prepare(
    "INSERT INTO licitacion_claves SELECT clave, 'a-1' FROM licitacion_claves WHERE licitacion_id='a-2'",
  ).run();
  assert.equal(guardarDeFuente(db, entrada('boe', 'b-1', '2026-12-06')).id, 'a-2');
  assert.equal(cuenta(db, 'licitaciones'), 2);
});

test('should_not_join_tenders_without_an_exact_key', (t) => {
  const db = base(t);
  guardarDeFuente(db, entrada('perfiles', 'p-1', '2026-12-01', { url: null, expediente: '2026/07' }));
  guardarDeFuente(db, entrada('boe', 'b-1', '2026-12-02', { url: null, expediente: '2026/07' }));
  assert.equal(cuenta(db, 'licitaciones'), 2);
});

test('should_keep_a_withdrawal_when_another_source_still_mentions_the_tender', (t) => {
  const db = base(t);
  guardarDeFuente(db, entrada('perfiles', 'p-1', '2026-12-01'));
  assert.equal(retirarDeFuente(db, 'atom:p-1', '2026-12-05T10:00:00Z', 'Cierre'), 'p-1');
  guardarDeFuente(db, entrada('boe', 'b-1', '2026-12-09'));
  assert.equal(obtenerLicitacion(db, 'p-1')!.borrada_motivo, 'Cierre');
  // Solo la reabre quien la retiró, con una versión posterior.
  guardarDeFuente(db, entrada('perfiles', 'p-1', '2026-12-10'));
  assert.equal(obtenerLicitacion(db, 'p-1')!.borrada_en, null);
  assert.equal(retirarDeFuente(db, 'atom:p-1', '2026-12-12T10:00:00Z', 'Cierre'), 'p-1');
  assert.equal(retirarDeFuente(db, 'atom:p-1', '2026-12-12T10:00:00Z', 'Cierre'), null, 'la misma baja no cambia nada');
});

test('should_still_flag_unread_documents_after_joining_an_old_reading', (t) => {
  const db = base(t);
  guardarDeFuente(db, entrada('perfiles', 'p-1', '2026-12-01'));
  db.prepare("UPDATE licitaciones SET datos = json_set(datos, '$.mapper', 1)").run();
  guardarDeFuente(db, entrada('boe', 'b-1', '2026-12-02'));
  const { mapper } = JSON.parse(obtenerLicitacion(db, 'p-1')!.datos) as { mapper: unknown };
  assert.equal(mapper, 1);
});

test('should_report_the_change_of_a_followed_tender_with_its_own_id', (t) => {
  const db = base(t);
  aplicarPagina(db, { altas: [entrada('boe', 'b-1', '2026-12-01')], bajas: [] });
  db.prepare(
    "INSERT INTO oportunidades (licitacion_id, estado, creada_en, actualizada_en) VALUES ('b-1', 'en_preparacion', '', '')",
  ).run();
  const cambiadas = aplicarPagina(db, {
    altas: [entrada('perfiles', 'p-1', '2026-12-02', { estado: 'ANUL' })],
    bajas: [],
  });
  assert.deepEqual(cambiadas, ['b-1']);
  const avisos = db.prepare("SELECT recurso, datos FROM eventos WHERE tipo = 'licitacion.estado'").all() as {
    recurso: string;
    datos: string;
  }[];
  assert.equal(avisos.length, 1);
  assert.equal(avisos[0]!.recurso, 'b-1');
  assert.deepEqual(JSON.parse(avisos[0]!.datos), {
    de: 'PUB',
    a: 'ANUL',
    titulo: 'Servicio de datos (perfiles)',
  });
});
