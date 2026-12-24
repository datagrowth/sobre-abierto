// Con qué fórmula se puntúa el precio de un lote. Hermes clasifica la del pliego y una persona la confirma o la
// corrige; la cuenta se hace en la web (lib/puntosPrecio.js), porque los puntos dicen el precio y no van a ningún agente.
import { z } from 'zod';
import { contraLaMejor, normalizarFormula, puntosDeLaFormula, tipoFormula } from './formulaPrecio.js';
import type { GuionBaseData, OfertaEconomicaLoteData } from './guion.js';
import { ofertaDeLote } from './guionLotes.js';

const FORMAS = [
  'proporcional',
  'baja_relativa',
  'logaritmica',
  'tope_de_baja',
  'lineal_entre_limites',
  'otra',
] as const;

const Campos = z.strictObject({
  forma: z
    .enum(FORMAS)
    .describe(
      'proporcional: P × mejor / oferta (también COEi / COEmax con COEi = media / precio); baja_relativa: P × (presupuesto − oferta) / (presupuesto − mejor); logaritmica: P × (1 + log10(mejor / oferta)); tope_de_baja: P × mín(baja; tope) / tope, sin mirar a los demás; lineal_entre_limites: entre el mínimo y el máximo de un porcentaje, sin mirar a los demás; otra: cualquier diferencia con estas',
    ),
  puntos: z.number().positive().max(100).describe('Los puntos máximos del precio'),
  tope_baja: z
    .number()
    .gt(0)
    .max(1)
    .nullable()
    .describe('Solo en tope_de_baja: la baja que da el máximo (0,10 = 10 %); null en las demás'),
});
type ConTope = Pick<z.infer<typeof Campos>, 'forma' | 'tope_baja'>;
const conTope = (p: ConTope): boolean => (p.forma === 'tope_de_baja') === (p.tope_baja !== null);
const SIN_TOPE = { message: 'La baja que da el máximo va en tope_de_baja, y solo ahí.', path: ['tope_baja'] };

/** La que trae el guion. */
export const PuntuacionPrecio = Campos.refine(conTope, SIN_TOPE);
export type PuntuacionPrecioData = z.infer<typeof PuntuacionPrecio>;

/** La que elige una persona, con el texto que tenía delante: si un guion posterior trae otra fórmula, deja de valer. */
export const PuntuacionElegida = Campos.extend({ formula: z.string().trim().min(3).max(3000) }).refine(
  conTope,
  SIN_TOPE,
);

type Propuesta = Omit<PuntuacionPrecioData, 'puntos'> & { puntos: number | null };

export type PuntuacionVigente = {
  // Con la que se calculan los puntos; null = no se dan, y motivo dice por qué.
  puntuacion: PuntuacionPrecioData | null;
  origen: 'persona' | 'hermes' | null;
  motivo: 'sin_clasificar' | 'no_coincide' | 'otra' | null;
  // Para empezar a elegir: lo que dijo Hermes o lo que parece por el texto (sin los puntos, si no los dice).
  propuesta: Propuesta | null;
};

