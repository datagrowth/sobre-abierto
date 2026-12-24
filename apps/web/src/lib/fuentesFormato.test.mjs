import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FUENTES_PLACSP,
  fuentesDelEstado,
  lineasProcedencia,
  NOMBRE_FUENTE,
  soloAMano,
  textoDetalles,
  textoHuecos,
  textoMotivo,
} from './fuentesFormato.js';

const PLACSP = { fuente: 'perfiles', url: 'https://placsp.example/1' };
const BOE = { fuente: 'boe', url: 'https://boe.example/1' };

test('should_name_every_source_and_keep_the_gazette_out_of_placsp', () => {
  assert.equal(NOMBRE_FUENTE.boe, 'Boletín Oficial del Estado (BOE)');
  assert.deepEqual(Object.keys(FUENTES_PLACSP), ['perfiles', 'agregadas']);
});

test('should_say_how_many_tenders_still_lack_their_documents', () => {
  assert.equal(textoDetalles(null), null);
  assert.equal(textoDetalles({ pendientes: 0, fallidos: 0 }), null);
  assert.match(textoDetalles({ pendientes: 1, fallidos: 0 }), /^1 oportunidad espera sus pliegos y criterios\./);
  assert.match(textoDetalles({ pendientes: 12, fallidos: 2 }), /^12 oportunidades esperan .* los de 2 oportunidades: /);
});

test('should_not_promise_a_night_reading_when_the_platform_admits_any_hour', () => {
  assert.equal(textoDetalles({ pendientes: 0, fallidos: 0 }, 'euskadi'), null);
  assert.equal(
    textoDetalles({ pendientes: 1, fallidos: 2 }, 'euskadi'),
    '1 ficha por leer: se sigue en la próxima vuelta. 2 fichas no se han podido leer: míralas en la plataforma.',
  );
});

test('should_find_the_sources_with_the_ingestion_running_or_stopped', () => {
  const fuentes = { boe: {} };
  assert.equal(fuentesDelEstado({ ingesta: { estado: { fuentes } } }), fuentes);
  assert.equal(fuentesDelEstado({ ingesta: { estado: null, fuentes } }), fuentes);
  assert.deepEqual(fuentesDelEstado(null), {});
});

test('should_say_nothing_when_placsp_is_the_only_source', () => {
  assert.deepEqual(lineasProcedencia({ ...PLACSP, procedencia: [PLACSP] }), []);
  assert.deepEqual(lineasProcedencia(PLACSP), [], 'una respuesta sin procedencia no rompe la ficha');
});

test('should_warn_when_only_the_gazette_has_announced_it', () => {
  const [linea, ...mas] = lineasProcedencia({ fuente: 'boe', url: PLACSP.url, procedencia: [BOE] });
  assert.deepEqual(mas, []);
  assert.match(linea.texto, /solo la ha anunciado el BOE/);
  assert.deepEqual(
    linea.enlaces.map((e) => e.url),
    [PLACSP.url, BOE.url],
  );
});

test('should_cite_the_portal_it_was_read_from_and_the_date_of_its_data', () => {
  const madrid = { fuente: 'madrid', url: 'https://madrid.example/1', actualizada_en: '2026-12-18T09:30:00+01:00' };
  const texto = (...procedencia) => lineasProcedencia({ ...procedencia[0], procedencia }).map((l) => l.texto);
  const [sola, ...mas] = texto(madrid);
  assert.deepEqual(mas, []);
  assert.match(sola, /Comunidad de Madrid, datos del [^.]*18 dic[^.]*\. La PLACSP todavía no la ha recogido\.$/);
  const agregada = { fuente: 'agregadas', url: madrid.url };
  const [enLasDos, ...otras] = texto(agregada, madrid);
  assert.deepEqual(otras, [], 'no repite que viene de una plataforma autonómica');
  assert.match(enLasDos, /La PLACSP también la recoge\.$/);
  assert.match(texto({ ...madrid, fuente: 'cataluna' })[0], /^Plataforma .* de Catalunya, datos del /);
});

