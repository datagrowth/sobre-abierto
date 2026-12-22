// Lo que se puede leer del texto literal de una fórmula de precio: de qué tipo es, si depende de la mejor oferta y
// cuántos puntos da. Puro. No se calcula nada con ello: sirve para avisar y para contrastar lo que clasifica Hermes.
import { textoComparable } from '../temas.js';

export type TipoFormula = 'tramos' | 'media' | 'logaritmica' | 'lineal' | 'proporcional';

// Primero la forma de la fórmula y después las palabras: el texto de una fórmula lineal suele citar
// el precio más bajo o la baja media del umbral, y eso no la hace proporcional ni «sobre la media».
const RANGO = /(?:de|entre|desde)\s+\d+(?:[.,]\d+)?\s*%?\s*(?:a|y|hasta|al)\s+\d+(?:[.,]\d+)?\s*%/g;
const FORMULAS: readonly [TipoFormula, RegExp][] = [
  ['tramos', /\btramos?\b|escalonad/],
  ['logaritmica', /\blog(?:aritm\w*|\s*\(|\s*1|\b)|\bln\s*\(/],
  [
    'media',
    /\b(?:pmed|omed|bmed)\s*\/|\/\s*(?:pmed|omed)\b|media aritmetica|precio medio|oferta media|media de (?:las|los) (?:ofertas|precios)/,
  ],
  // (PBL - Oi) / (PBL - Omin), 1 - (Oi - Omin) / Pbase, Bi / Bmax, «por cada 1 % de baja».
  [
    'lineal',
    /\([^()]*-[^()]*\)\s*\/|\b(?:b|bi|baja\w*)\s*\/\s*(?:bmax|bm|baja\s+maxima|mayor\s+baja)\b|por cada \d+(?:[.,]\d+)?\s*(?:%|por ciento|puntos? porcentual\w*) de baja/,
  ],
  // Omin / Oi, «oferta económica más baja / oferta».
  [
    'proporcional',
    /\b(?:omin|pmin|bmin|ob|om)\s*\/|(?:(?:oferta|precio)(?: economic[ao])? mas (?:baj[ao]|economic[ao])|mejor oferta(?: economica)?)\s*\//,
  ],
  ['lineal', /\blineal|proporcional(?:mente)? a la baja|porcentaje de baja/],
  ['proporcional', /proporcional|regla de tres|inversamente/],
  ['media', /\bmedia\b|\bpromedio\b/],
];

// Los signos como se escriben en los pliegos (·, ×, ∗, ÷, guiones largos), los subíndices (Oₘᵢₙ) y las letras de los
// editores de ecuaciones (𝑂𝐵), a los de siempre.
export const normalizarFormula = (f: string): string =>
  textoComparable(f.normalize('NFKC'))
    .replace(/[·×∗]/g, '*')
    .replace(/÷/g, '/')
    .replace(/[–—−]/g, '-')
    // «((Presupuesto) − (Oferta)) / …»: un paréntesis alrededor de un nombre no dice nada.
    .replace(/\(([^()+*/-]*)\)/g, ' $1 ')
    .replace(/\s+/g, ' ');

/**
 * El tipo de una fórmula de precio, o null si no es ninguno de los que la plataforma conoce (o el
 * texto no trae fórmula: «el criterio de la mejor oferta» sin decir cómo puntúa a las demás).
 */
export function tipoFormula(formula: string): TipoFormula | null {
  const t = normalizarFormula(formula);
  if ((t.match(RANGO) ?? []).length >= 2) return 'tramos';
  return FORMULAS.find(([, re]) => re.test(t))?.[0] ?? null;
}

const CONTRA_LA_MEJOR: readonly RegExp[] = [
  /\b(?:o|of|p|pr)\s?_?min\b/,
  /\bb\s?_?max\b/,
  /\bmejor oferta\b/,
  /\bmenor (?:precio|oferta|importe|comision|porcentaje)\b/,
  /\b(?:oferta|precio|importe|comision|porcentaje)s?(?: economic[ao])? (?:mas (?:baj[ao]|barat[ao]|economic[ao])|minim[oa])\b/,
  /\b(?:mayor|maxima) baja (?:ofertada|presentada)\b/,
  /\bbaja (?:mas alta|mayor)\b/,
  /\bmayor baja\b/,
];

/** La fórmula se mide contra la mejor oferta (la más baja o la de mayor baja). */
export function contraLaMejor(formula: string): boolean {
  const t = normalizarFormula(formula);
  return CONTRA_LA_MEJOR.some((r) => r.test(t));
}

/** Los puntos que dice el texto («= 49 × …», «40 puntos»); null si no los dice con cifras. */
export function puntosDeLaFormula(formula: string): number | null {
  const m =
    /=\s*(\d+(?:[.,]\d+)?)\s*(?:×|x|\*|∗|·)/i.exec(formula) ??
    /\b(\d{1,3}(?:[.,]\d{1,4})?)\s?puntos(?!\sporcentual)/i.exec(formula);
  return m ? Number(m[1]!.replace(',', '.')) : null;
}
