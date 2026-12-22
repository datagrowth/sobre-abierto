// Cuando lo que se oferta es un porcentaje (una comisión del 0 al 10 %), no un importe. Puro.
import type { OfertaEconomicaLoteData, PorcentajeOfertadoData } from './guion.js';
import type { OfertaLoteData, ProblemaPrecio } from './preciosOferta.js';

const PORCENTAJE = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 4 });

/** «2 %», «2,5 %». */
export const textoPorcentaje = (n: number): string => `${PORCENTAJE.format(n)} %`;

const CIFRAS = /\d+(?:[.,]\d+)*/g;
// «2.500» es dos mil quinientos: con punto, dos decimales como mucho.
const ES_PORCENTAJE = /^\d{1,3}(?:,\d{1,4}|\.\d{1,2})?$/;

/**
 * El porcentaje que escribe una persona cuando es eso lo que se oferta: «2 %», «2», «un 2,5 por ciento», «0». null si
 * no hay uno claro: varias cifras, euros, un número negativo o una baja, que aquí no existe.
 */
export function porcentajeDeTexto(texto: string): number | null {
  const t = texto.trim();
  if (/€|\beuros?\b|\bbajas?\b|\bdescuento\b/i.test(t)) return null;
  const [cifra, ...otras] = t.match(CIFRAS) ?? [];
  if (!cifra || otras.length || !ES_PORCENTAJE.test(cifra)) return null;
  if (/[-−]$/.test(t.slice(0, t.indexOf(cifra)).trimEnd())) return null;
  return Number(cifra.replace(',', '.'));
}

const decimalesDe = (n: number): number => String(n).split('.')[1]?.length ?? 0;
const delLote = (lote: string | null) => (lote ? ` del lote ${lote}` : '');

const problema = (
  o: OfertaLoteData,
  tipo: Extract<ProblemaPrecio['tipo'], 'precio_falta' | 'precio_maximo'>,
  mensaje: string,
): ProblemaPrecio => ({ tipo, gravedad: 'error', del_pliego: false, lote: o.lote, mensaje });

function textoDecimales(n: number): string {
  if (n === 0) return 'un número entero, sin decimales';
  return `un número con ${n === 1 ? 'un decimal' : `${n} decimales`} como mucho`;
}

/**
 * Lo que impide guardar el porcentaje de un lote: falta, viene en euros, se sale de los límites del pliego o lleva más
 * decimales de los que admite. El 0 vale. Los mensajes no dicen el porcentaje decidido: también los lee Hermes.
 */
export function problemasDePorcentaje(o: OfertaLoteData, p: PorcentajeOfertadoData): ProblemaPrecio[] {
  if (o.importe !== null || o.unitarios.length)
    return [
      problema(
        o,
        'precio_falta',
        `La oferta${delLote(o.lote)} es un porcentaje («${p.concepto}») y hay un importe en euros: quítalo y pon el porcentaje.`,
      ),
    ];
  const n = o.porcentaje ?? null;
  if (n === null)
    return [
      problema(o, 'precio_falta', `Falta el porcentaje${delLote(o.lote)} («${p.concepto}»), o márcalo pendiente.`),
    ];
  return [
    ...(n < p.minimo || n > p.maximo
      ? [
          problema(
            o,
            'precio_maximo',
            `El porcentaje${delLote(o.lote)} se sale de lo que admite el pliego (del ${textoPorcentaje(p.minimo)} al ${textoPorcentaje(p.maximo)}): la oferta se excluye.`,
          ),
        ]
      : []),
    ...(p.decimales !== null && decimalesDe(n) > p.decimales
      ? [
          problema(
            o,
            'precio_maximo',
            `El porcentaje${delLote(o.lote)} lleva más decimales de los que admite el pliego: pon ${textoDecimales(p.decimales)}.`,
          ),
        ]
      : []),
  ];
}

/** Un porcentaje guardado en un lote que se oferta en euros: no es una baja y no se puede convertir. */
export function porcentajeDeMas(o: OfertaLoteData, oferta: OfertaEconomicaLoteData | null): ProblemaPrecio[] {
  if (oferta?.porcentaje || o.porcentaje == null) return [];
  return [
    problema(
      o,
      'precio_falta',
      `Hay un porcentaje guardado${delLote(o.lote)} y según el guion se oferta en euros: quítalo y pon el precio.`,
    ),
  ];
}