test('should_tell_the_gazette_apart_from_the_platform_that_publishes_it', () => {
  // La trajo antes el BOE: sigue siendo de la PLACSP en cuanto la entrega.
  const textos = (f) => lineasProcedencia(f).map((l) => l.texto);
  assert.deepEqual(textos({ fuente: 'boe', url: PLACSP.url, procedencia: [BOE, PLACSP] }), [
    'También la ha anunciado el BOE.',
  ]);
  const agregada = { fuente: 'agregadas', url: 'https://ccaa.example/1' };
  assert.deepEqual(textos({ ...agregada, procedencia: [agregada, BOE] }), [
    'Publicada en una plataforma autonómica o local, agregada a la PLACSP.',
    'También la ha anunciado el BOE.',
  ]);
});

test('should_say_that_a_person_added_it_and_whether_a_source_has_brought_it_since', () => {
  const MANUAL = { fuente: 'manual', url: null };
  const textos = (...procedencia) => lineasProcedencia({ ...MANUAL, url: PLACSP.url, procedencia }).map((l) => l.texto);
  assert.match(textos(MANUAL)[0], /^Añadida a mano: .*ninguna fuente/);
  assert.equal(textos(MANUAL).length, 1);
  assert.deepEqual(textos(MANUAL, PLACSP), ['Se añadió a mano antes de que llegara por su fuente.']);
  assert.match(textos(MANUAL, BOE)[0], /solo la ha anunciado el BOE/, 'el BOE sigue siendo la única fuente');
  assert.match(textos(MANUAL, { fuente: 'agregadas', url: null })[0], /^Publicada en una plataforma autonómica/);
  assert.equal(soloAMano({ ...MANUAL, procedencia: [MANUAL] }), true);
  assert.equal(soloAMano({ ...MANUAL, procedencia: [MANUAL, PLACSP] }), false);
  assert.equal(soloAMano({ ...PLACSP, procedencia: [PLACSP] }), false);
});

const AHORA = Date.parse('2026-12-22T10:00:00Z');
const REVISADOS = { fuente: 'perfiles', desde: '2026-09-23', hasta: '2026-12-19' };

test('should_name_the_suspicious_days_with_what_came_in_and_what_is_usual', () => {
  const dias = [
    { dia: '2026-12-03', entradas: 0, habitual: 410 },
    { dia: '2026-12-09', entradas: 1012, habitual: 4390.5 },
  ];
  assert.deepEqual(textoHuecos({ ...REVISADOS, dias }, AHORA), {
    hay: true,
    texto: 'mié 9 dic (1012; lo normal son unas 4391), jue 3 dic (ninguna; lo normal son unas 410).',
  });
});

test('should_not_give_a_usual_figure_when_the_source_usually_brings_nothing', () => {
  const dias = [{ dia: '2026-12-03', entradas: 0, habitual: 0 }];
  assert.equal(textoHuecos({ ...REVISADOS, dias }, AHORA).texto, 'jue 3 dic (ninguna).');
});

test('should_list_the_latest_suspicious_days_and_count_the_rest', () => {
  const dias = ['01', '02', '03', '04', '07', '09', '10', '11', '14', '15'].map((d) => ({
    dia: `2026-12-${d}`,
    entradas: 0,
    habitual: 0,
  }));
  const { texto } = textoHuecos({ ...REVISADOS, dias }, AHORA);
  assert.match(texto, /^mar 15 dic \(ninguna\), lun 14 dic/);
  assert.match(texto, /jue 3 dic \(ninguna\) y 2 más\.$/);
});

test('should_say_what_was_looked_at_when_no_day_is_suspicious', () => {
  assert.deepEqual(textoHuecos({ ...REVISADOS, dias: [] }, AHORA), {
    hay: false,
    texto: 'Sin días sospechosos entre el mié 23 sept y el sáb 19 dic.',
  });
  assert.match(textoHuecos({ ...REVISADOS, hasta: '2026-08-01', dias: [] }, AHORA).texto, /^Sin revisar todavía/);
});

test('should_say_why_each_interval_was_asked_for', () => {
  assert.equal(textoMotivo('bloqueo_feed'), 'bloqueo automático');
  assert.equal(textoMotivo('hueco'), 'días sospechosos');
  assert.equal(textoMotivo('relectura'), 'relectura mensual');
  for (const motivo of ['manual', 'incidencia']) assert.equal(textoMotivo(motivo), 'reconciliación solicitada');
});
