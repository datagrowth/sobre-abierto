// Etiquetas «Solo precio» y «Sin memoria técnica»: se calculan al leer, con los criterios de adjudicación de la
// PLACSP o, si los hay, con los de la ficha, que no tapa un juicio de valor que publique la PLACSP. Ante la duda no hay
// etiqueta: decir «Solo precio» de un contrato en el que puntúa una memoria es el peor fallo.
import { z } from 'zod';
import { idsDelAmbito, lotesDeFila, TODOS_LOS_LOTES, type FilaLotes } from './lotes.js';
import type { Db } from './store.js';
import { textoComparable } from './temas.js';

export const TIPOS_VALORACION = ['solo_precio', 'sin_memoria'] as const;
export type TipoValoracion = (typeof TIPOS_VALORACION)[number];
/** lotes: null si vale para todo el contrato. */
export type Marca = { tipo: TipoValoracion; lotes: string[] | null; texto: string };
export type Valoracion = { marcas: Marca[]; origen: 'placsp' | 'ficha' };

const NOMBRES: Record<TipoValoracion, string> = { solo_precio: 'Solo precio', sin_memoria: 'Sin memoria técnica' };
// Con más lotes que estos, el texto los cuenta en vez de enumerarlos.
const MAX_LOTES_ENUMERADOS = 5;

// Código de subtipo del precio entre los criterios de tipo OBJ de la PLACSP. Es el único que está respaldado: de
// los demás no se afirma nada.
const TIPO_FORMULA_PLACSP = 'OBJ';
const TIPO_JUICIO_PLACSP = 'SUBJ';
const SUBTIPO_PRECIO = '1';
// Por debajo de este total de puntos publicados, falta algo por publicar. Los totales 0, 1 y 10 son otra escala.
const TOTAL_MINIMO = 99;
const TOTALES_OTRA_ESCALA = [0, 1, 10];
// Texto de un criterio que es el precio y nada más, ya sin tildes ni signos.
const TEXTOS_PRECIO = ['precio', 'oferta economica'];
const PRECIO_EN_FICHA = /\bprecio\b|(oferta|proposicion) economica/;
// Llevan «sin» o «no», pero no niegan el precio: lo del IVA y «criterio no sujeto a juicio de valor».
const NEGACIONES_AJENAS = [
  /\bsin (incluir (el )?)?iva\b/g,
  /\biva no incluido\b/g,
  /\bno incluido el iva\b/g,
  /\bno (sujeto|evaluable)s?\b[^.;:]*?\bjuicios? de valor\b/g,
];

// Se leen con zod propio y sin exigir lo que guardó solo la versión nueva del mapper (subtipo, lote). Si algún criterio
// no se entiende se descartan todos: con criterios a medias no se etiqueta.
const CriterioPlacsp = z.object({
  tipo: z.string().nullable().optional(),
  subtipo: z.string().nullable().optional(),
  descripcion: z.string(),
  peso: z.number().finite().nullable().optional(),
  lote: z.string().nullable().optional(),
});
type CriterioPlacsp = z.infer<typeof CriterioPlacsp>;
const DatosCriterios = z.object({ criterios: z.array(CriterioPlacsp).catch([]) }).catch({ criterios: [] });

const CriterioFicha = z.object({
  descripcion: z.string(),
  tipo: z.string(),
  subcriterios: z.array(z.object({ descripcion: z.string() })).optional(),
});
type CriterioFicha = z.infer<typeof CriterioFicha>;
const CriteriosFicha = z.array(CriterioFicha).catch([]);

function leerJson(texto: string | null | undefined): unknown {
  if (!texto) return null;
  try {
    return JSON.parse(texto);
  } catch {
    return null;
  }
}

/** Texto comparable y sin signos: «PRECIO.» → «precio». */
const sinSignos = (t: string): string =>
  textoComparable(t)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function esPrecioPlacsp(c: CriterioPlacsp): boolean {
  return c.subtipo === SUBTIPO_PRECIO || TEXTOS_PRECIO.includes(sinSignos(c.descripcion));
}

/** «Mejoras sin incremento de precio» nombra el precio, pero es otra cosa: lleva «sin» o «no» antes de nombrarlo. */
function niegaElPrecio(comparable: string): boolean {
  const texto = NEGACIONES_AJENAS.reduce((t, frase) => t.replace(frase, ' '), comparable);
  const [antesDelPrecio = ''] = texto.split(PRECIO_EN_FICHA, 1);
  return /\b(sin|no)\b/.test(antesDelPrecio);
}

