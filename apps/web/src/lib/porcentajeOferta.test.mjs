// Una oferta en porcentaje en la pantalla: lo que se teclea, sus límites y los ingresos. Cifras inventadas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importeDeOferta, ofertasConCoste } from './contextoPrecioFormato.js';
import { descuadreDe, totalDe } from './desglosePrecio.js';
import { estadoPrecio, filaInicial, leerPreciosLote, ofertasConLote } from './precioEnLinea.js';
import { ayudaTexto } from './asistenteFormato.js';
import { filasRegistroPaquete, leerRegistroPaquete } from './presentacionFormato.js';
import { impuestoDe, ingresosDe, leerPorcentaje, textoIngresos, textoLimites } from './porcentajeOferta.js';

const COMISION = {
  concepto: 'Comisión de agencia',
  minimo: 0,
  maximo: 10,
  decimales: 0,
  gana: 'menor',
  base: { importe: 102_000, con_impuestos: false, incluye_porcentaje: true },
};
const oe = {
  lotes: [],
  presupuesto_base: 110_000,
  impuesto_aparte: 'IVA',
  umbral_baja: 0.1,
  precios_unitarios: [{ concepto: 'Bolsa', unidad: 'contrato', maximo: 100, cantidad: 1 }],
  porcentaje: COMISION,
};
const con = (base) => ({ ...COMISION, base: { ...COMISION.base, ...base } });

test('should_read_the_typed_percentage_with_zero_as_an_offer_and_empty_as_pending', () => {
  assert.deepEqual(
    ['2', '2 %', '0', '', '  '].map((t) => leerPorcentaje(t, COMISION).data),
    [2, 2, 0, null, null],
  );
  assert.match(leerPorcentaje('12', COMISION).error, /del 0 % al 10 %.*se excluiría/);
  assert.match(leerPorcentaje('2,5', COMISION).error, /sin decimales/);
  assert.equal(leerPorcentaje('2,5', { ...COMISION, decimales: null }).data, 2.5);
  assert.match(leerPorcentaje('dos', COMISION).error, /solo el porcentaje/);
});

test('should_save_two_percent_as_a_percentage_and_never_as_euros', () => {
  const fila = { ...filaInicial(oe, null, null), porcentaje: '2 %' };

  const { data } = leerPreciosLote(fila, oe);

  assert.deepEqual(data, { lote: null, pendiente: false, importe: null, unitarios: [], porcentaje: 2 });
  assert.equal(importeDeOferta(data, oe), null);
  assert.equal(totalDe(data, oe), null);
  assert.equal(descuadreDe(oe), null);
});

test('should_count_a_saved_zero_as_decided_and_an_old_amount_as_pending_to_replace', () => {
  const cero = { lote: null, pendiente: false, importe: null, unitarios: [], porcentaje: 0 };
  const enEuros = { lote: null, pendiente: false, importe: 107_800, unitarios: [] };

  assert.equal(estadoPrecio({ guardado: cero }), 'decidido');
  assert.equal(filaInicial(oe, null, cero).porcentaje, '0');
  assert.deepEqual(filaInicial(oe, null, enEuros), { lote: null, importe: '', unitarios: [], porcentaje: '' });
  assert.equal(leerPreciosLote(filaInicial(oe, null, null), oe).data.pendiente, true);
  // Guardar el porcentaje quita el importe de antes y conserva el coste.
  const guardadas = ofertasConCoste([enEuros], null, 900);
  assert.deepEqual(ofertasConLote(guardadas, cero), [{ ...cero, coste_estimado: 900 }]);
});

test('should_work_out_the_most_that_can_be_earned_depending_on_what_the_base_includes', () => {
  const iva = { nombre: 'IVA', tipo: 21 };

  // 102.000 con la comisión dentro: 100.000 de compra y 2.000 de comisión.
  assert.deepEqual(ingresosDe(2, COMISION), { sin: 2_000, con: null });
  assert.deepEqual(ingresosDe(2, con({ incluye_porcentaje: false })), { sin: 2_040, con: null });
  assert.deepEqual(ingresosDe(2, con({ importe: 123_420, con_impuestos: true }), iva), { sin: 2_000, con: 2_420 });
  assert.deepEqual(ingresosDe(2, con({ importe: 123_420, con_impuestos: true })), { sin: null, con: 2_420 });
  assert.deepEqual(ingresosDe(0, COMISION), { sin: 0, con: null });
  assert.equal(ingresosDe(2, con({ incluye_porcentaje: null })), null);
  assert.equal(ingresosDe(2, { ...COMISION, base: null }), null);
  assert.equal(ingresosDe(null, COMISION), null);
});

test('should_say_the_income_or_why_it_cannot_be_known', () => {
  assert.match(textoIngresos(2, COMISION), /^Ingresos: 2\.000,00\s€ sin impuestos como mucho/);
  assert.match(textoIngresos(2, con({ incluye_porcentaje: null })), /no aclara si/);
  assert.match(textoIngresos(2, { ...COMISION, base: null }), /no se pueden calcular/);
  assert.equal(textoIngresos(null, COMISION), null);
  assert.deepEqual(impuestoDe({ impuesto: { tipo: 'IGIC', porcentaje: 3 } }, oe), { nombre: 'IGIC', tipo: 3 });
  assert.equal(textoLimites(COMISION), 'Comisión de agencia: del 0 % al 10 %, sin decimales. Puntúa más el menor.');
});

test('should_register_the_percentage_in_the_notes_without_an_amount', () => {
  const registro = [
    {
      lote: '',
      importe_ofertado: null,
      presupuesto: null,
      unidad: null,
      precio_unitario: null,
      porcentaje: { concepto: 'Comisión de agencia', valor: 0 },
    },
  ];

  const filas = filasRegistroPaquete(registro);

  assert.equal(filas[0].valor, '0');
  assert.deepEqual(leerRegistroPaquete(filas, 3, '2026-12-01').cuerpos, [
    {
      lote: '',
      importe_ofertado: null,
      notas: 'Oferta en porcentaje. Comisión de agencia: 0 %.',
      paquete_version: 3,
      presentada_en: '2026-12-01',
    },
  ]);
  assert.match(leerRegistroPaquete([{ ...filas[0], valor: '' }], 3).error, /porcentaje de 0 a 100/);
});

test('should_tell_how_to_answer_when_the_question_asks_for_a_percentage', () => {
  const pregunta = { libre: 'codigo', seccion: 'precio', opciones: [{ clave: 'porcentaje', pide: 'porcentaje' }] };

  assert.match(ayudaTexto(pregunta), /solo el porcentaje.*el 0 también vale/);
  assert.match(ayudaTexto({ ...pregunta, opciones: [{ clave: 'otro', pide: 'importe' }] }), /importe sin impuestos/);
});
