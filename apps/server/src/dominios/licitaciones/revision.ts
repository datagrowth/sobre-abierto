// Oportunidades: lo que puede encajar y aún no está en el Pipeline, para decidir Aplicar o Descartar.
import { afinidadDe, contextoAfinidad, type Afinidad } from './afinidad.js';
import { encajeOrdena } from './encajeCalibracion.js';
import { leerPerfilEmpresa } from '../../nucleo/empresa.js';
import { contextoEncaje, encajeDe, entradaDeGoNoGo, opinionQueManda, type Encaje } from './encaje.js';
import { goNoGo } from './ficha.js';
import { Bandera } from '../../nucleo/http.js';
import * as indice from '../../biblioteca/motor/documentos/almacen.js';
import { consultaFts, enPliegos, rowidsPorTexto, type EnPliego } from './buscador.js';
import { z } from 'zod';
import type { Db } from './store.js';
import { IDIOMAS_DETECTABLES } from '../../nucleo/idioma.js';
import { logger } from '../../nucleo/log.js';
import { errorMessage } from '../../nucleo/result.js';
import { horaLocalEspana } from '../../nucleo/fechas.js';
import { ESTADOS, PROCEDIMIENTOS, nombreDe } from './placsp/codigos.js';
import {
  abiertaOSinPlazo,
  evaluarConLotes,
  motivosFuera,
  pasaSinTema,
  type FiltrosData,
  type MotivoFuera,
} from './prefiltro.js';
import { leerLotesInteres, lotesDeFila, sqlReglaFicha } from './lotes.js';
import { SQL_CON_ERROR, tituloCorto } from './pipeline.js';
import { conPosibleDuplicada } from './duplicadas.js';
import { cumpleValoracion, lectorValoracion, TIPOS_VALORACION, type Valoracion } from './valoracion.js';

// Por fecha de cierre, la más cercana primero, si nadie pide otro orden. Lo que descartó Hermes (criba «descartar» o ficha «No go») va a
// «Descartadas», apagado y con su motivo, junto a lo que descartó una persona, y se puede aplicar igual. Los
// filtros son los del prefiltro (Ajustes › Fuentes y filtros) a la vista: la lista se afina sin tocar la
// ingesta.
const log = logger('licitaciones');

const PESTANAS_REVISION = ['por_revisar', 'sin_cribar', 'errores', 'descartadas'] as const;
export type PestanaRevision = (typeof PESTANAS_REVISION)[number];
const OPINIONES = ['interesa', 'revisar', 'descartar'] as const;
type Opinion = (typeof OPINIONES)[number];

export const lista = <T extends z.ZodType<string, string>>(item: T) =>
  z
    .string()
    .optional()
    .transform((s) =>
      s
        ? s
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean)
        : undefined,
    )
    .pipe(z.array(item).max(200).optional());
const importe = z.coerce.number().nonnegative().max(1e12).optional();

// El orden que pide una persona al pulsar una cabecera, con su sentido.
const ORDENES = ['cierre.asc', 'cierre.desc', 'encaje.desc', 'encaje.asc', 'tematica.desc', 'tematica.asc'] as const;
type Orden = (typeof ORDENES)[number];
type CampoDeOrden = 'cierre' | 'encaje' | 'tematica';

/** La consulta de la web (todo llega como texto; las listas, separadas por comas). */
export const FiltroRevision = z.object({
  pestana: z.enum(PESTANAS_REVISION).default('por_revisar'),
  texto: z.string().trim().max(200).optional(),
  // Con texto: buscarlo también en los pliegos descargados (índice de la Biblioteca).
  pliegos: Bandera,
  opinion: lista(z.enum(OPINIONES)),
  comunidad: lista(z.string().regex(/^ES[0-9A-Z]{2}$/)),
  importe_min: importe,
  importe_max: importe,
  cpv: lista(z.string().regex(/^\d{2,8}$/)),
  palabras: lista(z.string().min(2).max(80)),
  excluir: lista(z.string().min(2).max(80)),
  tipos: lista(z.string().regex(/^\d{1,3}$/)),
  idiomas: lista(z.enum(IDIOMAS_DETECTABLES)),
  // Qué se puntúa (valoracion.ts): solo el precio, o fórmulas sin memoria técnica.
  valoracion: lista(z.enum(TIPOS_VALORACION)),
  // Sin él, por fecha de cierre o por encaje según la calibración.
  orden: z.enum(ORDENES).optional(),
  pagina: z.coerce.number().int().min(1).default(1),
  limite: z.coerce.number().int().min(1).max(1000).default(50),
  // Solo las que llegaron a la lista desde entonces (ISO): las nuevas de una búsqueda guardada. Con `valoracion`
  // cuentan desde que se supo que la cumplen, que puede ser después.
  creada_desde: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T/)
    .max(40)
    .optional(),
});
export type FiltroRevisionData = z.infer<typeof FiltroRevision>;

