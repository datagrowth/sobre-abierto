// Los puntos del precio: cada fórmula, los supuestos sobre los rivales y la que elige una persona. Cifras inventadas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ofertasConLote } from './precioEnLinea.js';
import {
  comparado,
  formasDe,
  formularioFormula,
  leerFormula,
  motivoSinPuntos,
  ofertasConFormula,
  puntosConRival,
  puntosDe,
  puntosDelPrecio,
  textoFormula,
  textoPuntos,
} from './puntosPrecio.js';

const de = (forma, puntos, tope_baja = null) => ({ forma, puntos, tope_baja });
const COMISION = { concepto: 'Comisión de agencia', minimo: 0, maximo: 10, decimales: 0, gana: 'menor', base: null };
const oe = (mas = {}) => ({ lotes: [], formula: 'F', presupuesto_base: 34_500, precios_unitarios: [], ...mas });
const importe = (n) => ({ lote: null, pendiente: false, importe: n, unitarios: [] });
const sugerido = { comparables: 12, bajas: { habitual: 0.18, fuerte: 0.25 } };

test('should_give_the_points_of_each_formula', () => {
  const casos = [
    [de('proporcional', 40), { oferta: 30_000, rival: 28_290 }, 37.72],
    [de('proporcional', 40), { oferta: 30_000, rival: 25_875 }, 34.5],
    [de('baja_relativa', 40), { oferta: 90, rival: 80, maximo: 100 }, 20],
    [de('logaritmica', 30), { oferta: 100, rival: 10, maximo: 200 }, 0],
    [de('logaritmica', 40), { oferta: 100, rival: 80 }, 36.12],
    [de('tope_de_baja', 65, 0.1), { oferta: 95, maximo: 100 }, 32.5],
    [de('tope_de_baja', 65, 0.1), { oferta: 80, maximo: 100 }, 65],
    [de('lineal_entre_limites', 60), { oferta: 2, minimo: 0, maximo: 10 }, 48],
    [de('lineal_entre_limites', 60), { oferta: 0, minimo: 0, maximo: 10 }, 60],
    [de('lineal_entre_limites', 60), { oferta: 10, minimo: 0, maximo: 10 }, 0],
    [de('lineal_entre_limites', 60), { oferta: 10, minimo: 0, maximo: 10, gana: 'mayor' }, 60],
    [de('proporcional', 60), { oferta: 5, rival: 10, minimo: 0, maximo: 20, gana: 'mayor' }, 30],
  ];
  for (const [p, x, puntos] of casos) assert.equal(puntosDe(p, x), puntos, JSON.stringify([p, x]));
});

test('should_never_go_below_zero_or_above_the_maximum', () => {
  assert.equal(puntosDe(de('logaritmica', 40), { oferta: 1_000, rival: 10 }), 0);
  assert.equal(puntosDe(de('baja_relativa', 40), { oferta: 110, rival: 80, maximo: 100 }), 0);
  assert.equal(puntosDe(de('proporcional', 40), { oferta: 80, rival: 90 }), 40);
  assert.equal(puntosDe(de('proporcional', 60), { oferta: 0, rival: 3 }), 60, 'un 0 % es la mejor oferta');
  assert.equal(puntosDe(de('proporcional', 60), { oferta: 3, rival: 0 }), 0);
});

test('should_say_nothing_when_the_sum_cannot_be_done', () => {
  assert.equal(puntosDe(de('baja_relativa', 40), { oferta: 100, maximo: 100 }), null);
  assert.equal(puntosDe(de('baja_relativa', 40), { oferta: 90, rival: 80 }), null);
  assert.equal(puntosDe(de('tope_de_baja', 40, 0.1), { oferta: 90 }), null);
  assert.equal(puntosDe(de('otra', 40), { oferta: 90, maximo: 100 }), null);
  assert.match(textoPuntos(null, 40), /sin ninguna baja/);
});

test('should_give_scenarios_only_when_the_points_depend_on_the_rivals', () => {
  const depende = puntosDelPrecio({ puntuacion: de('proporcional', 40), oferta: importe(30_000), oe: oe(), sugerido });
  const no = puntosDelPrecio({ puntuacion: de('tope_de_baja', 40, 0.2), oferta: importe(31_050), oe: oe(), sugerido });

  assert.equal(depende.exactos, null);
  assert.deepEqual(
    depende.supuestos.map((s) => [s.clave, s.puntos]),
    [
      ['solos', 40],
      ['habitual', 37.72],
      ['fuerte', 34.5],
    ],
  );
  assert.match(depende.supuestos[1].texto, /18 %, 28\.290,00\s€/);
  assert.deepEqual([no.exactos, no.supuestos, no.aviso], [20, [], null]);
  assert.equal(puntosConRival('27.000', de('proporcional', 40), depende.comparado), 36);
  assert.equal(puntosConRival('', de('proporcional', 40), depende.comparado), null);
  assert.equal(puntosConRival('0', de('proporcional', 40), depende.comparado), null);
});

test('should_warn_when_there_are_few_similar_contracts_or_none', () => {
  const con = (s) =>
    puntosDelPrecio({ puntuacion: de('proporcional', 40), oferta: importe(30_000), oe: oe(), sugerido: s });
  assert.match(con({ ...sugerido, comparables: 3 }).aviso, /Solo hay 3 contratos parecidos/);
  assert.equal(con({ ...sugerido, comparables: 5 }).aviso, null);
  const ninguno = con({ comparables: 0, bajas: null });
  assert.match(ninguno.aviso, /escribe tú la mejor rival/);
  assert.equal(ninguno.supuestos.length, 1);
});

