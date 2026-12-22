// Con qué fórmula se puntúa el precio: lo que clasifica Hermes, contrastado con el texto. Las fórmulas van escritas como
// las escriben los órganos; las cifras son inventadas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { OfertaEconomicaLoteData } from '../../src/dominios/licitaciones/oferta/guion.js';
import {
  PuntuacionElegida,
  PuntuacionPrecio,
  puntuacionVigente,
  type PuntuacionPrecioData,
} from '../../src/dominios/licitaciones/oferta/puntuacionPrecio.js';

const PROPORCIONAL = 'P = 40 × (oferta más baja / oferta que se valora)';
const COMISION = {
  concepto: 'Comisión de agencia',
  minimo: 0,
  maximo: 10,
  decimales: 0,
  gana: 'menor' as const,
  base: null,
};
const oferta = (formula: string, puntuacion?: PuntuacionPrecioData | null, porcentaje: typeof COMISION | null = null) =>
  ({ lotes: [], formula, precios_unitarios: [], puntuacion, porcentaje }) as unknown as OfertaEconomicaLoteData;
const de = (forma: PuntuacionPrecioData['forma'], puntos: number, tope_baja: number | null = null) => ({
  forma,
  puntos,
  tope_baja,
});

// Cada fórmula escrita como la escriben los órganos, con lo que diría Hermes bien.
const CASAN: [string, PuntuacionPrecioData][] = [
  [PROPORCIONAL, de('proporcional', 40)],
  ['P = (Oferta económica más baja / Oferta del licitador) × 40', de('proporcional', 40)],
  ['Pen = 40 ∗ Mejor oferta económica / Oferta económica del licitador', de('proporcional', 40)],
  ['Pᵢ = 40 × (Oₘᵢₙ / Oᵢ)', de('proporcional', 40)],
  ['De forma inversamente proporcional a la más baja: 𝑃𝑖 = 100 ∗ (𝑂𝐵/𝑂𝑖)', de('proporcional', 100)],
  [
    'PE = (COEi / COEmax) x 40; COEi = PMED / P, donde PMED = precio medio de las ofertas. Al más alto, 40 puntos.',
    de('proporcional', 40),
  ],
  ['P = 49 × (BO – B) ÷ (BO – BMAX). Las ofertas sin baja, CERO (0) puntos', de('baja_relativa', 49)],
  [
    '100 x ((Presupuesto) – (Oferta que se valora)) / ((Presupuesto) – (Oferta más económica))',
    de('baja_relativa', 100),
  ],
  ['Vx = [(PBL - Ox)/(PBL – Omin)] *40', de('baja_relativa', 40)],
  ['Pi = Pmax · (1 + log₁₀(Omin / Oi)). La puntuación mínima será de cero (0) puntos', de('logaritmica', 30)],
  ['P = PM × mín (Bi; S) / S. PM: puntuación máxima (65 puntos). S: umbral de saciedad', de('tope_de_baja', 65, 0.1)],
];

test('should_trust_the_classification_when_the_text_of_the_formula_says_the_same', () => {
  const fallos = CASAN.filter(([f, p]) => puntuacionVigente(oferta(f, p), null).motivo !== null).map(([f]) => f);
  assert.deepEqual(fallos, []);
});

