import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accionDonde, buscable, explicacion } from './porQueNoSale.js';

const AHORA = Date.parse('2026-10-22T08:00:00Z');
const item = (lugar, pestana = null, motivos = []) => ({ lugar, pestana, motivos });
const motivo = (codigo, valor = null) => ({ codigo, valor });
const texto = (x) => explicacion(x, AHORA);

test('should_say_where_it_is_and_offer_to_go_there', () => {
  assert.equal(texto(item('pestana', 'descartadas')), 'Está en Descartadas.');
  assert.deepEqual(accionDonde(item('pestana', 'descartadas')), {
    texto: 'Ver en Descartadas',
    pestana: 'descartadas',
  });
  assert.equal(texto(item('pestana', 'desiertas')), 'Está en Desiertas.');
  assert.equal(texto(item('pipeline')), 'Está en el Pipeline.');
  assert.deepEqual(accionDonde(item('pipeline')), { texto: 'Ver el Pipeline', ruta: ['pipeline'] });
  assert.equal(texto(item('presentadas')), 'Está en Presentadas, en el Pipeline.');
  assert.deepEqual(accionDonde(item('presentadas')), {
    texto: 'Ver Presentadas',
    ruta: ['pipeline', 'presentadas'],
  });
  assert.equal(accionDonde(item('fuera')), null);
  assert.equal(accionDonde(item('oculta', 'por_revisar', [motivo('importe', 10)])), null, 'allí tampoco se vería');
});

test('should_tell_the_filters_of_the_screen_from_those_of_the_settings', () => {
  const importe = [motivo('importe', 50_000)];
  assert.equal(
    texto(item('oculta', 'por_revisar', importe)),
    'Está en Por revisar, pero la esconden los filtros de esta pantalla: su importe (50.000\u00a0€) se sale de los límites.',
  );
  assert.equal(
    texto(item('fuera', null, importe)),
    'La tenemos, pero los filtros de Ajustes la dejan fuera: su importe (50.000\u00a0€) se sale de los límites.',
  );
});

test('should_put_every_reason_in_words', () => {
  const razon = (codigo, valor) => texto(item('fuera', null, [motivo(codigo, valor)])).split('dejan fuera: ')[1];
  assert.equal(razon('tema', '45000000'), 'ni su CPV (45000000) ni su título casan con los CPV y palabras elegidos.');
  assert.equal(
    razon('tema', '45000000,71000000,72000000,73000000'),
    'ni sus CPV (45000000, 71000000, 72000000 y 1 más) ni su título casan con los CPV y palabras elegidos.',
  );
  assert.equal(razon('tema_lotes', null), 'ninguno de sus lotes casa con los CPV y palabras elegidos.');
  assert.equal(razon('tema', null), 'su título no casa con las palabras elegidas y no publica su CPV.');
  assert.equal(razon('importe', null), 'ningún lote de los que encajan entra en los límites de importe.');
  assert.equal(razon('comunidad', 'ES705'), 'es de Canarias.');
  assert.equal(razon('comunidad', null), 'no dice de qué comunidad es.');
  assert.equal(razon('tipo', 'Obras'), 'es un contrato de tipo «Obras».');
  assert.equal(razon('tipo', null), 'no dice de qué tipo de contrato es.');
  assert.equal(razon('palabras', 'limpieza'), 'lleva «limpieza», una de las palabras que descartan.');
  assert.equal(razon('idioma', 'ca'), 'está escrita en catalán.');
  assert.equal(razon('opinion', 'descartar'), 'la opinión de Hermes es «Descarta».');
  assert.equal(razon('valoracion', null), 'no consta que cumpla lo marcado en «Qué puntúa».');
});

test('should_join_several_reasons_in_one_sentence', () => {
  assert.equal(
    texto(item('fuera', null, [motivo('importe', 50_000), motivo('comunidad', 'ES300')])),
    'La tenemos, pero los filtros de Ajustes la dejan fuera: su importe (50.000\u00a0€) se sale de los límites; es de Madrid.',
  );
});

test('should_not_say_that_some_lots_match_after_saying_that_none_does', () => {
  assert.match(
    texto(item('fuera', null, [motivo('tema_lotes'), motivo('importe')])),
    /elegidos; ninguno de sus lotes entra en los límites de importe\.$/,
  );
});

test('should_say_it_closed_before_blaming_any_filter', () => {
  const cerrada = motivo('cerrada', '2026-10-21T14:00:00');
  assert.equal(texto(item('fuera', null, [cerrada])), 'La tenemos, pero cerró el mié 21 oct.');
  assert.equal(
    texto(item('fuera', null, [cerrada, motivo('comunidad', 'ES300')])),
    'La tenemos, pero cerró el mié 21 oct. Además, los filtros de Ajustes la dejan fuera: es de Madrid.',
  );
  assert.equal(
    texto(item('oculta', 'por_revisar', [cerrada, motivo('importe', 1)])),
    'Estaba en Por revisar, pero cerró el mié 21 oct.',
  );
  assert.equal(texto(item('fuera', null, [motivo('cerrada')])), 'La tenemos, pero ya no admite ofertas.');
  assert.equal(
    texto(item('fuera', null, [motivo('retirada', '2026-10-20T09:00:00Z')])),
    'La tenemos, pero su plataforma la retiró el mar 20 oct.',
  );
  assert.match(texto(item('fuera', null, [motivo('sin_plazo')])), /no publica su plazo, y sin él no entra sola\.$/);
  assert.equal(
    texto(item('oculta', 'por_revisar', [motivo('sin_plazo')])),
    'Estaba en Por revisar, pero no publica su plazo, y sin él no sale en la lista.',
  );
});

test('should_say_it_enters_on_its_own_when_no_filter_stops_it', () => {
  assert.equal(
    texto(item('fuera')),
    'La tenemos y cumple los filtros de Ajustes: entrará sola en la próxima vuelta de la ingesta.',
  );
});

test('should_ask_only_with_something_to_look_for', () => {
  for (const t of ['', ' ', 'a', ' a ', '--', '¿?']) assert.equal(buscable(t), false, t);
  for (const t of ['ab', '7/26', ' faros ']) assert.equal(buscable(t), true, t);
});
