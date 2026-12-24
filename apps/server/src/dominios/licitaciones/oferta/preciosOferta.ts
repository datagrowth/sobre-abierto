// Precios de la oferta por lote y por unidad (puro, sin base de datos).
import type { GuionBaseData, OfertaEconomicaLoteData, PrecioUnitarioData } from './guion.js';
import { lineasOfertadas, ofertaDeLote, umbralIlegible } from './guionLotes.js';
import { centimos, conAjustes, importeFijo, maximoOfertado, type AjustePrecioData } from './partesPrecio.js';
import { porcentajeDeMas, problemasDePorcentaje } from './porcentajeOferta.js';
import { textoEuros } from '../../../nucleo/empresa.js';
import { textoComparable } from '../temas.js';

// Cada lote decidido lleva su precio (o «pendiente»): un importe total, un precio por cada línea de
// precios_unitarios de su oferta económica en el guion o, si es lo que se oferta, un porcentaje. Lo que excluye la oferta (pasar del máximo, un lote sin
// precio) es un error al guardar; bajar del umbral de anormalidad se guarda con aviso (un precio unitario por
// debajo del umbral del pliego). Los mensajes no dicen el precio decidido: también los lee Hermes.
type PrecioConceptoData = { concepto: string; precio: number };
export type OfertaLoteData = {
  lote: string | null;
  pendiente: boolean;
  importe: number | null;
  unitarios: PrecioConceptoData[];
  porcentaje?: number | null;
  ajuste?: AjustePrecioData | null;
};

type TipoProblemaPrecio = 'precio_falta' | 'precio_maximo' | 'precio_anormal';
export type ProblemaPrecio = {
  tipo: TipoProblemaPrecio;
  gravedad: 'error' | 'aviso';
  del_pliego: boolean;
  lote: string | null;
  mensaje: string;
};

// presupuestos: el de cada lote en la licitación (cuando el guion no trae oferta propia del
// lote); estimado: el umbral de anormalidad estimado (art. 85 RGLCAP) de un lote, si el pliego no fija uno.
export type ContextoPrecios = {
  presupuestos?: Record<string, number | null>;
  estimado?: (lote: string | null) => { umbral: number; ofertas: number } | null;
};

const PORCENTAJE = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 });
const euros = (n: number, unidad: string | null = null) => `${textoEuros(n)}${unidad ? ` por ${unidad}` : ''}`;
const delLote = (lote: string | null) => (lote ? ` del lote ${lote}` : '');
const recorte = (t: string, max: number) => (t.length > max ? `${t.slice(0, max - 1)}…` : t);
const mismo = (a: string, b: string) => textoComparable(a.trim()) === textoComparable(b.trim());

/** Lo que se oferta, sin las partes fijas: Σ precio × cantidad, o el importe; null si falta algo o si es un porcentaje. */
function importeOfertado(o: OfertaLoteData, oferta: OfertaEconomicaLoteData | null): number | null {
  if (oferta?.porcentaje) return null;
  const lineas = lineasOfertadas(oferta);
  if (!lineas.length) return o.importe;
  let total = 0;
  for (const l of lineas) {
    const p = o.unitarios.find((u) => mismo(u.concepto, l.concepto));
    if (!p || l.cantidad === null) return null;
    total += p.precio * l.cantidad;
  }
  return centimos(total);
}

/** El importe total de un lote, sin impuestos: lo que se oferta más lo que el pliego ya da fijo; null si falta algo. */
export function importeDeLote(o: OfertaLoteData, oferta: OfertaEconomicaLoteData | null): number | null {
  const ofertado = importeOfertado(o, oferta);
  return ofertado === null ? null : centimos(ofertado + importeFijo(oferta));
}

/** Lo máximo que puede valer el lote: lo máximo que se puede ofertar más las partes fijas. */
export function importeMaximo(oferta: OfertaEconomicaLoteData | null, presupuesto?: number | null): number | null {
  const maximo = maximoOfertado(oferta, presupuesto);
  return maximo === null ? null : centimos(maximo + importeFijo(oferta));
}

