// Cuántos puntos da el precio de un lote. Puro, con tests. La cuenta solo se hace aquí: los puntos dicen el precio y no
// salen en ningún documento ni van a ningún agente. Con qué fórmula lo decide el servidor (oferta/puntuacionPrecio.ts).
import { importeDeOferta } from './contextoPrecioFormato.js';
import { descuadreDe } from './desglosePrecio.js';
import { numeroONulo } from './formato.js';
import { importeFijo, lineasOfertadas, referenciaPrecio } from './ofertaFormato.js';
import { textoPorcentaje } from './porcentajeOferta.js';
import { eurosPorUnidad } from './preciosFormato.js';

const DOS = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const HASTA_DOS = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 });
const centimos = (n) => Math.round(n * 100) / 100;
// Con menos, la baja habitual es la de cuatro contratos sueltos.
const MIN_PARECIDOS = 5;

const FORMAS = {
  proporcional: 'Proporcional a la mejor oferta',
  baja_relativa: 'Según tu baja frente a la mayor',
  logaritmica: 'Logarítmica',
  tope_de_baja: 'Según tu baja, hasta un tope',
  lineal_entre_limites: 'Lineal entre el mínimo y el máximo',
  otra: 'Otra (se calcula a mano)',
};
const EN_EUROS = ['proporcional', 'baja_relativa', 'logaritmica', 'tope_de_baja', 'otra'];
const EN_PORCENTAJE = ['lineal_entre_limites', 'proporcional', 'baja_relativa', 'otra'];

/** Las formas que se pueden elegir en un lote, para el desplegable. */
export const formasDe = (oe) =>
  (oe?.porcentaje ? EN_PORCENTAJE : EN_EUROS).map((f) => ({ valor: f, texto: FORMAS[f] }));

/**
 * Los puntos de una oferta, de 0 al máximo; null si la cuenta no sale (0 entre 0, falta el máximo).
 * oferta, rival (la mejor de los demás; null = nadie más), minimo y maximo: en la misma unidad, euros o porcentaje.
 * gana: 'menor' o 'mayor', cuál puntúa más.
 */
export function puntosDe(p, { oferta, rival = null, minimo = 0, maximo = null, gana = 'menor' }) {
  if (!p || typeof oferta !== 'number') return null;
  const menor = gana === 'menor';
  const mejor = rival === null ? oferta : menor ? Math.min(oferta, rival) : Math.max(oferta, rival);
  // Lo que se mejora el punto de partida: el máximo si gana el menor, el mínimo si gana el mayor.
  const mejora = (n) => (menor ? maximo - n : n - minimo);
  const partes = {
    // La mejor saca el máximo también con un 0 %, donde la división no sale.
    proporcional: () => (oferta === mejor ? 1 : menor ? mejor / oferta : oferta / mejor),
    logaritmica: () => (oferta === mejor ? 1 : 1 + Math.log10(menor ? mejor / oferta : oferta / mejor)),
    baja_relativa: () => (maximo === null ? null : mejora(oferta) / mejora(mejor)),
    tope_de_baja: () => (maximo ? Math.min((maximo - oferta) / maximo, p.tope_baja) / p.tope_baja : null),
    lineal_entre_limites: () => (maximo === null ? null : mejora(oferta) / (maximo - minimo)),
  };
  const parte = partes[p.forma]?.() ?? null;
  if (parte === null || Number.isNaN(parte)) return null;
  return centimos(p.puntos * Math.min(1, Math.max(0, parte)));
}

// El máximo del pliego en la misma cuenta que la oferta: el del lote o, con un solo precio sin cantidad, el de la unidad.
function maximoDeLineas(lineas, oe) {
  if (lineas.some((l) => l.maximo == null)) return null;
  return importeDeOferta({ unitarios: lineas.map((l) => ({ concepto: l.concepto, precio: l.maximo })) }, oe);
}

/**
 * Lo que se compara en la fórmula: lo que se oferta, sin las partes que pone el pliego. null si aún no hay precio o
 * falta alguna cantidad.
 */