export type ItemRevision = {
  id: string;
  expediente: string;
  titulo: string;
  titulo_corto: string;
  organo: string;
  procedimiento: string | null;
  estado_placsp: string;
  importe: number | null;
  fecha_limite: string | null;
  fecha_solicitud: string | null;
  estado: string;
  opinion: Opinion;
  motivo: string | null;
  apagada: boolean;
  con_ficha: boolean;
  lotes_interes: string[];
  error_proceso: string | null;
  creada_en: string | null;
  // Buscando en los pliegos, dónde aparece (solo si no aparece ya en el título).
  en_pliego: EnPliego | null;
  // El encaje 0-100 con su desglose; null sin datos para calcularlo.
  encaje: Encaje | null;
  // Cuánto se parece el tema a lo que hemos presentado, sin la opinión de Hermes (columna «Temática»).
  afinidad: Afinidad;
  // Qué se puntúa; null si no se sabe o si hay memoria técnica.
  valoracion: Valoracion | null;
  // El contrato que vencía y que alguien seguía (Mercado › Vencimientos): «renovación que seguías».
  renovacion_de: string | null;
  // La desierta que alguien seguía (Oportunidades › Desiertas) y a la que se parece: «quedó desierta antes».
  desierta_de: string | null;
  // La añadió una persona porque no la traía ninguna fuente, aunque después haya llegado.
  a_mano: boolean;
  // Puede ser la misma que otra guardada (duplicadas.ts).
  posible_duplicada: boolean;
};
export type ListaRevision = {
  total: number;
  items: ItemRevision[];
  cuentas: Record<PestanaRevision, number>;
  opiniones: Record<Opinion, number>;
  // Por fecha de cierre, salvo que lo pida una persona o la calibración diga que el encaje ordena como decidimos (encajeOrdena).
  orden: 'plazo' | 'encaje' | 'tematica';
};

// Lo que descartó Hermes (y una persona no tocó): la criba o la ficha «No go». Lo que se parece a una desierta que
// alguien sigue no cuenta como descartado: lo pidió una persona.
const DE_HERMES =
  "(o.cambiada_a_mano = 0 AND o.desierta_de IS NULL AND (o.veredicto_ia = 'descartar' OR o.descarte_automatico = 1))";
const FICHA = "EXISTS (SELECT 1 FROM fichas fi WHERE fi.licitacion_id = o.licitacion_id AND fi.estado = 'aprobada')";
const PESTANA_SQL = `CASE
  WHEN o.estado = 'candidata' THEN 'sin_cribar'
  WHEN ${SQL_CON_ERROR} THEN 'errores'
  WHEN o.estado = 'nueva' THEN 'por_revisar'
  WHEN o.estado = 'descartada' THEN 'descartadas' END`;
const ULTIMA_FICHA = (campo: string) => `(SELECT json_extract(fi.datos, '${campo}') FROM fichas fi
  WHERE fi.licitacion_id = o.licitacion_id AND fi.estado = 'aprobada' ORDER BY fi.id DESC LIMIT 1)`;

type Fila = {
  rowid: number;
  id: string;
  fuente: string;
  expediente: string;
  titulo: string;
  organo_nombre: string;
  organo_norm: string | null;
  organo_nif: string | null;
  valor_estimado: number | null;
  lotes_prefiltro: string | null;
  max_lotes_adjudicacion: number | null;
  procedimiento: string | null;
  estado: string;
  presupuesto_sin_iva: number | null;
  fecha_limite: string | null;
  fecha_solicitud: string | null;
  cpvs: string;
  tipo_contrato: string | null;
  nuts: string | null;
  borrada_en: string | null;
  datos: string;
  presentacion_lotes: string | null;
  max_lotes_oferta: number | null;
  regla_ficha: string | null;
  maximo_ficha: number | null;
  op_estado: string;
  veredicto_ia: string | null;
  motivo_ia: string | null;
  motivo_descarte: string | null;
  de_hermes: number;
  con_ficha: number;
  decision_ficha: string | null;
  motivo_ficha: string | null;
  titulo_ficha: string | null;
  lotes_interes: string | null;
  error_proceso: string | null;
  creada_en: string | null;
  solo_precio_en: string | null;
  sin_memoria_en: string | null;
  pestana: PestanaRevision;
  renovacion_de: string | null;
  desierta_de: string | null;
};