/**
 * Con un importe global, el precio de cada línea del pliego con la misma baja, a dos decimales: algunos modelos de
 * oferta lo piden además del total. Vacío si se teclea por líneas, si falta el importe o si la oferta es de varios
 * lotes (su presupuesto no es el de este).
 */
export function preciosDerivados(o: OfertaLoteData, oferta: OfertaEconomicaLoteData | null): PrecioConceptoData[] {
  const maximo = maximoOfertado(oferta);
  if (!oferta?.importe_global || oferta.lotes.length > 1 || o.importe === null || !maximo) return [];
  const queda = o.importe / maximo;
  return oferta.precios_unitarios.flatMap((l) =>
    l.maximo === null ? [] : [{ concepto: l.concepto, precio: centimos(l.maximo * queda) }],
  );
}

/** La baja de un lote sobre lo máximo que puede valer, o sobre el máximo por unidad con una sola línea sin cantidad. */
export function bajaDeLote(
  o: OfertaLoteData,
  oferta: OfertaEconomicaLoteData | null,
  presupuesto: number | null = oferta?.presupuesto_base ?? null,
): number | null {
  const lineas = lineasOfertadas(oferta);
  if (lineas.length === 1 && lineas[0]!.cantidad === null) {
    const p = o.unitarios.find((u) => mismo(u.concepto, lineas[0]!.concepto));
    return p && lineas[0]!.maximo ? 1 - p.precio / lineas[0]!.maximo : null;
  }
  const maximo = importeMaximo(oferta, presupuesto);
  const importe = importeDeLote(o, oferta);
  return importe === null || !maximo ? null : 1 - importe / maximo;
}

/** El precio mínimo antes de ser anormal: el máximo menos la baja del umbral. */
export const umbralMinimo = (maximo: number, umbral: number): number =>
  Math.round(maximo * (1 - umbral) * 10_000) / 10_000;

function problemasDeEstructura(d: { lotes: string[]; ofertas: OfertaLoteData[] }): ProblemaPrecio[] {
  const esperados: (string | null)[] = d.lotes.length ? d.lotes : [null];
  const falta = (lote: string | null, mensaje: string): ProblemaPrecio => ({
    tipo: 'precio_falta',
    gravedad: 'error',
    del_pliego: false,
    lote,
    mensaje,
  });
  const vistos = new Set<string | null>();
  const sobran = d.ofertas.flatMap((o) => {
    if (vistos.has(o.lote)) return [falta(o.lote, `El precio${delLote(o.lote)} está dos veces: deja uno.`)];
    vistos.add(o.lote);
    if (esperados.includes(o.lote)) return [];
    return [
      falta(
        o.lote,
        o.lote === null
          ? 'Hay un precio sin lote y la oferta va por lotes: fíjalo lote a lote.'
          : `Hay un precio para el lote ${o.lote}, al que no vamos: quítalo.`,
      ),
    ];
  });
  const faltan = esperados
    .filter((l) => !d.ofertas.some((o) => o.lote === l))
    .map((l) => falta(l, `Falta el precio${l ? ` del lote ${l}` : ' de la oferta'} (o márcalo pendiente).`));
  return [...faltan, ...sobran];
}

function anormal(
  lote: string | null,
  que: string,
  minimo: { valor: number; unidad: string | null; umbral: number; pliego: boolean; ofertas: number },
): ProblemaPrecio {
  const baja = `baja del ${PORCENTAJE.format(minimo.umbral * 100)} %: ${euros(minimo.valor, minimo.unidad)}`;
  return minimo.pliego
    ? {
        tipo: 'precio_anormal',
        gravedad: 'aviso',
        del_pliego: true,
        lote,
        mensaje: `${que}${delLote(lote)} está por debajo del umbral de anormalidad que fija el pliego (${baja}): habría que justificarlo y puede quedar fuera o sin puntos. Súbelo al menos hasta ahí.`,
      }
    : {
        tipo: 'precio_anormal',
        gravedad: 'aviso',
        del_pliego: false,
        lote,
        mensaje: `${que}${delLote(lote)} está por debajo del umbral de anormalidad estimado (${baja}; art. 85 RGLCAP con ${minimo.ofertas} ofertas esperadas): habría que justificarlo. Revísalo con el pliego.`,
      };
}