// Se parecen, pero la cuenta es otra: con ellas los puntos saldrían mal.
const NO_CASAN: [string, PuntuacionPrecioData][] = [
  ['Puntos = 40 · (1 - (Oi - Omin)/Pbase)', de('baja_relativa', 40)],
  ['Pi = 50 x (1 - (Oi - Omin) / Omin)', de('baja_relativa', 50)],
  ['Pi = Pmax · log(PBL/Oi) / log(PBL/Omin)', de('logaritmica', 40)],
  ['Pi = Pmax · (1 + ln(Omin / Oi))', de('logaritmica', 40)],
  ['P = 40 × (Omin / Oi)²', de('proporcional', 40)],
  ['P = 40 × Omed / Oi, donde Omed es la media aritmética de las ofertas', de('proporcional', 40)],
  ['De forma proporcional a la más baja, con cero (0) puntos a la que iguale el presupuesto', de('proporcional', 40)],
  ['X*((A-B)/(A-C)), donde C es el menor de los siguientes valores: el más bajo o el límite', de('baja_relativa', 40)],
  ['P = 49 × (BO – B) ÷ (BO – BMAX)', de('proporcional', 49)],
  ['P = 49 × (BO – B) ÷ (BO – BMAX)', de('baja_relativa', 45)],
  ['P = 49 × (BO – B) ÷ (BO – BMAX)', de('tope_de_baja', 49, 0.2)],
  ['P = 40 × (Máximo – O) / (Máximo – Mínimo)', de('lineal_entre_limites', 40)],
  ['La que resulte del criterio de la mesa', de('proporcional', 40)],
];

test('should_ask_a_person_when_the_classification_does_not_match_the_text', () => {
  const pasan = NO_CASAN.filter(([f, p]) => puntuacionVigente(oferta(f, p), null).motivo !== 'no_coincide');
  assert.deepEqual(pasan, []);
  const r = puntuacionVigente(oferta(...NO_CASAN[0]!), null);
  assert.deepEqual([r.puntuacion, r.propuesta], [null, NO_CASAN[0]![1]]);
});

test('should_read_a_commission_that_does_not_depend_on_the_rivals', () => {
  const formula = 'P = 60 × (10 − comisión) / 10';
  const p = de('lineal_entre_limites', 60);
  assert.deepEqual(puntuacionVigente(oferta(formula, p, COMISION), null).puntuacion, p);
  assert.equal(puntuacionVigente(oferta(`${formula} − menor comisión`, p, COMISION), null).motivo, 'no_coincide');
});

test('should_say_nothing_without_a_classification_and_suggest_the_only_one_that_fits', () => {
  const r = puntuacionVigente(oferta(PROPORCIONAL), null);
  assert.deepEqual(r, {
    puntuacion: null,
    origen: null,
    motivo: 'sin_clasificar',
    propuesta: de('proporcional', 40),
  });
  assert.deepEqual(puntuacionVigente(oferta('Pi = Pmax × Omin / Oi'), null).propuesta, {
    forma: 'proporcional',
    puntos: null,
    tope_baja: null,
  });
  assert.equal(puntuacionVigente(oferta('A criterio de la mesa'), null).propuesta, null);
  assert.equal(puntuacionVigente(oferta('Fórmula propia', de('otra', 40)), null).motivo, 'otra');
});

test('should_follow_the_person_until_the_formula_of_the_guion_changes', () => {
  const elegida = { ...de('proporcional', 40), formula: PROPORCIONAL };
  const guion = oferta(PROPORCIONAL, de('otra', 40));

  assert.deepEqual(puntuacionVigente(guion, elegida), {
    puntuacion: de('proporcional', 40),
    origen: 'persona',
    motivo: null,
    propuesta: de('proporcional', 40),
  });
  assert.equal(puntuacionVigente(guion, { ...elegida, forma: 'otra' }).motivo, 'otra');
  assert.equal(puntuacionVigente(oferta('P = 30 × Omin / Oi'), elegida).motivo, 'sin_clasificar');
  assert.equal(puntuacionVigente(guion, { ...elegida, forma: 'lineal_entre_limites' }).origen, 'hermes');
});

test('should_require_the_cap_only_in_the_formula_that_has_one', () => {
  assert.ok(PuntuacionPrecio.safeParse(de('tope_de_baja', 65, 0.1)).success);
  assert.ok(!PuntuacionPrecio.safeParse(de('tope_de_baja', 65)).success);
  assert.ok(!PuntuacionPrecio.safeParse(de('proporcional', 40, 0.1)).success);
  assert.ok(!PuntuacionElegida.safeParse(de('proporcional', 40)).success, 'sin el texto que se tenía delante');
});
