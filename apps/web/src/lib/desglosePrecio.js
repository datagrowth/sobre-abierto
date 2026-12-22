// De qué se compone el precio de un lote: las líneas del pliego, las partes que ya da fijas y si se oferta un
// importe global. Puro, con tests. Gemela de oferta/partesPrecio.ts en el servidor, que es quien deja el total
// pendiente en los documentos.
import { importeDeOferta } from './contextoPrecioFormato.js';
import { TIPO_GENERAL } from './datosAnexoFormato.js';
import { importeFijo, lineasOfertadas, referenciaPrecio } from './ofertaFormato.js';
import { eurosPorUnidad } from './preciosFormato.js';

const TOLERANCIA = 0.01;
const PORCENTAJE = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 });
const centimos = (n) => Math.round(n * 100) / 100;

function sumaDeLineas(oe) {
  const lineas = oe?.precios_unitarios ?? [];
  if (!lineas.length || lineas.some((l) => l.maximo == null || l.cantidad == null)) return null;
  return centimos(lineas.reduce((t, l) => t + l.maximo * l.cantidad, 0));
}

/**
 * Lo que falta (o sobra, en negativo) para que Σ máximo × cantidad más las partes fijas llegue al presupuesto. null si
 * cuadra o si no se puede comparar: sin líneas, sin algún máximo o cantidad, sin presupuesto, o una oferta de varios lotes.
 */
export function descuadreDe(oe) {
  const presupuesto = oe?.presupuesto_base;
  const lineas = sumaDeLineas(oe);
  if (!presupuesto || lineas === null || (oe.lotes ?? []).length > 1) return null;
  const suma = centimos(lineas + importeFijo(oe));
  const diferencia = centimos(presupuesto - suma);
  if (Math.abs(diferencia) <= presupuesto * TOLERANCIA) return null;
  return { suma, presupuesto, diferencia };
}

// Vale antes y después de aceptarlo: la web no sabe aquí si la fila de la Revisión sigue abierta.
const COMO_SALE = 'el total solo sale en los documentos si lo resuelves o lo aceptas con un motivo en la Revisión.';

/** «El desglose suma 2.000,00 € y el presupuesto es 10.000,00 €: faltan 8.000,00 €. …»; null sin descuadre. */
export function textoDescuadre(d) {
  if (!d) return null;
  const cifras = `El desglose suma ${eurosPorUnidad(d.suma)} y el presupuesto es ${eurosPorUnidad(d.presupuesto)}`;
  return d.diferencia > 0
    ? `${cifras}: faltan ${eurosPorUnidad(d.diferencia)}. Mira en el pliego qué parte no leyó Hermes; ${COMO_SALE}`
    : `${cifras}: sobran ${eurosPorUnidad(-d.diferencia)}. Mira en el pliego las cantidades y los máximos; ${COMO_SALE}`;
}

/** El ajuste guardado, si sigue valiendo: falta justo ese importe (el guion no lo trae ya ni ha cambiado las cifras). */
export function ajusteVigente(oe, ajuste) {
  const falta = ajuste ? descuadreDe(oe)?.diferencia : undefined;
  return falta !== undefined && Math.abs(falta - ajuste.importe) <= 0.011 ? ajuste : null;
}

/** La oferta económica con la parte que faltaba, dicha por una persona. */
export function conAjuste(oe, ajuste) {
  if (!ajusteVigente(oe, ajuste)) return oe;
  const { tipo, concepto, importe } = ajuste;
  if (tipo === 'fija') return { ...oe, partes_fijas: [...(oe.partes_fijas ?? []), { concepto, importe }] };
  return {
    ...oe,
    importe_global: true,
    precios_unitarios: [...oe.precios_unitarios, { concepto, unidad: 'contrato', maximo: importe, cantidad: 1 }],
  };
}

const CONCEPTO = { fija: 'Importe cerrado del pliego', ofertada: 'Resto del contrato' };

