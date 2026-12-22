import { test } from 'node:test';
import assert from 'node:assert/strict';
import { descuadreDe, textoDescuadre } from './desglosePrecio.js';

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