function esPrecioFicha(c: CriterioFicha): boolean {
  const textos = [c.descripcion, ...(c.subcriterios ?? []).map((s) => s.descripcion)];
  return textos.map(textoComparable).every((t) => PRECIO_EN_FICHA.test(t) && !niegaElPrecio(t));
}

function etiquetaDe(todosPrecio: boolean): TipoValoracion {
  return todosPrecio ? 'solo_precio' : 'sin_memoria';
}

function etiquetaPlacsp(criterios: CriterioPlacsp[]): TipoValoracion | null {
  if (!criterios.length || criterios.some((c) => c.tipo !== TIPO_FORMULA_PLACSP)) return null;
  // Lo que la PLACSP no publica puede ser una memoria: con puntos publicados que no llegan a 99 no se etiqueta. Un
  // total de otra escala (0, 1 o 10) solo vale si están publicados todos los pesos.
  const publicados = criterios.flatMap((c) => (c.peso == null ? [] : [c.peso]));
  if (publicados.length) {
    const total = Math.round(publicados.reduce((a, p) => a + p, 0) * 100) / 100;
    const otraEscala = publicados.length === criterios.length && TOTALES_OTRA_ESCALA.includes(total);
    if (total < TOTAL_MINIMO && !otraEscala) return null;
  }
  return etiquetaDe(criterios.every(esPrecioPlacsp));
}

function etiquetaFicha(criterios: CriterioFicha[]): TipoValoracion | null {
  if (!criterios.length || criterios.some((c) => c.tipo !== 'formula')) return null;
  return etiquetaDe(criterios.every(esPrecioFicha));
}

function textoLotes(ids: string[]): string {
  if (ids.length > MAX_LOTES_ENUMERADOS) return `${ids.length} lotes`;
  if (ids.length === 1) return `lote ${ids[0]}`;
  return `lotes ${ids.slice(0, -1).join(', ')} y ${ids.at(-1)}`;
}

function marca(tipo: TipoValoracion, lotes: string[] | null): Marca {
  return { tipo, lotes, texto: lotes ? `${NOMBRES[tipo]} · ${textoLotes(lotes)}` : NOMBRES[tipo] };
}

function conMarcas(marcas: Marca[], origen: Valoracion['origen']): Valoracion | null {
  return marcas.length ? { marcas, origen } : null;
}

function valoracionPlacsp(f: FilaLotes, criterios: CriterioPlacsp[]): Valoracion | null {
  if (!criterios.length) return null; // Sin leer los lotes, que es lo que más cuesta.
  const { lotes, presentacion, ambito } = lotesDeFila(f);
  const ids = lotes.map((l) => l.id);
  // Un criterio de un lote que el contrato no lista: datos incoherentes, no se etiqueta.
  if (criterios.some((c) => c.lote != null && !ids.includes(c.lote))) return null;
  const delContrato = criterios.filter((c) => c.lote == null);
  if (!ids.length) {
    const etiqueta = etiquetaPlacsp(delContrato);
    return conMarcas(etiqueta ? [marca(etiqueta, null)] : [], 'placsp');
  }

  // Lo guardado antes de leer los criterios de cada lote no trae la clave «lote» (null es del contrato): puede haber una
  // memoria en un lote que no consta.
  if (criterios.some((c) => c.lote === undefined)) return null;

  // Los criterios de un lote son los del contrato más los suyos.
  const etiquetas = new Map(
    ids.map((id) => [id, etiquetaPlacsp([...delContrato, ...criterios.filter((c) => c.lote === id)])] as const),
  );
  const todas = ids.map((id) => etiquetas.get(id) ?? null);

  // Hay que presentarse a todos los lotes: la oferta es una y vale lo que valga el peor lote.
  if (presentacion?.codigo === TODOS_LOS_LOTES) {
    if (todas.some((e) => e === null)) return null;
    return conMarcas([marca(etiquetaDe(todas.every((e) => e === 'solo_precio')), null)], 'placsp');
  }

  const primera = todas[0];
  if (primera && todas.every((e) => e === primera)) return conMarcas([marca(primera, null)], 'placsp');

  const enJuego = idsDelAmbito(ambito);
  const cuentan = enJuego.length ? enJuego : ids;
  const marcas = TIPOS_VALORACION.flatMap((tipo) => {
    const suyos = ids.filter((id) => cuentan.includes(id) && etiquetas.get(id) === tipo);
    return suyos.length ? [marca(tipo, suyos)] : [];
  });
  return conMarcas(marcas, 'placsp');
}