test('should_compare_what_is_offered_without_the_fixed_part_of_the_tender', () => {
  const linea = (cantidad) => ({ concepto: 'Hora', unidad: 'hora', maximo: 50, cantidad });
  const fijas = oe({ presupuesto_base: 10_000, partes_fijas: [{ concepto: 'Bolsa', importe: 2_000 }] });
  const unitario = { lote: null, pendiente: false, importe: null, unitarios: [{ concepto: 'Hora', precio: 40 }] };

  assert.deepEqual(comparado(importe(6_000), fijas), { valor: 6_000, maximo: 8_000, unidad: null });
  assert.deepEqual(comparado(unitario, oe({ precios_unitarios: [linea(100)] })), {
    valor: 4_000,
    maximo: 5_000,
    unidad: null,
  });
  assert.deepEqual(comparado(unitario, oe({ precios_unitarios: [linea(null)] })), {
    valor: 40,
    maximo: 50,
    unidad: 'hora',
  });
  assert.equal(comparado(importe(null), oe()), null);
});

test('should_give_the_points_of_a_commission_and_ask_for_the_rival_when_it_depends', () => {
  const comision = { lote: null, pendiente: false, importe: null, unitarios: [], porcentaje: 2 };
  const enPorcentaje = oe({ porcentaje: COMISION });
  const r = (p) => puntosDelPrecio({ puntuacion: p, oferta: comision, oe: enPorcentaje, sugerido: null });

  assert.equal(r(de('lineal_entre_limites', 60)).exactos, 48);
  const depende = r(de('baja_relativa', 60));
  assert.deepEqual([depende.supuestos.length, depende.supuestos[0].puntos], [1, 60]);
  assert.match(depende.aviso, /escribe tú la mejor rival/);
  assert.equal(puntosConRival('0 %', de('baja_relativa', 60), depende.comparado), 48);
  assert.deepEqual(
    formasDe(enPorcentaje).map((f) => f.valor),
    ['lineal_entre_limites', 'proporcional', 'baja_relativa', 'otra'],
  );
});

test('should_say_why_there_are_no_points', () => {
  const vigente = (motivo, propuesta = null) => ({ puntuacion: null, origen: null, motivo, propuesta });
  const incompleta = oe({ precios_unitarios: [{ concepto: 'Hora', unidad: 'hora', maximo: 25, cantidad: 80 }] });

  assert.match(motivoSinPuntos(vigente('sin_clasificar'), oe()), /elígela/);
  assert.match(motivoSinPuntos(vigente('otra', de('otra', 40)), oe()), /a mano/);
  assert.match(
    motivoSinPuntos(vigente('no_coincide', de('proporcional', 40)), oe()),
    /«Proporcional a la mejor oferta» con 40 puntos y no casa/,
  );
  assert.match(motivoSinPuntos({ puntuacion: de('proporcional', 40), motivo: null }, incompleta), /desglose sume/);
  assert.equal(motivoSinPuntos({ puntuacion: de('proporcional', 40), motivo: null }, oe()), null);
  assert.equal(motivoSinPuntos(null, oe()), null);
  const sinMaximo = oe({ presupuesto_base: null });
  const conTope = { puntuacion: de('tope_de_baja', 65, 0.1), motivo: null };
  assert.match(motivoSinPuntos(conTope, sinMaximo, importe(90)), /no dice el máximo/);
  assert.equal(motivoSinPuntos({ ...conTope, puntuacion: de('proporcional', 40) }, sinMaximo, importe(90)), null);
  assert.equal(textoFormula(de('tope_de_baja', 65, 0.125)), 'Fórmula: según tu baja, hasta un tope del 12,5 %.');
});

test('should_read_the_chosen_formula_with_the_text_it_was_chosen_for', () => {
  const vigente = { puntuacion: null, propuesta: { forma: 'proporcional', puntos: null, tope_baja: null } };
  assert.deepEqual(formularioFormula(vigente, oe()), { forma: 'proporcional', puntos: '', tope: '' });
  assert.match(leerFormula({ forma: 'proporcional', puntos: '', tope: '' }, 'F').error, /puntos máximos/);
  assert.match(leerFormula({ forma: 'tope_de_baja', puntos: '65', tope: '' }, 'F').error, /todos los puntos/);
  assert.deepEqual(leerFormula({ forma: 'tope_de_baja', puntos: '65', tope: '12,5 %' }, 'F').data, {
    ...de('tope_de_baja', 65, 0.125),
    formula: 'F',
  });
  assert.equal(leerFormula({ forma: 'proporcional', puntos: '40', tope: '10' }, 'F').data.tope_baja, null);
});

test('should_keep_the_formula_when_the_price_is_saved_and_the_price_when_the_formula_is', () => {
  const p = { ...de('proporcional', 40), formula: 'F' };
  const guardada = { ...importe(30_000), lote: '3', coste_estimado: 20_000 };
  const con = ofertasConFormula([guardada], '3', p);

  assert.deepEqual(con, [{ ...guardada, puntuacion: p }]);
  assert.deepEqual(ofertasConLote(con, { ...importe(29_000), lote: '3' }), [
    { ...importe(29_000), lote: '3', coste_estimado: 20_000, puntuacion: p },
  ]);
  assert.deepEqual(ofertasConFormula([], '3', p), [
    { lote: '3', pendiente: true, importe: null, unitarios: [], puntuacion: p },
  ]);
});
