// Cuando lo que se oferta es un porcentaje (una comisión), no un importe. Puro, con tests. Los límites son los mismos
// que comprueba el servidor (oferta/porcentajeOferta.ts); los ingresos solo se calculan aquí: no van a ningún agente.
import { TIPO_GENERAL } from './datosAnexoFormato.js';
import { numeroONulo } from './formato.js';
import { eurosPorUnidad } from './preciosFormato.js';

const PORCENTAJE = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 4 });
const centimos = (n) => Math.round(n * 100) / 100;
const decimalesDe = (n) => String(n).split('.')[1]?.length ?? 0;

/** «2 %», «2,5 %». */
export const textoPorcentaje = (n) => `${PORCENTAJE.format(n)} %`;

function textoDecimales(n) {
  if (n === 0) return 'sin decimales';
  return n === 1 ? 'con un decimal como mucho' : `con ${n} decimales como mucho`;
}

/** «Comisión de agencia: del 0 % al 10 %, sin decimales. Puntúa más el menor.» */
export function textoLimites(p) {
  const decimales = p.decimales == null ? '' : `, ${textoDecimales(p.decimales)}`;
  return `${p.concepto}: del ${textoPorcentaje(p.minimo)} al ${textoPorcentaje(p.maximo)}${decimales}. Puntúa más el ${p.gana}.`;
}

/**
 * Un porcentaje tecleado («2», «2 %», «0»): dentro de los límites del pliego y con los decimales que admite. Vacío →
 * data null (pendiente); el 0 es una oferta.
 * @returns {{ data: number | null, error: string | null }}
 */
export function leerPorcentaje(texto, p) {
  const n = numeroONulo(String(texto ?? '').replace(/%\s*$/, ''));
  if (n === null) return { data: null, error: null };
  if (Number.isNaN(n))
    return {
      data: null,
      error: 'Escribe solo el porcentaje (p. ej. 2 o 2,5), o déjalo vacío si aún no está decidido.',
    };
  if (n < p.minimo || n > p.maximo)
    return {
      data: null,
      error: `El ${textoPorcentaje(n)} se sale de lo que admite el pliego (del ${textoPorcentaje(p.minimo)} al ${textoPorcentaje(p.maximo)}): la oferta se excluiría.`,
    };
  if (p.decimales != null && decimalesDe(n) > p.decimales)
    return { data: null, error: `El pliego admite el porcentaje ${textoDecimales(p.decimales)}.` };
  return { data: n, error: null };
}

/**
 * Lo que se cobra como mucho con ese porcentaje: si se gasta toda la base. Si la base ya lo incluye, lo que se gasta es
 * lo que queda al quitarlo (100 de compra y 2 de comisión son 102). null si no se sabe la base o si lo incluye.
 * sin: sin impuestos, si se sabe cuál va dentro.
 */
export function ingresosDe(n, p, impuesto = null) {
  const base = p?.base;
  if (typeof n !== 'number' || !base || base.incluye_porcentaje == null) return null;
  const importe = (base.importe * n) / (base.incluye_porcentaje ? 100 + n : 100);
  if (!base.con_impuestos) return { sin: centimos(importe), con: null };
  return { sin: impuesto ? centimos((importe * 100) / (100 + impuesto.tipo)) : null, con: centimos(importe) };
}

/** El impuesto decidido en la oferta o, si no, el del guion con su tipo general; null si no se sabe. */
export function impuestoDe(datosAnexo, oe) {
  const decidido = datosAnexo?.impuesto;
  const nombre = decidido?.tipo ?? oe?.impuesto_aparte ?? null;
  return nombre ? { nombre, tipo: decidido?.porcentaje ?? TIPO_GENERAL[nombre] ?? 0 } : null;
}

/** «Ingresos: 2.000,00 € sin impuestos como mucho, si se gasta toda la base (102.000,00 €, con la comisión incluida).» */
export function textoIngresos(n, p, impuesto = null) {
  if (typeof n !== 'number') return null;
  if (!p.base) return 'El guion no dice sobre qué cantidad se aplica: no se pueden calcular los ingresos.';
  const { importe, con_impuestos, incluye_porcentaje } = p.base;
  const base = `${eurosPorUnidad(importe)}${con_impuestos ? ' con impuestos' : ' sin impuestos'}`;
  const i = ingresosDe(n, p, impuesto);
  if (!i)
    return `El guion no aclara si los ${base} ya incluyen lo que cobráis: míralo en el pliego, porque cambia los ingresos.`;
  const cifras = i.sin === null ? `${eurosPorUnidad(i.con)} con impuestos` : `${eurosPorUnidad(i.sin)} sin impuestos`;
  const incluida = incluye_porcentaje ? 'que ya lo incluyen' : 'aparte';
  return `Ingresos: ${cifras} como mucho, si se gasta toda la base (${base}, ${incluida}).`;
}
