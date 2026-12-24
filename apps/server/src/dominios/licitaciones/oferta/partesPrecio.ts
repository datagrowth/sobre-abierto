// De qué se compone el precio de un lote (puro): las líneas del pliego, las partes que el pliego ya da fijas y
// si se oferta un importe global. El guion las trae de Hermes; lo que le falte lo completa una persona.
import type { GuionBaseData, OfertaEconomicaLoteData } from './guion.js';
import { lineasOfertadas, ofertaDeLote, ofertasEconomicas } from './guionLotes.js';

// Los presupuestos se publican redondeados y los máximos por unidad también: hasta aquí es redondeo.
const TOLERANCIA = 0.01;

/** La parte que Hermes no leyó: la pone el pliego y no se oferta («fija») o entra en la oferta («ofertada»). */
export type AjustePrecioData = { tipo: 'fija' | 'ofertada'; concepto: string; importe: number };
type OfertaConAjuste = { lote: string | null; ajuste?: AjustePrecioData | null };

export type Descuadre = { suma: number; presupuesto: number; diferencia: number };

export const centimos = (n: number): number => Math.round(n * 100) / 100;

/** Lo que el pliego paga sin que se oferte: se suma al total y ninguna baja lo toca. */
export const importeFijo = (oferta: OfertaEconomicaLoteData | null): number =>
  centimos((oferta?.partes_fijas ?? []).reduce((t, p) => t + p.importe, 0));

/** Σ máximo × cantidad de las líneas; null sin líneas o si a alguna le falta el máximo o la cantidad. */
function sumaDeLineas(oferta: OfertaEconomicaLoteData | null): number | null {
  if (!oferta?.precios_unitarios.length) return null;
  let suma = 0;
  for (const l of oferta.precios_unitarios) {
    if (l.maximo === null || l.cantidad === null) return null;
    suma += l.maximo * l.cantidad;
  }
  return centimos(suma);
}

/**
 * Lo máximo que se puede ofertar, sin las partes fijas: Σ máximo × cantidad si se teclea por líneas; si se oferta
 * un importe (o uno global), lo que queda del presupuesto. null si se oferta un porcentaje: no hay tope en euros.
 */
export function maximoOfertado(
  oferta: OfertaEconomicaLoteData | null,
  presupuesto: number | null = oferta?.presupuesto_base ?? null,
): number | null {
  if (oferta?.porcentaje) return null;
  if (lineasOfertadas(oferta).length) return sumaDeLineas(oferta);
  if (presupuesto === null) return sumaDeLineas(oferta);
  const queda = centimos(presupuesto - importeFijo(oferta));
  return queda > 0 ? queda : null;
}

/**
 * Lo que falta (o sobra, en negativo) para que Σ máximo × cantidad más las partes fijas llegue al presupuesto. null
 * si cuadra o si no se puede comparar: sin líneas, sin algún máximo o cantidad, sin presupuesto, una oferta de varios
 * lotes (su presupuesto no dice de cuál es) o en porcentaje (no hay total en euros que completar).
 */
export function descuadreDe(oferta: OfertaEconomicaLoteData | null): Descuadre | null {
  const presupuesto = oferta?.presupuesto_base;
  const lineas = sumaDeLineas(oferta);
  if (!oferta || !presupuesto || lineas === null || oferta.lotes.length > 1 || oferta.porcentaje) return null;
  const suma = centimos(lineas + importeFijo(oferta));
  const diferencia = centimos(presupuesto - suma);
  if (Math.abs(diferencia) <= presupuesto * TOLERANCIA) return null;
  return { suma, presupuesto, diferencia };
}

/**
 * La oferta con la parte que faltaba. Solo mientras falte justo ese importe: si un guion posterior ya la trae o
 * cambia las cifras, el ajuste de antes no vale y se vuelve a preguntar.
 */
export function conAjuste(
  oferta: OfertaEconomicaLoteData,
  ajuste: AjustePrecioData | null | undefined,
): OfertaEconomicaLoteData {
  const falta = ajuste ? descuadreDe(oferta)?.diferencia : undefined;
  if (!ajuste || falta === undefined || Math.abs(falta - ajuste.importe) > 0.011) return oferta;
  const { concepto, importe, tipo } = ajuste;
  if (tipo === 'fija')
    return {
      ...oferta,
      partes_fijas: [...(oferta.partes_fijas ?? []), { concepto, importe }],
    };
  return {
    ...oferta,
    importe_global: true,
    precios_unitarios: [...oferta.precios_unitarios, { concepto, unidad: 'contrato', maximo: importe, cantidad: 1 }],
  };
}

/** El guion con los ajustes de las decisiones puestos: a partir de aquí todas las cuentas del precio son las mismas. */
export function conAjustes<G extends GuionBaseData>(g: G, ofertas: readonly OfertaConAjuste[]): G {
  const pedidos = ofertas.filter((o) => o.ajuste);
  if (!pedidos.length) return g;
  // La misma oferta sirve a varios lotes si el guion no la reparte: se busca como la busca ofertaDeLote.
  const iguales = (a: OfertaEconomicaLoteData, b: OfertaEconomicaLoteData | null) =>
    b !== null && a.lotes.join('|') === b.lotes.join('|') && a.archivo === b.archivo && a.formula === b.formula;
  return {
    ...g,
    ofertas_economicas: ofertasEconomicas(g).map((oe) => {
      const suyo = pedidos.find((o) => iguales(oe, ofertaDeLote(g, o.lote)));
      return suyo ? conAjuste(oe, suyo.ajuste) : oe;
    }),
  };
}