export function comparado(oferta, oe) {
  if (!oferta) return null;
  if (oe?.porcentaje) {
    const { minimo, maximo, gana } = oe.porcentaje;
    return typeof oferta.porcentaje === 'number'
      ? { valor: oferta.porcentaje, minimo, maximo, gana, unidad: '%' }
      : null;
  }
  const lineas = lineasOfertadas(oe);
  const sinFijo = { ...oe, partes_fijas: [] };
  const total = importeDeOferta(oferta, sinFijo);
  if (!lineas.length) return total ? { valor: total, maximo: referenciaPrecio(oe).base, unidad: null } : null;
  if (total) return { valor: total, maximo: maximoDeLineas(lineas, sinFijo), unidad: null };
  const precio = lineas.length === 1 ? oferta.unitarios?.[0]?.precio : null;
  return precio ? { valor: precio, maximo: lineas[0].maximo, unidad: lineas[0].unidad } : null;
}

const textoValor = (n, unidad) => (unidad === '%' ? textoPorcentaje(n) : eurosPorUnidad(n, unidad));
const DEPENDE = new Set(['proporcional', 'baja_relativa', 'logaritmica']);
const MIRA_LA_BAJA = new Set(['baja_relativa', 'tope_de_baja']);

function porBajas(p, c, sugerido) {
  if (!sugerido?.bajas || !c.maximo || c.unidad === '%') return [];
  return [
    ['habitual', 'Si la mejor rival hace la baja habitual', sugerido.bajas.habitual],
    ['fuerte', 'Si la mejor rival hace una baja fuerte', sugerido.bajas.fuerte],
  ].map(([clave, texto, baja]) => {
    const rival = centimos(c.maximo * (1 - baja));
    return {
      clave,
      texto: `${texto} (${HASTA_DOS.format(baja * 100)} %, ${textoValor(rival, c.unidad)})`,
      puntos: puntosDe(p, { ...c, oferta: c.valor, rival }),
    };
  });
}

function avisoDe(c, sugerido) {
  if (c.unidad === '%') return 'No hay datos de qué ofertan los demás: escribe tú la mejor rival.';
  const n = sugerido?.comparables ?? 0;
  if (!n) return 'No hay contratos parecidos: escribe tú la mejor rival.';
  return n < MIN_PARECIDOS
    ? `Solo hay ${n} ${n === 1 ? 'contrato parecido' : 'contratos parecidos'}: tómalo como orientación.`
    : null;
}

/**
 * Los puntos de lo que hay en la fila: exactos si la fórmula no mira a los demás; si no, por supuestos (solos, la baja
 * habitual y una fuerte de contratos parecidos). null sin precio o sin fórmula.
 * @returns {{ maximo, exactos: number | null, supuestos: { clave, texto, puntos }[], aviso: string | null, comparado } | null}
 */
export function puntosDelPrecio({ puntuacion: p, oferta, oe, sugerido = null }) {
  const c = p ? comparado(oferta, oe) : null;
  if (!c) return null;
  if (!DEPENDE.has(p.forma))
    return {
      maximo: p.puntos,
      exactos: puntosDe(p, { ...c, oferta: c.valor }),
      supuestos: [],
      aviso: null,
      comparado: c,
    };
  const solos = { clave: 'solos', texto: 'Si nadie mejora tu oferta', puntos: puntosDe(p, { ...c, oferta: c.valor }) };
  return {
    maximo: p.puntos,
    exactos: null,
    supuestos: [solos, ...porBajas(p, c, sugerido)],
    aviso: avisoDe(c, sugerido),
    comparado: c,
  };
}

/** Los puntos si la mejor rival es la que se escribe a mano; null si está vacía o no es un número. */
export function puntosConRival(texto, p, c) {
  const n = numeroONulo(String(texto ?? '').replace(/%\s*$/, ''));
  if (n === null || Number.isNaN(n) || (n === 0 && c.unidad !== '%')) return null;
  return puntosDe(p, { ...c, oferta: c.valor, rival: n });
}