/**
 * Qué se puntúa en el contrato: solo el precio, o fórmulas sin memoria técnica. Null si no se sabe o si puntúa un
 * juicio de valor. criteriosFicha: el JSON de «criterios» de la ficha vigente.
 */
export function valoracionDe(f: FilaLotes, criteriosFicha?: string | null): Valoracion | null {
  const placsp = DatosCriterios.parse(leerJson(f.datos)).criterios;
  const ficha = CriteriosFicha.parse(leerJson(criteriosFicha));
  // La ficha vale para todo el contrato: si la PLACSP distingue por lotes, manda la PLACSP.
  if (ficha.length && !placsp.some((c) => c.lote != null)) {
    // La PLACSP puede rectificar después de la ficha y publicar una memoria: hasta que se regenere, sin etiqueta.
    const etiqueta = placsp.some((c) => c.tipo === TIPO_JUICIO_PLACSP) ? null : etiquetaFicha(ficha);
    return conMarcas(etiqueta ? [marca(etiqueta, null)] : [], 'ficha');
  }
  return valoracionPlacsp(f, placsp);
}

/** Filtro de la lista: «Sin memoria técnica» también incluye los de solo precio. Sin filtro, pasa todo. */
export function cumpleValoracion(v: Valoracion | null, filtro: readonly TipoValoracion[]): boolean {
  if (!filtro.length) return true;
  if (!v) return false;
  return filtro.some((tipo) => (tipo === 'sin_memoria' ? v.marcas.length > 0 : v.marcas.some((m) => m.tipo === tipo)));
}

function tiposPlacsp(f: FilaLotes): TipoValoracion[] {
  const valoracion = valoracionDe(f);
  return TIPOS_VALORACION.filter((tipo) => cumpleValoracion(valoracion, [tipo]));
}

type FichaLeida = { criterios: string | null; regla: string | null; creada_en: string };
// De la más nueva a la más antigua: la primera es la vigente (la de id mayor).
const SQL_FICHAS = `SELECT json_extract(datos, '$.criterios') AS criterios, json_extract(datos, '$.presentacion_lotes.regla') AS regla, creada_en
  FROM fichas WHERE licitacion_id = ? AND estado = 'aprobada' ORDER BY id DESC`;

/** Cuándo llegó la primera ficha que da la etiqueta con lo que publica esa versión de la PLACSP; null si ninguna. */
function primeraFicha(f: FilaLotes, fichas: FichaLeida[], tipo: TipoValoracion): string | null {
  const laDa = ({ criterios, regla }: FichaLeida): boolean => {
    const v = valoracionDe({ ...f, regla_ficha: regla }, criterios);
    return v?.origen === 'ficha' && cumpleValoracion(v, [tipo]);
  };
  return fichas.find(laDa)?.creada_en ?? null;
}

/**
 * Apunta en la oportunidad desde cuándo cumple cada filtro de «Qué puntúa», para que sus búsquedas guardadas la cuenten
 * como nueva desde entonces. Se llama antes de guardar lo que cambia: otra versión de la PLACSP u otros lotes de interés.
 * - Si la PLACSP deja de dar una etiqueta que se sabía al entrar en la lista, la entrada: que vuelva no la hace nueva.
 * - Si ya la daba una ficha, la fecha de esa ficha, porque la versión que llega puede taparla con una memoria.
 * - Si nadie la daba y con el cambio la da la PLACSP, o deja de tapar a una ficha, ahora.
 * Una candidata aún no ha entrado, y lo que pase antes no cuenta. Casi nada del histórico tiene oportunidad: sin ella,
 * solo cuesta una búsqueda por clave.
 */
