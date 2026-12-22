// El desglose del precio del guion frente al presupuesto. Puro, con tests. Gemela de
// oferta/desglosePrecio.ts en el servidor, que es quien deja el total pendiente en los documentos.
import { eurosPorUnidad } from './preciosFormato.js';

const TOLERANCIA = 0.01;
const centimos = (n) => Math.round(n * 100) / 100;

/**
 * Lo que falta (o sobra, en negativo) para que Σ máximo × cantidad llegue al presupuesto. null si cuadra
 * o si no se puede comparar: sin líneas, sin algún máximo o cantidad, sin presupuesto, o una oferta de varios lotes.
 */
export function descuadreDe(oe) {
  const lineas = oe?.precios_unitarios ?? [];
  const presupuesto = oe?.presupuesto_base;
  if (!presupuesto || !lineas.length || (oe.lotes ?? []).length > 1) return null;
  if (lineas.some((l) => l.maximo == null || l.cantidad == null)) return null;
  const suma = lineas.reduce((t, l) => t + l.maximo * l.cantidad, 0);
  const diferencia = centimos(presupuesto - suma);
  if (Math.abs(diferencia) <= presupuesto * TOLERANCIA) return null;
  return { suma: centimos(suma), presupuesto, diferencia };
}

// Vale antes y después de aceptarlo: la web no sabe aquí si la fila de la Revisión sigue abierta.
const COMO_SALE = 'el total solo sale en los documentos si lo aceptas con un motivo en la Revisión.';

/** «El desglose suma 2.000,00 € y el presupuesto es 10.000,00 €: faltan 8.000,00 €. …»; null sin descuadre. */
export function textoDescuadre(d) {
  if (!d) return null;
  const cifras = `El desglose suma ${eurosPorUnidad(d.suma)} y el presupuesto es ${eurosPorUnidad(d.presupuesto)}`;
  return d.diferencia > 0
    ? `${cifras}: faltan ${eurosPorUnidad(d.diferencia)}. Mira en el pliego qué parte no leyó Hermes; ${COMO_SALE}`
    : `${cifras}: sobran ${eurosPorUnidad(-d.diferencia)}. Mira en el pliego las cantidades y los máximos; ${COMO_SALE}`;
}