// Los filtros de la web como los del prefiltro; `comunidad` no entra (cada lista la aplica a su manera).
export function filtrosDe(
  f: Pick<FiltroRevisionData, 'cpv' | 'palabras' | 'excluir' | 'importe_min' | 'importe_max' | 'tipos' | 'idiomas'>,
): FiltrosData {
  return {
    cpv_prefijos: f.cpv ?? [],
    palabras: f.palabras ?? [],
    excluir_palabras: f.excluir ?? [],
    importe_min: f.importe_min ?? null,
    importe_max: f.importe_max ?? null,
    tipos_contrato: f.tipos ?? [],
    nuts_prefijos: [],
    excluir_idiomas: f.idiomas ?? [],
  };
}

/**
 * Pasa los filtros con las reglas del prefiltro (abierta, tipo, palabras que descartan, idioma,
 * importe por lote y CPV o palabra). Sin CPV ni palabras, vale cualquier tema.
 */
function pasaFiltros(f: FiltrosData, l: Parameters<typeof evaluarConLotes>[1], ahoraMs: number): boolean {
  if (!f.cpv_prefijos.length && !f.palabras.length) return pasaSinTema(f, l, ahoraMs);
  return evaluarConLotes(f, l, ahoraMs) !== null;
}

// Lo que alguien pidió: que le avisaran (una renovación o una desierta que vuelve a salir) o que estuviera (la añadió a
// mano). Mientras se pueda ir.
const pedidaYAbierta = (r: Fila, ahora: string): boolean =>
  (r.renovacion_de !== null || r.desierta_de !== null || r.fuente === 'manual') && abiertaOSinPlazo(r, ahora);

// Lo que se compara con el plazo cuando no lo hay: detrás de cualquier fecha.
const SIN_PLAZO = '9999';

const opinionDe = (r: Fila): Opinion =>
  opinionQueManda({ de_hermes: Boolean(r.de_hermes), decision_ficha: r.decision_ficha, veredicto_ia: r.veredicto_ia });

type Calculado = Pick<ItemRevision, 'en_pliego' | 'encaje' | 'afinidad' | 'valoracion' | 'posible_duplicada'>;

function aItem(r: Fila, calculado: Calculado): ItemRevision {
  const opinion = opinionDe(r);
  return {
    id: r.id,
    expediente: r.expediente,
    titulo: r.titulo,
    titulo_corto: r.titulo_ficha?.trim() || tituloCorto(r.titulo),
    organo: r.organo_nombre,
    procedimiento: nombreDe(PROCEDIMIENTOS, r.procedimiento),
    estado_placsp: nombreDe(ESTADOS, r.estado) ?? r.estado,
    importe: r.presupuesto_sin_iva,
    fecha_limite: r.fecha_limite,
    fecha_solicitud: r.fecha_solicitud,
    estado: r.op_estado,
    opinion,
    motivo:
      (r.de_hermes || r.op_estado === 'descartada'
        ? (r.motivo_descarte ?? r.motivo_ia)
        : (r.motivo_ficha ?? r.motivo_ia)) ?? null,
    apagada: Boolean(r.de_hermes),
    con_ficha: Boolean(r.con_ficha),
    lotes_interes: leerLotesInteres(r.lotes_interes).map((x) => x.id),
    error_proceso: r.error_proceso,
    creada_en: r.creada_en,
    ...calculado,
    renovacion_de: r.renovacion_de,
    desierta_de: r.desierta_de,
    a_mano: r.fuente === 'manual',
  };
}

// Por el próximo plazo: la solicitud de participación mientras siga abierta; si no, la oferta.
function proximoPlazo(r: Fila, ahora: string): string | null {
  return r.fecha_solicitud && r.fecha_solicitud >= ahora ? r.fecha_solicitud : r.fecha_limite;
}