type Limite = {
  lote: string | null;
  que: string;
  precio: number;
  maximo: number | null;
  unidad: string | null;
  excluye: string;
};

function problemasDeLimite(l: Limite, oferta: OfertaEconomicaLoteData | null, ctx: ContextoPrecios): ProblemaPrecio[] {
  if (l.maximo === null) return [];
  if (l.precio > l.maximo + 1e-9)
    return [
      {
        tipo: 'precio_maximo',
        gravedad: 'error',
        del_pliego: false,
        lote: l.lote,
        mensaje: `${l.que}${delLote(l.lote)} supera ${l.excluye} (${euros(l.maximo, l.unidad)}): la oferta se excluye. Bájalo.`,
      },
    ];
  const pliego = oferta?.umbral_baja ?? null;
  const est = pliego === null ? (ctx.estimado?.(l.lote) ?? null) : null;
  const umbral = pliego ?? est?.umbral ?? null;
  if (umbral === null) return [];
  const valor = umbralMinimo(l.maximo, umbral);
  return l.precio >= valor - 1e-6
    ? []
    : [
        anormal(l.lote, l.que, {
          valor,
          unidad: l.unidad,
          umbral,
          pliego: pliego !== null,
          ofertas: est?.ofertas ?? 0,
        }),
      ];
}

function problemasDeUnitarios(
  o: OfertaLoteData,
  oferta: OfertaEconomicaLoteData,
  ctx: ContextoPrecios,
): ProblemaPrecio[] {
  const lineas = lineasOfertadas(oferta);
  const error = (mensaje: string): ProblemaPrecio => ({
    tipo: 'precio_falta',
    gravedad: 'error',
    del_pliego: false,
    lote: o.lote,
    mensaje,
  });
  const ajenos = o.unitarios
    .filter((u) => !lineas.some((l) => mismo(l.concepto, u.concepto)))
    .map((u) =>
      error(
        `«${u.concepto}» no es ningún precio de la oferta económica${delLote(o.lote)} en el guion: los que hay son ${lineas.map((l) => `«${l.concepto}»`).join(', ')}.`,
      ),
    );
  return [
    ...ajenos,
    ...lineas.flatMap((l: PrecioUnitarioData) => {
      const p = o.unitarios.find((u) => mismo(u.concepto, l.concepto));
      if (!p) return [error(`Falta el precio de «${l.concepto}»${delLote(o.lote)} (o marca el lote pendiente).`)];
      return problemasDeLimite(
        {
          lote: o.lote,
          que: `El precio por ${l.unidad}${lineas.length > 1 ? ` («${l.concepto}»)` : ''}`,
          precio: p.precio,
          maximo: l.maximo,
          unidad: l.unidad,
          excluye: 'el precio máximo',
        },
        oferta,
        ctx,
      );
    }),
  ];
}

function presupuestoDe(o: OfertaLoteData, oferta: OfertaEconomicaLoteData | null, ctx: ContextoPrecios): number | null {
  const propia = oferta && o.lote !== null && oferta.lotes.includes(o.lote) && oferta.lotes.length === 1;
  const delLoteLic = o.lote === null ? null : (ctx.presupuestos?.[o.lote] ?? null);
  return (propia ? oferta.presupuesto_base : null) ?? delLoteLic ?? oferta?.presupuesto_base ?? null;
}

// El pliego da un literal con porcentajes que no se leyó como umbral: se usa el estimado, con aviso.
function avisoUmbralIlegible(lote: string | null, oferta: OfertaEconomicaLoteData | null): ProblemaPrecio[] {
  const literal = oferta?.umbral_anormalidad;
  if (!literal || oferta.umbral_baja != null || !umbralIlegible(literal)) return [];
  return [
    {
      tipo: 'precio_anormal',
      gravedad: 'aviso',
      del_pliego: false,
      lote,
      mensaje: `No se pudo leer el umbral de anormalidad del pliego${delLote(lote)} («${recorte(literal, 200)}»): compruébalo a mano; el que se usa es el estimado.`,
    },
  ];
}