// Se aplican a la fórmula normalizada, con un espacio como mucho entre signos.
// (PBL − Oi) / (PBL − Omin) o Bi / Bmax. Con otro denominador («/ PBL», «/ Omin») la cuenta es otra.
const BAJA_ENTRE_LA_MAYOR =
  /\([^()-]*-[^()]*\) ?\/ ?\(+[^()-]*-|\b(?:b|bi|bajas?) ?\/ ?(?:bmax|bm|baja maxima|mayor baja)\b/;
const UNO_MAS_LOG = /1 ?\+ ?log ?_?(?:10)? ?\(/;
const CON_TOPE = /\bsaciedad\b|\bmin(?:imo)? ?\(|\btope\b/;
// El coeficiente de cada oferta entre el más alto: la media se cancela y queda la proporcional.
const COEFICIENTE_MAXIMO = /\bcoe\w{0,10} ?\/ ?coe\w{0,10}max/;
const POTENCIA = /[²³⁴√^]|\bra[ií]z\b|\belevad[ao]\b/i;
// Un denominador que no es la mejor oferta sin más («el menor de los siguientes valores», un umbral).
const MEJOR_CON_LIMITE = /\bmenor de (?:los|las|ambos|estos|estas)\b|\bsaciedad\b|\bumbral de puntuacion\b/;
// Cero puntos sin baja: en una proporcional nadie se queda en cero.
const CERO_PUNTOS = /\bcero\b[^.]{0,6}\bpuntos\b|\b0 puntos\b/;

/** Lo que clasificó Hermes casa con lo que se lee en el texto. En la duda, no: decide una persona. */
function casaConElTexto(p: Propuesta, formula: string): boolean {
  const puntos = puntosDeLaFormula(formula);
  if (POTENCIA.test(formula) || (puntos !== null && p.puntos !== null && puntos !== p.puntos)) return false;
  const t = normalizarFormula(formula);
  const tipo = tipoFormula(formula);
  const frenteALaMejor = !MEJOR_CON_LIMITE.test(t);
  switch (p.forma) {
    case 'proporcional':
      return (
        frenteALaMejor &&
        !CERO_PUNTOS.test(t) &&
        (tipo === 'proporcional' || (tipo === 'media' && COEFICIENTE_MAXIMO.test(t)))
      );
    case 'baja_relativa':
      return frenteALaMejor && tipo === 'lineal' && BAJA_ENTRE_LA_MAYOR.test(t);
    case 'logaritmica':
      return frenteALaMejor && tipo === 'logaritmica' && UNO_MAS_LOG.test(t);
    case 'tope_de_baja':
      return CON_TOPE.test(t) && tipo !== 'tramos' && tipo !== 'logaritmica' && !contraLaMejor(formula);
    case 'lineal_entre_limites':
      return tipo === 'lineal' && !contraLaMejor(formula);
    case 'otra':
      return true;
  }
}

// Un guion de antes no clasifica la fórmula: se propone la única forma que casa con el texto, para elegirla de un clic.
function propuestaDelTexto(oe: OfertaEconomicaLoteData): Propuesta | null {
  const n = puntosDeLaFormula(oe.formula);
  const puntos = n && n <= 100 ? n : null;
  const formas = oe.porcentaje
    ? (['lineal_entre_limites'] as const)
    : (['proporcional', 'baja_relativa', 'logaritmica'] as const);
  const casan = formas
    .map((forma) => ({ forma, puntos, tope_baja: null }))
    .filter((p) => casaConElTexto(p, oe.formula));
  return casan.length === 1 ? casan[0]! : null;
}

// En euros el guion no trae un mínimo, y sin él esta cuenta no sale.
const sinLimites = (p: PuntuacionPrecioData, oe: OfertaEconomicaLoteData): boolean =>
  p.forma === 'lineal_entre_limites' && !oe.porcentaje;

type Elegida = z.infer<typeof PuntuacionElegida>;

/** Con qué se calculan los puntos de un lote: lo que eligió una persona o lo de Hermes, si casa con el texto. */
export function puntuacionVigente(oe: OfertaEconomicaLoteData, elegida: Elegida | null | undefined): PuntuacionVigente {
  if (elegida && elegida.formula.trim() === oe.formula.trim() && !sinLimites(elegida, oe)) {
    const { formula: _f, ...p } = elegida;
    return p.forma === 'otra'
      ? { puntuacion: null, origen: 'persona', motivo: 'otra', propuesta: p }
      : { puntuacion: p, origen: 'persona', motivo: null, propuesta: p };
  }
  const p = oe.puntuacion ?? null;
  if (!p) return { puntuacion: null, origen: null, motivo: 'sin_clasificar', propuesta: propuestaDelTexto(oe) };
  if (p.forma === 'otra') return { puntuacion: null, origen: 'hermes', motivo: 'otra', propuesta: p };
  if (sinLimites(p, oe) || !casaConElTexto(p, oe.formula))
    return { puntuacion: null, origen: 'hermes', motivo: 'no_coincide', propuesta: p };
  return { puntuacion: p, origen: 'hermes', motivo: null, propuesta: p };
}

/** La de cada lote (clave «» sin lotes: el contrato entero), con las decisiones guardadas. */
export function puntuacionesDe(
  g: GuionBaseData,
  ofertas: readonly { lote: string | null; puntuacion?: Elegida | null }[],
  lotes: readonly string[],
): Record<string, PuntuacionVigente | null> {
  return Object.fromEntries(
    lotes.map((clave) => {
      const oe = ofertaDeLote(g, clave || null);
      const elegida = ofertas.find((o) => (o.lote ?? '') === clave)?.puntuacion;
      return [clave, oe ? puntuacionVigente(oe, elegida) : null];
    }),
  );
}
