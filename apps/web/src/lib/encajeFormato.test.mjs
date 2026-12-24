import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filasEncaje, pieEncaje, resumenEncaje, textoEncaje, totalEncaje } from './encajeFormato.js';

const PESOS = [
  ['tematica', 'Tema y opinión de Hermes', 0.3],
  ['solvencia', 'Solvencia y medios', 0.2],
  ['competencia', 'Competencia', 0.15],
  ['economia', 'Economía', 0.15],
  ['capacidad', 'Capacidad', 0.1],
  ['historial', 'Historial', 0.1],
];
/** El encaje como lo manda el servidor, con la nota de 0 a 100 de cada criterio en el orden de PESOS. */
const encaje = (valor, notas, cambios = {}) => ({
  valor,
  elegible: true,
  etiqueta: null,
  semaforo: { color: 'verde', motivo: 'Cumplimos los 5 requisitos evaluados.' },
  tope: null,
  componentes: PESOS.map(([clave, etiqueta, peso], i) => ({
    ...{ clave, etiqueta, peso, valor: notas[i], detalle: 'De dónde sale', de_hermes: clave === 'tematica' },
  })),
  ...cambios,
});
const NO_ELEGIBLE = {
  elegible: false,
  etiqueta: 'no elegible',
  semaforo: { color: 'rojo', motivo: 'No cumplimos un requisito excluyente.' },
  tope: 20,
};
const ENCAJE = encaje(70, [70, 83, 80, null, 100, 0]);
const enPuntos = (e) => filasEncaje(e).map((f) => [f.etiqueta, f.puntos ?? f.chip.texto]);

test('should_say_the_encaje_with_its_closure_when_not_eligible', () => {
  assert.equal(textoEncaje(ENCAJE), 'Encaje 70');
  assert.equal(
    textoEncaje({ ...ENCAJE, valor: 20, elegible: false, etiqueta: 'no elegible' }),
    'Encaje 20 · no elegible',
  );
  assert.equal(textoEncaje({ ...ENCAJE, valor: null }), null);
  assert.equal(textoEncaje(null), null);
});

test('should_say_the_points_of_each_criterion_out_of_its_maximum', () => {
  assert.deepEqual(enPuntos(ENCAJE), [
    ['Elegibilidad', 'Cumple'],
    ['Tema y opinión de Hermes', '21 de 30'],
    ['Solvencia y medios', '16,6 de 20'],
    ['Competencia', '12 de 15'],
    ['Economía', 'Sin datos'],
    ['Capacidad', '10 de 10'],
    ['Historial', '0 de 10'],
  ]);
  assert.equal(totalEncaje(ENCAJE), '59,6 de 85 → 70');
  assert.deepEqual(pieEncaje(ENCAJE), [
    'Economía no tiene datos y no cuenta: el máximo baja de 100 a 85. El encaje es lo conseguido sobre ese máximo: 59,6 de 85 equivale a 70 de 100.',
  ]);
});

test('should_add_up_to_the_encaje_when_every_criterion_has_data', () => {
  const e = encaje(72, [100, 50, 60, 100, 67, 13]);
  assert.equal(totalEncaje(e), '72 de 100 → 72');
  assert.deepEqual(pieEncaje(e), ['El encaje es la suma de los puntos, redondeada.']);
});

test('should_explain_the_cap_when_there_is_a_requirement_we_do_not_meet', () => {
  // Los mismos puntos que el ejemplo, pero con un excluyente que no cumplimos
  const e = { ...ENCAJE, ...NO_ELEGIBLE, valor: 20 };
  assert.deepEqual(filasEncaje(e)[0].chip, { texto: 'Tope 20', tono: 'impide' });
  assert.equal(filasEncaje(e)[0].detalle, 'No cumplimos un requisito excluyente.');
  assert.equal(totalEncaje(e), '59,6 de 85 → 20');
  assert.equal(
    pieEncaje(e).at(-1),
    'Los puntos darían 70, pero hay un excluyente que no cumplimos y el encaje se queda en 20.',
  );

  // Con todos los datos no dice que el encaje sea la suma, porque el tope la recorta
  assert.deepEqual(pieEncaje(encaje(20, [100, 50, 60, 100, 67, 13], NO_ELEGIBLE)), [
    'Los puntos darían 72, pero hay un excluyente que no cumplimos y el encaje se queda en 20.',
  ]);

  // Con menos puntos que el tope, el tope no cambia nada
  const bajo = encaje(9, [0, 0, 60, 0, 0, 0], NO_ELEGIBLE);
  assert.equal(totalEncaje(bajo), '9 de 100 → 9');
  assert.equal(
    pieEncaje(bajo).at(-1),
    'Hay un excluyente que no cumplimos: aunque sumara más, el encaje no pasaría de 20.',
  );
});

