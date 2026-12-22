// El desglose del precio que trae el guion frente al presupuesto: si las líneas no lo suman, falta una parte.
import type { Db } from '../store.js';
import type { EntradasComprobaciones, EstadoGuardado } from './comprobacionesEntradas.js';
import { MINUTOS_POR_ACCION, claveBloqueo, huellaDe, type Bloqueo } from './comprobacionesTipos.js';
import type { GuionBaseData, OfertaEconomicaLoteData } from './guion.js';
import { ofertaDeLote } from './guionLotes.js';
import type { ProblemaPrecio } from './preciosOferta.js';

// Un pliego que pide un tanto alzado más una bolsa de horas y un guion que solo leyó la bolsa dan un total
// plausible y falso. Mientras la diferencia no se resuelva o se acepte, ese total no sale en ningún documento.
const REGLA = 'guion_desglose';
// Los presupuestos se publican redondeados y los máximos por unidad también: hasta aquí es redondeo.
const TOLERANCIA = 0.01;

export type Descuadre = { suma: number; presupuesto: number; diferencia: number };

const centimos = (n: number): number => Math.round(n * 100) / 100;

/**
 * Lo que falta (o sobra, en negativo) para que Σ máximo × cantidad llegue al presupuesto. null si cuadra o
 * si no se puede comparar: sin líneas, sin algún máximo o cantidad, sin presupuesto, o una oferta de varios lotes
 * (su presupuesto no dice de cuál es).
 */
export function descuadreDe(oferta: OfertaEconomicaLoteData | null): Descuadre | null {
  const presupuesto = oferta?.presupuesto_base;
  if (!oferta || !presupuesto || !oferta.precios_unitarios.length || oferta.lotes.length > 1) return null;
  let suma = 0;
  for (const l of oferta.precios_unitarios) {
    if (l.maximo === null || l.cantidad === null) return null;
    suma += l.maximo * l.cantidad;
  }
  const diferencia = centimos(presupuesto - suma);
  if (Math.abs(diferencia) <= presupuesto * TOLERANCIA) return null;
  return { suma: centimos(suma), presupuesto, diferencia };
}

// Sin la versión del guion: si el nuevo trae la misma diferencia, lo que se aceptó sigue valiendo.
const huella = (lote: string | null, d: Descuadre): string => huellaDe(REGLA, lote, d.suma, d.presupuesto);

const abierto = (lote: string | null, d: Descuadre, g: Pick<EstadoGuardado, 'estado' | 'huella'> | undefined) =>
  g?.estado !== 'riesgo_aceptado' || g.huella !== huella(lote, d);

// Sin importes: Hermes y el MCP también leen los títulos. Las cifras las enseña la web en la fila.
function titulo(lote: string | null, d: Descuadre): string {
  const cual = lote ? ` del lote ${lote}` : '';
  return d.diferencia > 0
    ? `El desglose del precio${cual} que leyó Hermes no suma ${lote ? 'su' : 'el'} presupuesto: falta una parte y el total queda pendiente`
    : `El desglose del precio${cual} que leyó Hermes pasa del presupuesto: el total queda pendiente`;
}

function fila(lote: string | null, o: OfertaEconomicaLoteData, d: Descuadre): Bloqueo {
  return {
    clave: claveBloqueo(REGLA, lote),
    categoria: 'precio',
    lote,
    gravedad: 'riesgo',
    titulo: titulo(lote, d),
    cita: {
      documento: o.documento ?? o.archivo,
      pagina: o.pagina ?? null,
      texto: o.formula.slice(0, 300),
      comprobada: false,
    },
    actor: 'tu',
    accion: { tipo: 'fijar_precio', destino: `precio-lote-${lote ?? 'unico'}` },
    propuesta: null,
    minutos: MINUTOS_POR_ACCION.fijar_precio,
    estado: 'abierto',
    huella: huella(lote, d),
  };
}

// Los del ámbito y los que ya tienen precio: cada total que pueda salir en un documento tiene su fila.
function lotesDe(e: Pick<EntradasComprobaciones, 'ambito' | 'decisiones'>): (string | null)[] {
  const lotes = [...new Set([...e.ambito, ...(e.decisiones?.datos.ofertas ?? []).map((o) => o.lote)])];
  return lotes.length ? lotes : [null];
}

/** Regla de las comprobaciones: una fila riesgo por lote cuyo desglose no suma el presupuesto. */
export function reglaDesglose(e: Pick<EntradasComprobaciones, 'guion' | 'decisiones' | 'ambito'>): Bloqueo[] {
  if (!e.guion) return [];
  const g = e.guion.datos;
  return lotesDe(e).flatMap((lote) => {
    const o = ofertaDeLote(g, lote);
    const d = descuadreDe(o);
    return o && d ? [fila(lote, o, d)] : [];
  });
}

/** ¿El total de este lote está pendiente? Con las filas guardadas de las comprobaciones, ya leídas. */
export function totalPendiente(
  g: GuionBaseData,
  lote: string | null,
  guardados: ReadonlyMap<string, Pick<EstadoGuardado, 'estado' | 'huella'>>,
): boolean {
  const d = descuadreDe(ofertaDeLote(g, lote));
  return d !== null && abierto(lote, d, guardados.get(claveBloqueo(REGLA, lote)));
}

/** Lo mismo leyendo de la base lo que se aceptó: para la hoja de datos, los valores a teclear y el registro. */
export function lotesConDescuadre(db: Db, id: string, g: GuionBaseData | null): (lote: string | null) => boolean {
  return (lote) => {
    const d = g ? descuadreDe(ofertaDeLote(g, lote)) : null;
    if (!d) return false;
    const guardado = db
      .prepare(
        'SELECT estado, huella FROM oferta_bloqueos WHERE licitacion_id = ? AND clave = ? ORDER BY id DESC LIMIT 1',
      )
      .get(id, claveBloqueo(REGLA, lote)) as Pick<EstadoGuardado, 'estado' | 'huella'> | undefined;
    return abierto(lote, d, guardado);
  };
}

/** El total pendiente como problema de precio: con él, el paquete no se puede presentar. */
export const problemaDeDescuadre = (lote: string | null): ProblemaPrecio => ({
  tipo: 'precio_falta',
  gravedad: 'error',
  del_pliego: false,
  lote,
  mensaje: `El total${lote ? ` del lote ${lote}` : ''} está pendiente: el desglose que leyó Hermes no suma el presupuesto. Resuélvelo o acéptalo con motivo en la Revisión.`,
});
