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

test('should_count_it_from_when_it_is_known_and_from_the_end_of_the_official_day_without_it', () => {
  const DESDE = '2026-12-06T09:00:00.000Z';
  const sql = sqlConocida('x', 'y');
  assert.equal(sql, "COALESCE(x, y || 'T23:59:59.999Z') >= @desde AND y >= date(@desde, '-60 days')");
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