/** «37,72 de 40»; sin cuenta posible, por qué. */
export const textoPuntos = (n, maximo) =>
  n === null
    ? 'no se puede calcular sin ninguna baja: mira qué dice el pliego'
    : `${DOS.format(n)} de ${HASTA_DOS.format(maximo)}`;

/** «Fórmula: según tu baja, hasta un tope del 10 %.» */
export function textoFormula(p) {
  const forma = FORMAS[p.forma].charAt(0).toLowerCase() + FORMAS[p.forma].slice(1);
  return `Fórmula: ${forma}${p.tope_baja ? ` del ${HASTA_DOS.format(p.tope_baja * 100)} %` : ''}.`;
}

/** Por qué no hay puntos, o null si los hay. oe: con la parte que faltaba en el desglose, si ya la dijo una persona. */
export function motivoSinPuntos(vigente, oe, oferta = null) {
  if (!vigente) return null;
  if (descuadreDe(oe)) return 'Los puntos saldrán cuando el desglose sume el presupuesto.';
  const { motivo, propuesta } = vigente;
  if (motivo === 'sin_clasificar')
    return 'El guion no dice con qué fórmula se puntúa el precio: elígela para ver los puntos.';
  if (motivo === 'otra')
    return 'La fórmula de este pliego no es de las que se saben calcular: los puntos se calculan a mano.';
  if (motivo === 'no_coincide')
    return `Hermes leyó «${FORMAS[propuesta.forma]}» con ${HASTA_DOS.format(propuesta.puntos)} puntos y no casa con el texto del pliego: elige la buena para ver los puntos.`;
  if (MIRA_LA_BAJA.has(vigente.puntuacion?.forma) && comparado(oferta, oe)?.maximo === null)
    return 'El guion no dice el máximo de este precio: sin él no se sabe la baja ni los puntos.';
  return null;
}

/** Qué se compara cuando el pliego pone una parte: la fórmula no siempre lo aclara. null si se oferta todo. */
export const avisoParteFija = (oe) =>
  importeFijo(oe) ? 'La cuenta es sobre lo que ofertas, sin la parte que pone el pliego.' : null;

/** El formulario de la fórmula, desde la vigente o la propuesta. */
export function formularioFormula(vigente, oe) {
  const p = vigente?.puntuacion ?? vigente?.propuesta;
  return {
    forma: p?.forma ?? formasDe(oe)[0].valor,
    puntos: p?.puntos ? HASTA_DOS.format(p.puntos) : '',
    tope: p?.tope_baja ? HASTA_DOS.format(p.tope_baja * 100) : '',
  };
}

/**
 * Lo elegido, como lo guarda el servidor, con el texto de la fórmula que se tenía delante.
 * @returns {{ data: object | null, error: string | null }}
 */
export function leerFormula(campos, formula) {
  const puntos = numeroONulo(campos.puntos);
  if (puntos === null || Number.isNaN(puntos) || puntos === 0 || puntos > 100)
    return { data: null, error: 'Escribe los puntos máximos del precio, hasta 100 (p. ej. 40).' };
  if (campos.forma !== 'tope_de_baja')
    return { data: { forma: campos.forma, puntos, tope_baja: null, formula }, error: null };
  const tope = numeroONulo(String(campos.tope ?? '').replace(/%\s*$/, ''));
  if (tope === null || Number.isNaN(tope) || tope === 0 || tope > 100)
    return { data: null, error: 'Escribe la baja que ya da todos los puntos, en porcentaje (p. ej. 10).' };
  return {
    data: { forma: campos.forma, puntos, tope_baja: Math.round(tope * 10_000) / 1_000_000, formula },
    error: null,
  };
}

/** Las ofertas guardadas con la fórmula del lote puesta; sin oferta del lote, una pendiente que solo la lleva. */
export function ofertasConFormula(guardadas = [], lote, puntuacion) {
  const esEste = (o) => (o.lote ?? null) === (lote ?? null);
  if (guardadas.some(esEste)) return guardadas.map((o) => (esEste(o) ? { ...o, puntuacion } : o));
  return [...guardadas, { lote: lote ?? null, pendiente: true, importe: null, unitarios: [], puntuacion }];
}
