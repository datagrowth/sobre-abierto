import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ajusteVigente,
  conAjuste,
  descuadreDe,
  preciosDerivados,
  textoDerivados,
  textoDescuadre,
  textoTotal,
  totalDe,
} from './desglosePrecio.js';

const BOLSA = { concepto: 'Bolsa de horas', unidad: 'hora', maximo: 25, cantidad: 80 };
const oferta = (p = {}) => ({ lotes: [], presupuesto_base: 10_000, precios_unitarios: [BOLSA], ...p });
const llano = (t) => t.replace(/\s/g, ' ');

// Los mismos casos que tests/licitaciones/desglosePrecio.test.ts del servidor.
test('should_give_the_same_mismatch_as_the_server', () => {
  assert.deepEqual(descuadreDe(oferta()), { suma: 2_000, presupuesto: 10_000, diferencia: 8_000 });
  assert.deepEqual(descuadreDe(oferta({ presupuesto_base: 1_500 })), {
    suma: 2_000,
    presupuesto: 1_500,
    diferencia: -500,
  });
  assert.equal(descuadreDe(oferta({ presupuesto_base: 2_020 })), null, 'hasta un 1 % es redondeo');
  assert.notEqual(descuadreDe(oferta({ presupuesto_base: 2_030 })), null);
});

test('should_not_compare_when_something_is_missing_or_the_offer_covers_several_lots', () => {
  for (const oe of [
    null,
    oferta({ precios_unitarios: [] }),
    oferta({ presupuesto_base: null }),
    oferta({ precios_unitarios: [{ ...BOLSA, cantidad: null }] }),
    oferta({ precios_unitarios: [{ ...BOLSA, maximo: null }] }),
    oferta({ lotes: ['1', '2'] }),
  ])
    assert.equal(descuadreDe(oe), null);
});

test('should_say_what_is_missing_or_left_over_in_euros', () => {
  assert.match(
    llano(textoDescuadre(descuadreDe(oferta()))),
    /^El desglose suma 2\.000,00 € y el presupuesto es 10\.000,00 €: faltan 8\.000,00 €\./,
  );
  assert.match(llano(textoDescuadre(descuadreDe(oferta({ presupuesto_base: 1_500 })))), /: sobran 500,00 €\./);
  assert.equal(textoDescuadre(null), null);
});

const FIJA = { tipo: 'fija', concepto: 'Importe cerrado del pliego', importe: 8_000 };
const SERVICIO = { concepto: 'Servicio anual', unidad: 'contrato', maximo: 24_000, cantidad: 1 };
const HORAS = { concepto: 'Horas extra', unidad: 'hora', maximo: 30, cantidad: 200 };

test('should_give_the_total_with_the_fixed_part_and_the_tax', () => {
  const oe = {
    lotes: [],
    presupuesto_base: 34_500,
    impuesto_aparte: 'IVA',
    precios_unitarios: [SERVICIO, HORAS],
    partes_fijas: [{ concepto: 'Bolsa de materiales', importe: 4_500 }],
  };
  const precios = {
    importe: null,
    unitarios: [
      { concepto: 'Servicio anual', precio: 20_400 },
      { concepto: 'Horas extra', precio: 25.5 },
    ],
  };

  assert.equal(
    llano(textoTotal(totalDe(precios, oe))),
    'Total sin impuestos: 30.000,00 € (25.500,00 € que ofertas y 4.500,00 € fijos del pliego) · baja del 13,04 % · con IVA del 21 %: 36.300,00 €',
  );
  assert.match(
    llano(textoTotal(totalDe(precios, oe, { impuesto: { tipo: 'IGIC', porcentaje: null } }))),
    /con IGIC del 7 %: 32\.100,00 €$/,
    'manda el impuesto decidido',
  );
  assert.equal(totalDe({ importe: null, unitarios: [precios.unitarios[0]] }, oe), null, 'falta un precio');
});

test('should_not_call_total_the_sum_of_an_incomplete_breakdown', () => {
  const t = textoTotal(totalDe({ importe: null, unitarios: [{ concepto: 'Bolsa de horas', precio: 20 }] }, oferta()));

  assert.equal(llano(t), 'Suma de las líneas leídas, sin impuestos: 1.600,00 €. No es el total.');
});

test('should_apply_an_adjustment_only_while_exactly_that_amount_is_missing', () => {
  assert.equal(descuadreDe(conAjuste(oferta(), FIJA)), null);
  const otra = oferta({ presupuesto_base: 12_000 });
  assert.equal(conAjuste(otra, FIJA), otra);
  assert.equal(ajusteVigente(otra, FIJA), null);
});

test('should_derive_each_line_with_the_same_discount_as_the_single_amount', () => {
  const oe = conAjuste(oferta(), { ...FIJA, tipo: 'ofertada', concepto: 'Resto del contrato' });

  assert.equal(
    llano(textoDerivados(preciosDerivados(9_000, oe))),
    'Con la misma baja, cada línea del pliego queda en: Bolsa de horas, 22,50 € por hora; Resto del contrato, 7.200,00 €.',
  );
  assert.deepEqual(preciosDerivados(null, oe), []);
  assert.deepEqual(preciosDerivados(9_000, oferta()), [], 'por líneas no se deriva nada');
});
