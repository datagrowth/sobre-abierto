// El total de un lote con lo que el pliego ya da fijo y con un importe global: lo que se oferta, lo que se suma y la
// baja son la misma cuenta en las decisiones, los documentos y el registro. Cifras inventadas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conAjuste, conAjustes, descuadreDe } from '../../src/dominios/licitaciones/oferta/partesPrecio.js';
import {
  bajaDeLote,
  importeDeLote,
  normalizarOfertas,
  preciosDerivados,
  problemasDePrecios,
  type OfertaLoteData,
} from '../../src/dominios/licitaciones/oferta/preciosOferta.js';
import { ofertaDeLote } from '../../src/dominios/licitaciones/oferta/guionLotes.js';
import { valoresATeclear } from '../../src/dominios/licitaciones/oferta/paqueteTextos.js';
import type { DecisionesData } from '../../src/dominios/licitaciones/oferta/decisiones.js';
import type { GuionBaseData, OfertaEconomicaLoteData } from '../../src/dominios/licitaciones/oferta/guion.js';

const BOLSA = { concepto: 'Bolsa de horas', unidad: 'hora', maximo: 25, cantidad: 80 };
const SERVICIO = { concepto: 'Servicio anual', unidad: 'contrato', maximo: 24_000, cantidad: 1 };
const HORAS = { concepto: 'Horas extra', unidad: 'hora', maximo: 30, cantidad: 200 };

const oferta = (p: Partial<OfertaEconomicaLoteData> = {}): OfertaEconomicaLoteData => ({
  lotes: [],
  formula: 'P = 40 × (Om / O)',
  presupuesto_base: 10_000,
  impuesto_aparte: 'IVA',
  umbral_anormalidad: null,
  modelo: 'Anexo II',
  archivo: 'Sobre 2',
  documento: 'PCAP.pdf',
  pagina: 7,
  precios_unitarios: [BOLSA],
  ...p,
});
const guion = (oe: OfertaEconomicaLoteData) =>
  ({
    archivos: [{ nombre: 'Sobre 2', contenido: '', documentos: [] }],
    memoria: null,
    automaticos: [],
    ofertas_economicas: [oe],
    lotes: [],
  }) as unknown as GuionBaseData;
const decidida = (p: Partial<OfertaLoteData> = {}): OfertaLoteData => ({
  lote: null,
  pendiente: false,
  importe: null,
  unitarios: [],
  ...p,
});
const decisiones = (o: OfertaLoteData) =>
  ({
    lotes: [],
    equipo: [],
    automaticos: [],
    herramientas: [],
    enfoque: '',
    ofertas: [o],
  }) as unknown as DecisionesData;
const valores = (o: OfertaLoteData, oe: OfertaEconomicaLoteData) =>
  Object.fromEntries(valoresATeclear(decisiones(o), guion(oe)).map((v) => [v.concepto, v.valor.split(' (')[0]]));

// 24.000 + 6.000 que se ofertan y 4.500 que pone el pliego: 34.500 de presupuesto.
const CON_FIJA = oferta({
  presupuesto_base: 34_500,
  precios_unitarios: [SERVICIO, HORAS],
  partes_fijas: [{ concepto: 'Bolsa de materiales', importe: 4_500 }],
});
const PRECIOS = decidida({
  unitarios: [
    { concepto: 'Servicio anual', precio: 20_400 },
    { concepto: 'Horas extra', precio: 25.5 },
  ],
});
const GLOBAL = oferta({
  importe_global: true,
  precios_unitarios: [{ concepto: 'Mantenimiento', unidad: 'contrato', maximo: 8_000, cantidad: 1 }, BOLSA],
});

test('should_add_the_fixed_part_to_the_total_and_measure_the_discount_on_the_whole', () => {
  assert.equal(importeDeLote(PRECIOS, CON_FIJA), 30_000);
  assert.equal(Math.round(bajaDeLote(PRECIOS, CON_FIJA)! * 10_000) / 100, 13.04);
  assert.equal(descuadreDe(CON_FIJA), null, 'las partes fijas también cuentan para el presupuesto');
});

test('should_give_the_total_the_fixed_part_and_what_is_offered_in_the_values_to_type', () => {
  const v = valores(PRECIOS, CON_FIJA);

  assert.equal(v['Precio por contrato · Servicio anual'], '20.400,00 €');
  assert.equal(v['Precio por hora · Horas extra'], '25,50 €');
  assert.equal(v['Importe ofertado sin las partes fijas'], '25.500,00 €');
  assert.equal(v['Importe total sin impuestos'], '30.000,00 €');
  assert.equal(v['Total con IVA'], '36.300,00 €');
});