function filasCandidatas(
  db: Db,
  f: Pick<FiltroRevisionData, 'comunidad' | 'valoracion' | 'creada_desde'>,
  ids: string[] = [],
): Fila[] {
  const comunidades = f.comunidad ?? [];
  // Con `valoracion`, una que ya estaba en la lista puede ser nueva por la etiqueta que trajo su ficha o una versión de
  // la PLACSP: aquí se dejan pasar todas las que tienen algo de eso desde entonces, y valoracionesDe mira la fecha.
  const llegada = [
    'COALESCE(o.reaparecida_en, o.creada_en) >= ?',
    ...(f.valoracion?.length
      ? [
          'o.solo_precio_en >= ?',
          'o.sin_memoria_en >= ?',
          "EXISTS (SELECT 1 FROM fichas fi WHERE fi.licitacion_id = o.licitacion_id AND fi.estado = 'aprobada' AND fi.creada_en >= ?)",
        ]
      : []),
  ];
  const { creada_desde: creadaDesde } = f;
  const donde = [
    `(${PESTANA_SQL}) IS NOT NULL`,
    comunidades.length ? `(${comunidades.map(() => 'l.nuts LIKE ?').join(' OR ')})` : null,
    creadaDesde ? `(${llegada.join(' OR ')})` : null,
    ids.length ? `l.id IN (${ids.map(() => '?').join(',')})` : null,
  ].filter(Boolean);
  const args = [...comunidades.map((c) => `${c}%`), ...(creadaDesde ? llegada.map(() => creadaDesde) : []), ...ids];
  return db
    .prepare(
      `SELECT l.rowid, l.id, l.fuente, l.organo_nif, l.valor_estimado, l.max_lotes_adjudicacion, o.lotes_prefiltro, l.expediente, l.titulo, l.organo_nombre, l.organo_norm, l.procedimiento, l.estado, l.presupuesto_sin_iva, l.fecha_limite,
      l.fecha_solicitud, l.cpvs, l.tipo_contrato, l.nuts, l.borrada_en, l.datos, l.presentacion_lotes, l.max_lotes_oferta,
      o.estado AS op_estado, o.veredicto_ia, o.motivo_ia, o.motivo_descarte, o.lotes_interes, o.error_proceso, o.renovacion_de, o.desierta_de,
      o.solo_precio_en, o.sin_memoria_en,
      COALESCE(o.reaparecida_en, o.creada_en) AS creada_en, ${DE_HERMES} AS de_hermes, ${FICHA} AS con_ficha,
      ${ULTIMA_FICHA('$.recomendacion.decision')} AS decision_ficha, ${ULTIMA_FICHA('$.recomendacion.motivo')} AS motivo_ficha,
      ${ULTIMA_FICHA('$.titulo_corto')} AS titulo_ficha, ${sqlReglaFicha('l')}, ${PESTANA_SQL} AS pestana
    FROM oportunidades o JOIN licitaciones l ON l.id = o.licitacion_id WHERE ${donde.join(' AND ')}`,
    )
    .all(...args) as Fila[];
}

// Qué se puntúa en cada fila, leído una vez: con filtro, en todas las que pasan los demás; sin él, solo en la página.
// `pasa`: las que cumplen el filtro y, con creada_desde, solo si se supo desde entonces.
function valoracionesDe(
  db: Db,
  f: FiltroRevisionData,
): { de: (r: Fila) => Valoracion | null; pasa: (r: Fila) => boolean } {
  const filtro = f.valoracion ?? [];
  // Sin creada_desde no importa desde cuándo se sabe, y averiguarlo obliga a leer todas las fichas de cada fila.
  const lector = lectorValoracion(db, f.creada_desde ? filtro : []);
  const leidas = new Map<string, ReturnType<typeof lector>>();
  const leer = (r: Fila) => {
    const leida = leidas.get(r.id) ?? lector(r);
    leidas.set(r.id, leida);
    return leida;
  };
  return {
    de: (r) => leer(r).valoracion,
    pasa: (r) => {
      if (!filtro.length) return true;
      const { valoracion, desde } = leer(r);
      if (!cumpleValoracion(valoracion, filtro)) return false;
      return !f.creada_desde || (desde !== null && desde >= f.creada_desde);
    },
  };
}

// De menor a mayor o al revés, con lo que no tiene dato siempre al final. Los empates se quedan como venían.
export function ordenadas<T>(filas: T[], dato: (x: T) => string | number | null, sentido: 'asc' | 'desc'): T[] {
  const signo = sentido === 'asc' ? 1 : -1;
  return filas
    .map((x) => ({ x, d: dato(x) }))
    .sort((a, b) => {
      if (a.d === null || b.d === null) return Number(a.d === null) - Number(b.d === null);
      return a.d === b.d ? 0 : a.d < b.d ? -signo : signo;
    })
    .map(({ x }) => x);
}