test('should_say_that_the_eligibility_is_still_to_be_confirmed', () => {
  const e = { ...ENCAJE, semaforo: { color: 'ambar', motivo: '2 por confirmar.' } };
  assert.deepEqual(filasEncaje(e)[0].chip, { texto: 'Por confirmar', tono: 'riesgo' });
  assert.equal(filasEncaje(e)[0].detalle, '2 por confirmar.');
  assert.equal(
    filasEncaje({ ...ENCAJE, semaforo: null })[0].chip.texto,
    'Por confirmar',
    'sin evaluar tampoco se sabe',
  );
});

test('should_show_one_decimal_only_when_needed_and_a_total_that_adds_up', () => {
  // 12,45 y 5,55 se ven como 12,5 y 5,6: el total suma lo que se ve
  const e = encaje(58, [33, 50, 83, 37, 100, 100]);
  assert.deepEqual(
    enPuntos(e).map(([, p]) => p),
    ['Cumple', '9,9 de 30', '10 de 20', '12,5 de 15', '5,6 de 15', '10 de 10', '10 de 10'],
  );
  assert.equal(totalEncaje(e), '58 de 100 → 58');
});

test('should_always_explain_the_number_the_server_gives', () => {
  // El servidor suma con decimales binarios: 66,49999… se queda en 66
  const justo = encaje(66, [84, 43, 80, 27, 100, null]);
  assert.match(pieEncaje(justo)[0], /59,9 de 90 equivale a 66 de 100\.$/);

  // Las filas redondeadas suman 59,5; con los puntos exactos son 59,4
  const redondeado = encaje(59, [100, 0, 85, 79, 33, 15]);
  assert.equal(totalEncaje(redondeado), '59,5 de 100 → 59');
  assert.deepEqual(pieEncaje(redondeado), [
    'El encaje es la suma de los puntos, redondeada.',
    'Cada fila se redondea a un decimal: con los puntos exactos sale 59.',
  ]);
});

test('should_name_every_criterion_without_data', () => {
  const e = encaje(70, [70, 83, 80, null, 100, null]);
  assert.match(pieEncaje(e)[0], /^Economía e Historial no tienen datos y no cuentan: el máximo baja de 100 a 75\./);
});

test('should_not_give_a_total_without_any_data', () => {
  const nada = encaje(null, [null, null, null, null, null, null]);
  assert.equal(totalEncaje(nada), null);
  assert.deepEqual(pieEncaje(nada), ['Todavía no hay datos de ningún criterio.']);
  assert.deepEqual([filasEncaje(null), totalEncaje(null), pieEncaje(null)], [[], null, []]);
});

test('should_sum_up_the_breakdown_in_the_same_points_for_the_list', () => {
  assert.equal(
    resumenEncaje(ENCAJE),
    'Tema y opinión de Hermes 21 de 30 · Solvencia y medios 16,6 de 20 · Competencia 12 de 15 · Economía sin datos · Capacidad 10 de 10 · Historial 0 de 10 · Total 59,6 de 85 → 70',
  );
  assert.match(resumenEncaje({ ...ENCAJE, ...NO_ELEGIBLE, valor: 20 }), /Total 59,6 de 85 → 20, por un excluyente$/);
  assert.match(resumenEncaje(encaje(9, [0, 0, 60, 0, 0, 0], NO_ELEGIBLE)), /Total 9 de 100 → 9$/, 'el tope no recorta');
  assert.equal(resumenEncaje(null), '');
});
