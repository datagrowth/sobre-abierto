// Desde cuándo conoce la plataforma cada resultado y cada anuncio: se anota al verlo por primera vez, se conserva
// en las versiones siguientes y no existe en lo que llega del histórico ni en lo anterior a esta versión.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { abrirNucleo } from '../../src/nucleo/db.js';
import { abrirLicitaciones, guardarLicitacion, sqlConocida } from '../../src/dominios/licitaciones/store.js';
import { RESULTADOS_DESIERTOS } from '../../src/dominios/licitaciones/placsp/codigos.js';
import { licitacionSintetica, resultadoSintetico } from '../helpers/licitacion.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lic-conocidas-'));
abrirNucleo(tmp).close();
const db = abrirLicitaciones(tmp);
after(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const vista = (id: string, lote: string) =>
  (
    db.prepare('SELECT vista_en FROM adjudicaciones WHERE licitacion_id = ? AND lote = ?').get(id, lote) as {
      vista_en: string | null;
    }
  ).vista_en;
const fijar = (valor: string | null) => db.prepare('UPDATE adjudicaciones SET vista_en = ?').run(valor);
const publicadaVista = (id: string) =>
  (db.prepare('SELECT publicada_vista_en AS v FROM licitaciones WHERE id = ?').get(id) as { v: string | null }).v;

test('should_note_when_an_award_was_first_seen_and_keep_it_in_later_versions', () => {
  const ANTES = '2026-03-02T11:00:00.000Z';
  const uno = licitacionSintetica({ id: 'p-1', resultados: [resultadoSintetico({ lote: '1', codigo: '8' })] });
  guardarLicitacion(db, uno);
  assert.ok(vista('p-1', '1')! > ANTES);
  fijar(ANTES);
  const formalizada = resultadoSintetico({ lote: '1', codigo: '9', importe_sin_iva: 79_000 });
  const desierto = resultadoSintetico({ lote: '2', codigo: '3', adjudicatario_nif: null });
  const dos = { ...uno, actualizada_en: '2026-04-02T10:00:00Z', resultados: [formalizada, desierto] };
  guardarLicitacion(db, dos);
  assert.equal(vista('p-1', '1'), ANTES, 'es la misma adjudicación');
  assert.ok(vista('p-1', '2')! > ANTES, 'el desierto del lote 2 es nuevo');
  fijar(null);
  guardarLicitacion(db, dos);
  guardarLicitacion(db, dos, 'historico');
  assert.deepEqual([vista('p-1', '1'), vista('p-1', '2')], [null, null], 'lo de antes no pasa a ser nuevo');
  guardarLicitacion(db, licitacionSintetica({ id: 'p-2', resultados: [resultadoSintetico()] }), 'historico');
  assert.equal(vista('p-2', ''), null);
});

test('should_count_as_new_an_award_that_changes_winner_or_turns_into_a_void', () => {
  const ANTES = '2026-03-02T11:00:00.000Z';
  const uno = licitacionSintetica({ id: 'p-3', resultados: [resultadoSintetico({ lote: '1', codigo: '8' })] });
  guardarLicitacion(db, uno);
  fijar(ANTES);
  const otro = resultadoSintetico({ lote: '1', codigo: '8', adjudicatario_nif: 'A00000075' });
  guardarLicitacion(db, { ...uno, actualizada_en: '2026-04-02T10:00:00Z', resultados: [otro] });
  assert.ok(vista('p-3', '1')! > ANTES, 'otro adjudicatario en el mismo lote es otra adjudicación');
  fijar(ANTES);
  const desierto = resultadoSintetico({ lote: '1', codigo: '7', adjudicatario_nif: null });
  guardarLicitacion(db, { ...uno, actualizada_en: '2026-05-02T10:00:00Z', resultados: [desierto] });
  assert.ok(vista('p-3', '1')! > ANTES, 'de adjudicada a desierta es otra cosa');
});

test('should_tell_the_void_award_codes', () => {
  assert.deepEqual([...RESULTADOS_DESIERTOS].sort(), ['3', '6', '7']);
});

test('should_note_when_the_tender_notice_was_first_seen', () => {
  const ANTES = '2026-03-02T11:00:00.000Z';
  const anuncio = (id: string, publicada: string | null, actualizada = '2026-03-02T10:00:00Z') =>
    licitacionSintetica({ id, estado: 'PUB', publicada_en: publicada, actualizada_en: actualizada });
  // Un anuncio previo no trae la fecha del anuncio de licitación.
  guardarLicitacion(db, anuncio('p-10', null));
  assert.equal(publicadaVista('p-10'), null, 'sin publicada_en no hay nada que conocer');
  // Llega la versión que la trae.
  guardarLicitacion(db, anuncio('p-10', '2026-04-01', '2026-04-02T10:00:00Z'));
  assert.ok(publicadaVista('p-10')! > ANTES);
  // Las siguientes la conservan.
  db.prepare("UPDATE licitaciones SET publicada_vista_en = ? WHERE id = 'p-10'").run(ANTES);
  guardarLicitacion(db, anuncio('p-10', '2026-04-01', '2026-04-03T10:00:00Z'));
  assert.equal(publicadaVista('p-10'), ANTES, 'la misma en las siguientes');
  // Si esa versión viene del histórico, no la conoce nadie.
  guardarLicitacion(db, anuncio('p-11', '2026-04-01'), 'historico');
  assert.equal(publicadaVista('p-11'), null);
  guardarLicitacion(db, anuncio('p-12', null));
  guardarLicitacion(db, anuncio('p-12', '2026-04-01', '2026-04-02T10:00:00Z'), 'historico');
  assert.equal(publicadaVista('p-12'), null, 'recargar el histórico no la hace nueva');
  guardarLicitacion(db, anuncio('p-13', '2026-04-01'));
  assert.ok(publicadaVista('p-13')! > ANTES, 'un anuncio que entra ya con la fecha');
});

test('should_keep_the_value_of_an_award_that_turns_into_several_rows_of_the_same_lot_class_and_nif', () => {
  const ANTES = '2026-03-02T11:00:00.000Z';
  const MAS_TARDE = '2026-03-05T11:00:00.000Z';
  const filas = (id: string) =>
    (
      db.prepare('SELECT vista_en FROM adjudicaciones WHERE licitacion_id = ? ORDER BY ord').all(id) as {
        vista_en: string | null;
      }[]
    ).map((f) => f.vista_en);
  const poner = (id: string, valores: (string | null)[]) =>
    valores.forEach((v, ord) =>
      db.prepare('UPDATE adjudicaciones SET vista_en = ? WHERE licitacion_id = ? AND ord = ?').run(v, id, ord),
    );
  const uno = licitacionSintetica({ id: 'p-20', resultados: [resultadoSintetico({ lote: '1', codigo: '8' })] });
  guardarLicitacion(db, uno);
  fijar(ANTES);
  // Una fila pasa a dos con el mismo lote, clase y NIF: las dos son la que ya se conocía.
  const dos = (dia: string) => ({
    ...uno,
    actualizada_en: `2026-04-${dia}T10:00:00Z`,
    resultados: [
      resultadoSintetico({ lote: '1', codigo: '8' }),
      resultadoSintetico({ lote: '1', codigo: '9', importe_sin_iva: 79_000 }),
    ],
  });
  guardarLicitacion(db, dos('02'));
  assert.deepEqual(filas('p-20'), [ANTES, ANTES]);
  // Si ya estaba repetida con valores distintos, vale el más antiguo.
  poner('p-20', [MAS_TARDE, ANTES]);
  guardarLicitacion(db, dos('03'));
  assert.deepEqual(filas('p-20'), [ANTES, ANTES]);
  // Y si alguno era null, null.
  poner('p-20', [null, ANTES]);
  guardarLicitacion(db, dos('04'));
  assert.deepEqual(filas('p-20'), [null, null]);
  // De una a dos con la previa en null: las dos en null.
  guardarLicitacion(db, licitacionSintetica({ id: 'p-21', resultados: [resultadoSintetico({ lote: '1' })] }));
  db.prepare("UPDATE adjudicaciones SET vista_en = NULL WHERE licitacion_id = 'p-21'").run();
  guardarLicitacion(db, { ...dos('02'), id: 'p-21', atom_id: 'atom-p-21' });
  assert.deepEqual(filas('p-21'), [null, null]);
});

// Cuántas de las adjudicaciones o de los anuncios de una licitación cuentan como conocidas desde `desde`.
const cuentan = (tabla: 'a' | 'l', id: string, desde: string): number => {
  const sql =
    tabla === 'a'
      ? `SELECT COUNT(*) AS n FROM adjudicaciones a WHERE a.licitacion_id = @id AND ${sqlConocida('a.vista_en', 'a.fecha_ref')}`
      : `SELECT COUNT(*) AS n FROM licitaciones l WHERE l.id = @id AND ${sqlConocida('l.publicada_vista_en', 'l.publicada_en')}`;
  return (db.prepare(sql).get({ id, desde }) as { n: number }).n;
};
const fechaRef = (id: string) =>
  (db.prepare('SELECT fecha_ref AS f FROM adjudicaciones WHERE licitacion_id = ?').get(id) as { f: string }).f;

test('should_not_count_again_an_award_without_own_date_when_a_later_version_moves_its_reference_date', () => {
  const resultado = resultadoSintetico({ lote: '1', codigo: '8', fecha: null });
  const uno = licitacionSintetica({ id: 'p-22', resultados: [resultado] });
  guardarLicitacion(db, uno);
  assert.equal(fechaRef('p-22'), '2026-03-02', 'sin fecha propia, la de la versión');
  fijar(null);
  // Salió en el resumen del 3 de marzo (no cuenta por el día oficial); la versión de abril adelanta la fecha.
  guardarLicitacion(db, { ...uno, actualizada_en: '2026-04-02T10:00:00Z' });
  assert.equal(fechaRef('p-22'), '2026-04-02');
  assert.equal(vista('p-22', '1'), '2026-03-02T23:59:59.999Z', 'el final del día oficial anterior');
  assert.equal(cuentan('a', 'p-22', '2026-03-03T09:00:00.000Z'), 0, 'no vuelve a salir');
  guardarLicitacion(db, { ...uno, actualizada_en: '2026-05-02T10:00:00Z' });
  assert.equal(vista('p-22', '1'), '2026-03-02T23:59:59.999Z', 'ya puesta, no cambia');
});

test('should_not_count_again_a_formalization_that_brings_another_date', () => {
  const uno = licitacionSintetica({
    id: 'p-23',
    resultados: [resultadoSintetico({ lote: '1', codigo: '8', fecha: '2026-03-01' })],
  });
  guardarLicitacion(db, uno);
  fijar(null);
  const formalizada = resultadoSintetico({ lote: '1', codigo: '9', fecha: '2026-03-20' });
  guardarLicitacion(db, { ...uno, actualizada_en: '2026-04-02T10:00:00Z', resultados: [formalizada] });
  assert.equal(fechaRef('p-23'), '2026-03-20');
  assert.equal(vista('p-23', '1'), '2026-03-01T23:59:59.999Z');
  assert.equal(cuentan('a', 'p-23', '2026-03-02T09:00:00.000Z'), 0);
});

test('should_leave_the_value_null_when_the_reference_date_does_not_change_or_was_not_known', () => {
  const uno = licitacionSintetica({
    id: 'p-24',
    resultados: [resultadoSintetico({ lote: '1', codigo: '8', fecha: '2026-03-01' })],
  });
  guardarLicitacion(db, uno);
  fijar(null);
  guardarLicitacion(db, { ...uno, actualizada_en: '2026-04-02T10:00:00Z' });
  assert.equal(vista('p-24', '1'), null, 'la misma fecha oficial');
  db.prepare("UPDATE adjudicaciones SET fecha_ref = NULL WHERE licitacion_id = 'p-24'").run();
  guardarLicitacion(db, {
    ...uno,
    actualizada_en: '2026-05-02T10:00:00Z',
    resultados: [resultadoSintetico({ lote: '1', codigo: '8', fecha: '2026-03-15' })],
  });
  assert.equal(vista('p-24', '1'), null, 'sin fecha previa no hay nada que conservar');
});

test('should_not_count_again_a_tender_notice_when_a_later_version_moves_its_date', () => {
  const anuncio = (publicada: string, actualizada: string) =>
    licitacionSintetica({ id: 'p-25', estado: 'PUB', publicada_en: publicada, actualizada_en: actualizada });
  guardarLicitacion(db, anuncio('2026-04-01', '2026-04-02T10:00:00Z'), 'historico');
  assert.equal(publicadaVista('p-25'), null);
  guardarLicitacion(db, anuncio('2026-04-01', '2026-04-03T10:00:00Z'));
  assert.equal(publicadaVista('p-25'), null, 'la misma fecha oficial');
  guardarLicitacion(db, anuncio('2026-04-10', '2026-04-11T10:00:00Z'));
  assert.equal(publicadaVista('p-25'), '2026-04-01T23:59:59.999Z');
  assert.equal(cuentan('l', 'p-25', '2026-04-02T09:00:00.000Z'), 0, 'no vuelve a salir');
});

test('should_count_it_from_when_it_is_known_and_from_the_end_of_the_official_day_without_it', () => {
  const DESDE = '2026-12-06T09:00:00.000Z';
  const sql = sqlConocida('x', 'y');
  assert.equal(
    sql,
    "COALESCE(x, y || 'T23:59:59.999Z') >= @desde AND y >= date(@desde, '-60 days') AND (x IS NOT NULL OR y <= date('now', '+2 hours'))",
  );
  const cuenta = (vista: string | null, oficial: string) =>
    (
      db.prepare(`SELECT ${sql} AS pasa FROM (SELECT @vista AS x, @oficial AS y)`).get({
        desde: DESDE,
        vista,
        oficial,
      }) as { pasa: number }
    ).pasa;
  assert.equal(cuenta('2026-12-07T08:00:00.000Z', '2026-11-20'), 1, 'publicada con retraso: cuenta desde que se vio');
  assert.equal(cuenta('2026-12-05T08:00:00.000Z', '2026-12-05'), 0, 'ya salió');
  assert.equal(cuenta(null, '2026-12-07'), 1, 'sin hora vista cuenta el día oficial entero');
  assert.equal(cuenta(null, '2026-12-06'), 1, 'el mismo día que el resumen anterior, sin saber la hora');
  assert.equal(cuenta(null, '2026-12-05'), 0);
  assert.equal(cuenta('2026-12-07T08:00:00.000Z', '2026-09-01'), 0, 'lo de hace más de 60 días no vuelve');
});

// ─── Una fecha oficial futura por errata ─────────────────────────────────────

const FUTURA = '2099-03-01';
const hoy = () => new Date().toISOString().slice(0, 10);
const haceUnaHora = () => new Date(Date.now() - 3_600_000).toISOString();
const conFecha = (id: string, fecha: string, actualizada: string) =>
  licitacionSintetica({
    id,
    actualizada_en: actualizada,
    publicada_en: fecha,
    resultados: [resultadoSintetico({ lote: '1', codigo: '8', fecha })],
  });

test('should_not_count_an_unseen_one_with_a_future_official_date', () => {
  guardarLicitacion(db, conFecha('p-30', FUTURA, '2026-04-01T10:00:00Z'), 'historico');
  assert.deepEqual([vista('p-30', '1'), publicadaVista('p-30')], [null, null]);
  assert.deepEqual([cuentan('a', 'p-30', haceUnaHora()), cuentan('l', 'p-30', haceUnaHora())], [0, 0]);
});

test('should_count_an_unseen_one_with_the_official_date_of_today', () => {
  guardarLicitacion(db, conFecha('p-31', hoy(), '2026-04-01T10:00:00Z'), 'historico');
  assert.deepEqual([vista('p-31', '1'), publicadaVista('p-31')], [null, null]);
  assert.deepEqual([cuentan('a', 'p-31', haceUnaHora()), cuentan('l', 'p-31', haceUnaHora())], [1, 1]);
});

test('should_not_store_a_time_later_than_now_when_a_future_official_date_is_corrected', () => {
  guardarLicitacion(db, conFecha('p-32', FUTURA, '2026-04-01T10:00:00Z'), 'historico');
  const antes = new Date().toISOString();
  guardarLicitacion(db, conFecha('p-32', hoy(), '2026-04-02T10:00:00Z'));
  const despues = new Date().toISOString();
  for (const v of [vista('p-32', '1')!, publicadaVista('p-32')!])
    assert.ok(v >= antes && v <= despues, `la hora de ahora, no la del día de la errata: ${v}`);
  assert.deepEqual([cuentan('a', 'p-32', antes), cuentan('l', 'p-32', antes)], [1, 1], 'sale en el siguiente');
  const manana = new Date(Date.now() + 86_400_000).toISOString();
  assert.deepEqual([cuentan('a', 'p-32', manana), cuentan('l', 'p-32', manana)], [0, 0], 'y en los de después, no');
});