/** El ajuste que resuelve lo que falta: 'fija' (la pone el pliego) u 'ofertada' (entra en la oferta); null si no falta nada. */
export function ajustePara(oe, tipo) {
  const d = descuadreDe(oe);
  return d && d.diferencia > 0 ? { tipo, concepto: CONCEPTO[tipo], importe: d.diferencia } : null;
}

/** Con un importe global, el precio de cada línea del pliego con la misma baja, a dos decimales. */
export function preciosDerivados(importe, oe) {
  const { base } = referenciaPrecio(oe);
  const maximo = base ?? sumaDeLineas(oe);
  if (!oe?.importe_global || (oe.lotes ?? []).length > 1 || !importe || !maximo) return [];
  return oe.precios_unitarios
    .filter((l) => l.maximo != null)
    .map((l) => ({ concepto: l.concepto, unidad: l.unidad, precio: centimos((l.maximo * importe) / maximo) }));
}

/** El impuesto decidido en la oferta (datos del anexo) o, si no, el del guion con su tipo general; null si no se sabe. */
function impuestoDe(datosAnexo, oe) {
  const decidido = datosAnexo?.impuesto;
  const nombre = decidido?.tipo ?? oe?.impuesto_aparte ?? null;
  return nombre ? { nombre, tipo: decidido?.porcentaje ?? TIPO_GENERAL[nombre] ?? 0 } : null;
}

/**
 * El total de lo que hay en la fila, sin y con impuesto; null si falta algún precio o alguna cantidad. completo: el
 * desglose cuadra con el presupuesto. baja: sobre todo lo que puede valer el lote, solo si no la dice ya la línea.
 */
export function totalDe(oferta, oe, datosAnexo = null) {
  const total = importeDeOferta(oferta, oe);
  if (!total) return null;
  const lineas = lineasOfertadas(oe);
  const fijo = importeFijo(oe);
  const maximo = lineas.length ? centimos((sumaDeLineas(oe) ?? 0) + fijo) : (oe?.presupuesto_base ?? null);
  const imp = impuestoDe(datosAnexo, oe);
  return {
    total,
    fijo,
    completo: descuadreDe(oe) === null,
    baja: maximo && (fijo || lineas.length > 1) ? 1 - total / maximo : null,
    impuesto: imp?.nombre ?? null,
    tipo: imp?.tipo ?? null,
    conImpuesto: imp ? centimos(total + Math.round(total * imp.tipo) / 100) : null,
  };
}

/** «Total sin impuestos: 30.000,00 € (25.500,00 € que ofertas y 4.500,00 € fijos del pliego) · baja del 13,04 % · con IVA del 21 %: 36.300,00 €». */
export function textoTotal(t) {
  if (!t) return null;
  if (!t.completo) return `Suma de las líneas leídas, sin impuestos: ${eurosPorUnidad(t.total)}. No es el total.`;
  const partes = t.fijo
    ? ` (${eurosPorUnidad(centimos(t.total - t.fijo))} que ofertas y ${eurosPorUnidad(t.fijo)} fijos del pliego)`
    : '';
  const impuesto =
    t.impuesto === 'exento'
      ? 'exento de impuestos'
      : t.impuesto
        ? `con ${t.impuesto} del ${PORCENTAJE.format(t.tipo)} %: ${eurosPorUnidad(t.conImpuesto)}`
        : null;
  return [
    `Total sin impuestos: ${eurosPorUnidad(t.total)}${partes}`,
    t.baja === null ? null : `baja del ${PORCENTAJE.format(t.baja * 100)} %`,
    impuesto,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** «Con la misma baja, cada línea del pliego queda en: Mantenimiento, 7.200,00 €; Bolsa de horas, 22,50 € por hora.» */
export function textoDerivados(precios) {
  if (!precios.length) return null;
  const linea = (p) => `${p.concepto}, ${eurosPorUnidad(p.precio, p.unidad === 'contrato' ? null : p.unidad)}`;
  return `Con la misma baja, cada línea del pliego queda en: ${precios.map(linea).join('; ')}.`;
}