function problemasDeOferta(o: OfertaLoteData, g: GuionBaseData, ctx: ContextoPrecios): ProblemaPrecio[] {
  if (o.pendiente) return [];
  const oferta = ofertaDeLote(g, o.lote);
  if (oferta?.porcentaje) return problemasDePorcentaje(o, oferta.porcentaje);
  const deMas = porcentajeDeMas(o, oferta);
  if (deMas.length) return deMas;
  if (oferta && lineasOfertadas(oferta).length)
    return [...problemasDeUnitarios(o, oferta, ctx), ...avisoUmbralIlegible(o.lote, oferta)];
  if (o.importe === null)
    return [
      {
        tipo: 'precio_falta',
        gravedad: 'error',
        del_pliego: false,
        lote: o.lote,
        mensaje: `Falta el importe${delLote(o.lote)} (o márcalo pendiente).`,
      },
    ];
  const presupuesto = o.lote ? 'presupuesto del lote' : 'presupuesto base';
  const excluye = importeFijo(oferta) ? `lo que queda del ${presupuesto} sin las partes fijas` : `el ${presupuesto}`;
  return [
    ...problemasDeLimite(
      {
        lote: o.lote,
        que: 'El precio decidido',
        precio: o.importe,
        maximo: maximoOfertado(oferta, presupuestoDe(o, oferta, ctx)),
        unidad: null,
        excluye,
      },
      oferta,
      ctx,
    ),
    ...avisoUmbralIlegible(o.lote, oferta),
  ];
}

/**
 * Lo que no cuadra del precio de cada lote con el guion: errores (no se guarda: falta un lote,
 * sobra uno, pasa del máximo) y avisos (por debajo del umbral de anormalidad; `del_pliego`
 * si lo fija el pliego, que en la coherencia bloquea).
 */
export function problemasDePrecios(
  d: { lotes: string[]; ofertas: OfertaLoteData[] },
  g: GuionBaseData,
  ctx: ContextoPrecios = {},
): ProblemaPrecio[] {
  const conPartes = conAjustes(g, d.ofertas);
  const todos = [...problemasDeEstructura(d), ...d.ofertas.flatMap((o) => problemasDeOferta(o, conPartes, ctx))];
  return [...todos.filter((p) => p.gravedad === 'error'), ...todos.filter((p) => p.gravedad === 'aviso')];
}

// El precio único de unas decisiones anteriores a los precios por lote, lote a lote.
function repartir(o: OfertaLoteData, lotes: string[], g: GuionBaseData): OfertaLoteData[] {
  return lotes.map((lote) => {
    const unitario = lineasOfertadas(ofertaDeLote(g, lote)).length === 1;
    return lotes.length === 1 || unitario ? { ...o, lote } : { lote, pendiente: true, importe: null, unitarios: [] };
  });
}

/**
 * Las ofertas de unas decisiones en su forma de ahora: sin ninguna, cada lote pendiente; un
 * solo precio sin lote (decisiones anteriores a los precios por lote) vale para cada lote
 * decidido si es un precio unitario o hay un solo lote; un importe total con varios lotes
 * no se reparte (sería el total del contrato en cada lote): cada lote vuelve a pendiente; y
 * un importe en un lote con un solo precio unitario es ese precio.
 */
export function normalizarOfertas(ofertas: OfertaLoteData[], lotes: string[], g: GuionBaseData): OfertaLoteData[] {
  const base = ofertas.length ? ofertas : [{ lote: null, pendiente: true, importe: null, unitarios: [] }];
  const porLote = base.length === 1 && base[0]!.lote === null && lotes.length ? repartir(base[0]!, lotes, g) : base;
  const conPartes = conAjustes(g, porLote);
  return porLote.map((o) => {
    const lineas = lineasOfertadas(ofertaDeLote(conPartes, o.lote));
    if (o.importe === null || o.unitarios.length || lineas.length !== 1) return o;
    return { ...o, importe: null, unitarios: [{ concepto: lineas[0]!.concepto, precio: o.importe }] };
  });
}