/** La lista de una pestaña, afinada con los filtros, en su orden, con las cuentas de cada pestaña y opinión. */
/**
 * porEncaje: el orden cuando nadie pide otro (f.orden): por encaje o por fecha de cierre. Por defecto, lo que diga la calibración.
 * pedidasSiempre: lo que alguien pidió que le avisaran sale aunque no pase los filtros (la lista). Con false (las
 * búsquedas guardadas) tiene que pasarlos, aunque no tenga plazo publicado.
 */
export function listaRevision(
  db: Db,
  f: FiltroRevisionData,
  ahoraMs = Date.now(),
  idx: indice.BaseDatos | null = null,
  porEncaje?: boolean,
  pedidasSiempre = true,
): ListaRevision {
  const ahora = horaLocalEspana(ahoraMs);
  const filtros = filtrosDe(f);
  const candidatas = filasCandidatas(db, f);
  const texto = coincidencias(db, f, candidatas, idx);
  const valoraciones = valoracionesDe(db, f);
  const cumple = (r: Fila): boolean => {
    if (!pedidaYAbierta(r, ahora)) return pasaFiltros(filtros, r, ahoraMs);
    return pedidasSiempre || pasaFiltros(filtros, { ...r, fecha_limite: r.fecha_limite ?? SIN_PLAZO }, ahoraMs);
  };
  const pasan = candidatas.filter(
    (r) =>
      (!texto || texto.titulo.has(r.rowid) || texto.pliego.has(r.id)) &&
      cumple(r) &&
      // La última: lee las fichas y los criterios de cada fila.
      valoraciones.pasa(r),
  );
  const cuentas = Object.fromEntries(
    PESTANAS_REVISION.map((p) => [p, pasan.filter((r) => r.pestana === p).length]),
  ) as Record<PestanaRevision, number>;
  const deLaPestana = pasan.filter((r) => r.pestana === f.pestana);
  const opiniones = Object.fromEntries(
    OPINIONES.map((o) => [o, deLaPestana.filter((r) => opinionDe(r) === o).length]),
  ) as Record<Opinion, number>;
  const elegidas = f.opinion ?? OPINIONES;
  const orden: Orden = f.orden ?? ((porEncaje ?? encajeOrdena(db, ahoraMs)) ? 'encaje.desc' : 'cierre.asc');
  const [campo, sentido] = orden.split('.') as [CampoDeOrden, 'asc' | 'desc'];
  const porPlazo = ordenadas(
    deLaPestana.filter((r) => elegidas.includes(opinionDe(r))),
    (r) => proximoPlazo(r, ahora),
    campo === 'cierre' ? sentido : 'asc',
  );
  const desde = (f.pagina - 1) * f.limite;
  const enPliego = (r: Fila) => (texto && !texto.titulo.has(r.rowid) ? (texto.pliego.get(r.id) ?? null) : null);
  // Se calculan al pedirlos: por encaje o por temática, en todas las de la pestaña; el resto, solo en la página.
  const encaje = encajesDe(db, porPlazo, ahoraMs);
  const afinidad = afinidadesDe(db, porPlazo, ahoraMs);
  const valor = (r: Fila) => (campo === 'encaje' ? (encaje(r)?.valor ?? null) : afinidad(r).valor);
  const vistas = campo === 'cierre' ? porPlazo : ordenadas(porPlazo, valor, sentido);
  const pagina = vistas.slice(desde, desde + f.limite);
  const duplicadas = conPosibleDuplicada(db);
  return {
    total: vistas.length,
    items: pagina.map((r) =>
      aItem(r, {
        en_pliego: enPliego(r),
        encaje: encaje(r),
        afinidad: afinidad(r),
        valoracion: valoraciones.de(r),
        posible_duplicada: duplicadas.has(r.id),
      }),
    ),
    cuentas,
    opiniones,
    orden: campo === 'cierre' ? 'plazo' : campo,
  };
}

/** Lo que esconde una oportunidad en la lista: una regla del prefiltro o un filtro que solo tiene la pantalla. */
export type MotivoOculta = MotivoFuera | { codigo: 'opinion' | 'valoracion'; valor: string | null };

/**
 * De las oportunidades de `ids` que tienen pestaña (las demás están en el Pipeline), cuál es y qué filtros de la pantalla
 * la esconden. Sin motivos, listaRevision la enseña en esa pestaña.
 */