test('should_take_a_global_amount_and_work_out_each_line_with_the_same_discount', () => {
  const o = decidida({ importe: 9_000 });

  assert.equal(importeDeLote(o, GLOBAL), 9_000);
  assert.equal(Math.round(bajaDeLote(o, GLOBAL)! * 10_000) / 100, 10);
  assert.deepEqual(preciosDerivados(o, GLOBAL), [
    { concepto: 'Mantenimiento', precio: 7_200 },
    { concepto: 'Bolsa de horas', precio: 22.5 },
  ]);
  const v = valores(o, GLOBAL);
  assert.equal(v['Precio por hora · Bolsa de horas'], '22,50 €');
  assert.equal(v['Importe total sin impuestos'], '9.000,00 €');
});

test('should_never_derive_a_price_above_its_maximum_when_the_budget_is_rounded', () => {
  const redondeado = { ...GLOBAL, presupuesto_base: 10_050 };

  for (const p of preciosDerivados(decidida({ importe: 10_050 }), redondeado))
    assert.ok(p.precio <= redondeado.precios_unitarios.find((l) => l.concepto === p.concepto)!.maximo!);
});

test('should_keep_a_global_amount_as_an_amount_and_not_as_a_unit_price', () => {
  const uno = oferta({ importe_global: true, presupuesto_base: 2_000 });

  const [o] = normalizarOfertas([decidida({ importe: 1_800 })], [], guion(uno));

  assert.equal(o!.importe, 1_800);
  assert.deepEqual(o!.unitarios, []);
});

test('should_reject_an_amount_above_what_is_left_without_the_fixed_parts', () => {
  const oe = oferta({
    precios_unitarios: [],
    partes_fijas: [{ concepto: 'Bolsa de materiales', importe: 4_000 }],
  });
  const problemas = (importe: number) =>
    problemasDePrecios({ lotes: [], ofertas: [decidida({ importe })] }, guion(oe)).filter(
      (p) => p.gravedad === 'error',
    );

  assert.deepEqual(problemas(6_000), []);
  assert.match(
    problemas(6_001)[0]!.mensaje,
    /supera lo que queda del presupuesto base sin las partes fijas \(6\.000,00 €\)/,
  );
});

test('should_solve_the_mismatch_with_a_fixed_part_or_with_one_more_offered_line', () => {
  const falta = oferta();
  const fija = conAjuste(falta, { tipo: 'fija', concepto: 'Componente fijo', importe: 8_000 });
  const ofertada = conAjuste(falta, { tipo: 'ofertada', concepto: 'Componente fijo', importe: 8_000 });

  assert.equal(descuadreDe(fija), null);
  assert.equal(importeDeLote(decidida({ unitarios: [{ concepto: 'Bolsa de horas', precio: 22.5 }] }), fija), 9_800);
  assert.equal(descuadreDe(ofertada), null);
  assert.equal(importeDeLote(decidida({ importe: 9_000 }), ofertada), 9_000);
  assert.equal(preciosDerivados(decidida({ importe: 9_000 }), ofertada)[0]!.precio, 22.5);
});

test('should_ignore_an_old_adjustment_when_a_new_script_brings_other_figures', () => {
  const ajuste = { tipo: 'fija' as const, concepto: 'Componente fijo', importe: 8_000 };

  assert.equal(conAjuste(CON_FIJA, ajuste), CON_FIJA, 'el guion nuevo ya cuadra');
  const otro = oferta({ presupuesto_base: 12_000 });
  assert.equal(conAjuste(otro, ajuste), otro, 'falta otro importe: se vuelve a preguntar');
});

test('should_apply_the_adjustment_only_to_the_offer_of_its_lot', () => {
  const g = {
    ...guion(oferta({ lotes: ['1'] })),
    ofertas_economicas: [oferta({ lotes: ['1'] }), oferta({ lotes: ['2'] })],
    lotes: ['1', '2'],
  } as GuionBaseData;

  const r = conAjustes(g, [
    { lote: '1', ajuste: { tipo: 'fija', concepto: 'Componente fijo', importe: 8_000 } },
    { lote: '2' },
  ]);

  assert.equal(descuadreDe(ofertaDeLote(r, '1')), null);
  assert.equal(descuadreDe(ofertaDeLote(r, '2'))!.diferencia, 8_000);
});

test('should_give_the_same_total_as_before_for_a_script_without_the_new_fields', () => {
  const o = decidida({ unitarios: [{ concepto: 'Bolsa de horas', precio: 20 }] });

  assert.equal(importeDeLote(o, oferta()), 1_600);
  assert.equal(importeDeLote(decidida({ importe: 9_500 }), oferta({ precios_unitarios: [] })), 9_500);
  assert.equal(
    importeDeLote(o, oferta({ precios_unitarios: [{ ...BOLSA, cantidad: null }] })),
    null,
    'sin cantidad no hay total',
  );
});