export function anotarValoracion(db: Db, id: string, cambio: Partial<FilaLotes>): void {
  const oportunidad = db
    .prepare(
      `SELECT lotes_interes, lotes_prefiltro, COALESCE(reaparecida_en, creada_en) AS entrada
      FROM oportunidades WHERE licitacion_id = ? AND estado <> 'candidata'`,
    )
    .get(id) as (Pick<FilaLotes, 'lotes_interes' | 'lotes_prefiltro'> & { entrada: string }) | undefined;
  if (!oportunidad) return;
  const { entrada, ...enJuego } = oportunidad;
  const licitacion = db
    .prepare(
      'SELECT datos, presentacion_lotes, max_lotes_oferta, max_lotes_adjudicacion FROM licitaciones WHERE id = ?',
    )
    .get(id) as FilaLotes;
  const fichas = (db.prepare(SQL_FICHAS).all(id) as FichaLeida[]).reverse();
  // La regla de presentación que confirmó la ficha vigente decide qué lotes cuentan cuando la PLACSP no la publica.
  const actual = { ...licitacion, ...enJuego, regla_ficha: fichas.at(-1)?.regla ?? null };
  const nueva = { ...actual, ...cambio };
  const antes = tiposPlacsp(actual);
  const despues = tiposPlacsp(nueva);
  const ahora = new Date().toISOString();
  const [soloPrecio, sinMemoria] = (['solo_precio', 'sin_memoria'] as const).map((tipo) => {
    if (antes.includes(tipo)) return despues.includes(tipo) ? null : entrada;
    const laDa = despues.includes(tipo) || primeraFicha(nueva, fichas, tipo) !== null;
    return primeraFicha(actual, fichas, tipo) ?? (laDa ? ahora : null);
  });
  if (!soloPrecio && !sinMemoria) return;
  db.prepare(
    `UPDATE oportunidades SET solo_precio_en = COALESCE(solo_precio_en, ?), sin_memoria_en = COALESCE(sin_memoria_en, ?)
    WHERE licitacion_id = ?`,
  ).run(soloPrecio, sinMemoria, id);
}

// Las columnas que escribe anotarValoracion (store.ts dice qué guarda cada una).
type FechasPlacsp = Record<`${TipoValoracion}_en`, string | null>;
type FilaValorable = FilaLotes & FechasPlacsp & { id: string; creada_en: string | null };
/** valoracion: la vigente. desde: cuándo se supo que cumple el filtro; null si la vigente no lo cumple. */
type ValoracionLeida = { valoracion: Valoracion | null; desde: string | null };

/**
 * El primer momento, desde la entrada en la lista, en que la valoración que valía entonces cumplía el tipo. Manda la
 * última ficha que ya había, con lo que publica hoy la PLACSP. Antes de la fecha de su columna no la cumplía nadie
 * (null: lo que publica la PLACSP vale desde siempre). fichas: de la más antigua a la más nueva.
 */
function cumpleDesde(f: FilaValorable, entrada: string, fichas: FichaLeida[], tipo: TipoValoracion): string {
  const publicada = f[`${tipo}_en`];
  const cumplia = (momento: string): boolean => {
    if (publicada !== null && momento < publicada) return false;
    const ficha = fichas.filter((x) => x.creada_en <= momento).at(-1);
    return cumpleValoracion(valoracionDe({ ...f, regla_ficha: ficha?.regla ?? null }, ficha?.criterios), [tipo]);
  };
  const primero = [publicada ?? entrada, ...fichas.map((x) => x.creada_en)].sort().find(cumplia);
  return primero && primero > entrada ? primero : entrada;
}

/**
 * Lee la valoración de cada fila con sus fichas aprobadas. La vigente es la última (la de id mayor). `desde` es la
 * entrada en la lista (creada_en de la fila) o, si la etiqueta se supo después, cuándo se supo. Así la licitación es
 * nueva para quien filtra cuando llega la etiqueta, y no otra vez cuando la ficha se regenera o la PLACSP la confirma.
 */
export function lectorValoracion(
  db: Db,
  filtro: readonly TipoValoracion[] = [],
): (f: FilaValorable) => ValoracionLeida {
  const fichas = db.prepare(SQL_FICHAS);
  return (f) => {
    const vigente = fichas.get(f.id) as FichaLeida | undefined;
    const valoracion = valoracionDe({ ...f, regla_ficha: vigente?.regla ?? null }, vigente?.criterios);
    const entrada = f.creada_en;
    if (entrada === null || !cumpleValoracion(valoracion, filtro)) return { valoracion, desde: null };
    const tipos = filtro.filter((tipo) => cumpleValoracion(valoracion, [tipo]));
    // Si al entrar ya valía lo mismo que hoy, no hace falta la historia de fichas: cada una pesa decenas de KB.
    const yaEntonces = (x: string | null | undefined) => !x || x <= entrada;
    if (!tipos.length || (yaEntonces(vigente?.creada_en) && tipos.some((tipo) => yaEntonces(f[`${tipo}_en`]))))
      return { valoracion, desde: entrada };
    const historia = vigente ? (fichas.all(f.id) as FichaLeida[]).reverse() : [];
    return { valoracion, desde: tipos.map((tipo) => cumpleDesde(f, entrada, historia, tipo)).sort()[0] ?? entrada };
  };
}