export function motivosOcultas(
  db: Db,
  f: FiltroRevisionData,
  ids: string[],
  ahoraMs: number,
): Map<string, { pestana: PestanaRevision; motivos: MotivoOculta[] }> {
  if (!ids.length) return new Map();
  const filtros = filtrosDe(f);
  const valoraciones = valoracionesDe(db, f);
  const motivosDe = (r: Fila): MotivoOculta[] => {
    const opinion = opinionDe(r);
    return [
      ...(pedidaYAbierta(r, horaLocalEspana(ahoraMs)) ? [] : motivosFuera(filtros, r, ahoraMs, false)),
      ...(f.comunidad?.length && !f.comunidad.some((c) => r.nuts?.startsWith(c))
        ? [{ codigo: 'comunidad' as const, valor: r.nuts }]
        : []),
      // La opinión solo se elige en «Por revisar», aunque se busque desde otra: no esconde lo de las demás pestañas.
      ...(f.opinion && r.pestana === 'por_revisar' && !f.opinion.includes(opinion)
        ? [{ codigo: 'opinion' as const, valor: opinion }]
        : []),
      ...(valoraciones.pasa(r) ? [] : [{ codigo: 'valoracion' as const, valor: null }]),
    ];
  };
  return new Map(filasCandidatas(db, {}, ids).map((r) => [r.id, { pestana: r.pestana, motivos: motivosDe(r) }]));
}

// El encaje de las filas que se pidan (con el go/no-go de cada una, como la lista de antes): el
// contexto (perfil, presentadas, comparables) se calcula una vez. Un fallo deja la fila sin encaje.
function encajesDe(db: Db, filas: Fila[], ahoraMs: number): (r: Fila) => Encaje | null {
  if (!filas.length) return () => null;
  const perfil = leerPerfilEmpresa(db)?.perfil ?? null;
  const ctx = contextoEncaje(db, perfil, ahoraMs);
  const hechos = new Map<string, Encaje | null>();
  const calcular = (r: Fila): Encaje | null => {
    try {
      return encajeDe(ctx, entradaDeGoNoGo(r, goNoGo(db, r, perfil, new Date(ahoraMs)), opinionDe(r)));
    } catch (err) {
      // Una fila sin encaje no tumba la lista; queda en el log para ver por qué.
      log.error('encaje sin calcular', { id: r.id, error: errorMessage(err) });
      return null;
    }
  };
  return (r) => {
    if (!hechos.has(r.id)) hechos.set(r.id, calcular(r));
    return hechos.get(r.id)!;
  };
}

// La afinidad temática de las filas que se pidan, con los lotes y los CPV a los que se va, como el encaje. Sin lotes
// elegidos cuentan todos: basta con que uno sea de lo nuestro.
function afinidadesDe(db: Db, filas: Fila[], ahoraMs: number): (r: Fila) => Afinidad {
  const ctx = filas.length ? contextoAfinidad(db, leerPerfilEmpresa(db)?.perfil ?? null, ahoraMs) : null;
  const hechas = new Map<string, Afinidad>();
  const calcular = (r: Fila): Afinidad => {
    const { lotes, ambito } = lotesDeFila(r);
    return afinidadDe(ctx!, {
      titulo: r.titulo,
      lotes: (ambito.por_lotes ? ambito.lotes : lotes).map((x) => x.nombre),
      cpvs: ambito.cpvs,
      organo: r.organo_norm ?? r.organo_nombre,
    });
  };
  return (r) => {
    const a = hechas.get(r.id) ?? calcular(r);
    hechas.set(r.id, a);
    return a;
  };
}

// Lo que casa con el texto (búsqueda de texto de buscador.ts): en el título, el órgano, el
// expediente o los lotes y, si se pide, en los pliegos. null sin texto que buscar.
function coincidencias(
  db: Db,
  f: FiltroRevisionData,
  filas: Fila[],
  idx: indice.BaseDatos | null,
): { titulo: Set<number>; pliego: Map<string, EnPliego> } | null {
  if (!f.texto || !consultaFts(f.texto)) return null;
  const titulo = new Set(rowidsPorTexto(db, f.texto, 100_000));
  const pliego = f.pliegos
    ? enPliegos(
        db,
        idx,
        f.texto,
        filas.map((r) => r.id),
      )
    : new Map<string, EnPliego>();
  return { titulo, pliego };
}
