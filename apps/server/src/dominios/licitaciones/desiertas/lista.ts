// Desiertas: los contratos (por lote) que no se adjudicaron en los últimos 12 meses, con los filtros de Oportunidades.
import { z } from 'zod';
import { leerPerfilEmpresa, type PerfilEmpresaData } from '../../../nucleo/empresa.js';
import { logger } from '../../../nucleo/log.js';
import { afinidadDe, contextoAfinidad, type Afinidad, type ContextoAfinidad } from '../afinidad.js';
import { normalizarOrgano } from '../antecedentes/texto.js';
import { contextoEncaje } from '../encaje.js';
import type { Evaluacion } from '../evaluador.js';
import { evaluarFila, semaforo, type FilaEvaluable, type Semaforo } from '../gonogo.js';
import { COLUMNAS_LOTES } from '../lotes.js';
import { RESULTADOS_ADJUDICADOS } from '../placsp/codigos.js';
import { normalizar, pasaResuelto, type FiltrosData } from '../prefiltro.js';
import { filtrosDe, FiltroRevision, lista, ordenadas } from '../revision.js';
import { sqlConocida, type Db } from '../store.js';
import { tituloCorto } from '../tituloCorto.js';
import { encajeDesierta, type EncajeDesierta } from './encaje.js';
import { contactosApuntados, ESTADOS_CONTACTO, type SeguimientoContacto, type YaContactado } from './contacto.js';
import { condicionDesierta } from './tabla.js';

const log = logger('licitaciones');

// El orden que pide una persona al pulsar una cabecera, con su sentido.
const ORDENES = ['tematica.desc', 'tematica.asc', 'fecha.desc', 'fecha.asc'] as const;

// Los mismos filtros que Oportunidades salvo los que no tienen sentido en algo ya resuelto (pestaña, opinión, pliegos,
// valoración, creada_desde).
export const FiltroDesiertas = FiltroRevision.pick({
  texto: true,
  comunidad: true,
  importe_min: true,
  importe_max: true,
  cpv: true,
  palabras: true,
  excluir: true,
  tipos: true,
  idiomas: true,
  pagina: true,
}).extend({
  // Hasta 1.000: la pestaña recarga de una vez todas las filas que se ven, porque cada petición calcula la lista entera.
  limite: z.coerce.number().int().min(1).max(1000).default(50),
  // Sin él, las más afines primero; si no hay con qué comparar, las más recientes.
  orden: z.enum(ORDENES).optional(),
  // Lo que no tiene dato de afinidad no llega a ningún mínimo.
  afinidad_min: z.coerce.number().int().min(1).max(100).optional(),
  // Cómo va el contacto con el órgano: lo que nadie ha tocado está «sin_contactar».
  contacto: lista(z.enum(ESTADOS_CONTACTO)),
});

export type ItemDesierta = {
  id: string; // «licitacion_id|lote»
  licitacion_id: string;
  lote: string;
  titulo: string;
  titulo_corto: string;
  nombre_lote: string | null;
  organo: string;
  fecha: string;
  importe: number | null;
  ofertas: number | null;
  que_paso: string;
  // Si alguien pidió «Avisarme si vuelve a salir» y, si ya salió, la nueva licitación.
  avisar: boolean;
  encontrada_id: string | null;
};

// Cómo preguntar al órgano si la volverá a publicar. Solo lo lleva la página que se enseña: el contacto está dentro de
// `datos`, que es caro de leer, y no sale por ningún otro sitio (ni en el resumen por correo ni hacia Hermes).
export type ContactoOrgano = { telefono: string | null; email: string | null };
// La afinidad (cuánto se parece a lo que hemos presentado) y el encaje tampoco van en el resumen, que sigue por fecha.
export type ItemDesiertaDeLaLista = ItemDesierta & {
  afinidad: Afinidad;
  // El que tendríamos con los datos de hoy; null si no se pudo calcular.
  encaje: EncajeDesierta | null;
  contacto: ContactoOrgano | null;
  // Lo que ha apuntado quien le escribe, y si ya se le escribió por otra. No sale de esta lista.
  seguimiento: SeguimientoContacto;
  ya_contactado: YaContactado | null;
  // La ficha en la plataforma que publica, para consultar el contacto allí cuando no lo trae el feed.
  url: string | null;
};

const DIA_MS = 86_400_000;
const ADJUDICADOS = [...RESULTADOS_ADJUDICADOS].map((c) => `'${c}'`).join(',');

/**
 * Los resultados desiertos de la ventana (`@minimo`, `@maximo`: fechas), el más reciente primero. La condición va
 * escrita igual que en el índice parcial `adjudicaciones_desiertas`: con parámetros SQLite no lo usaría. De
 * licitaciones solo se leen las columnas anteriores a `datos` (leer las de detrás obliga a recorrer su JSON).
 * Con `conocida`, además `@desde` (ISO): lo que la plataforma conoce desde entonces. Con `una`, además `@id` y `@lote`:
 * solo los de ese lote.
 */
export function sqlDesiertas(conocida: boolean, una = false): string {
  return `SELECT a.licitacion_id, a.lote, a.fecha_ref, a.ofertas, a.presupuesto_sin_iva AS importe, a.organo_nif, a.cpvs, a.nuts,
    l.rowid AS fila, l.titulo, l.expediente, l.organo_nombre, l.tipo_contrato, l.url,
    (SELECT t.titulo FROM lotes t WHERE t.licitacion_id = a.licitacion_id AND t.numero = a.lote) AS nombre_lote
  FROM adjudicaciones a JOIN licitaciones l ON l.id = a.licitacion_id
  WHERE ${condicionDesierta('a.')} AND a.fecha_ref >= @minimo AND a.fecha_ref <= @maximo
    AND NOT EXISTS (SELECT 1 FROM adjudicaciones b WHERE b.licitacion_id = a.licitacion_id AND b.lote = a.lote
      AND b.resultado IN (${ADJUDICADOS}))
    ${conocida ? `AND ${sqlConocida('a.vista_en', 'a.fecha_ref')}` : ''}
    ${una ? 'AND a.licitacion_id = @id AND a.lote = @lote' : ''}
  ORDER BY a.fecha_ref DESC`;
}

type Fila = {
  licitacion_id: string;
  lote: string;
  fecha_ref: string;
  ofertas: number | null;
  importe: number | null;
  organo_nif: string | null;
  cpvs: string | null;
  nuts: string | null;
  fila: number;
  titulo: string;
  expediente: string;
  organo_nombre: string;
  tipo_contrato: string | null;
  url: string | null;
  nombre_lote: string | null;
};

/** Hasta mañana: una fecha más tardía es una errata y se quedaría la primera de la lista hasta que llegase. */
function ventana(ahoraMs: number): { minimo: string; maximo: string } {
  const hace12Meses = new Date(ahoraMs);
  hace12Meses.setUTCFullYear(hace12Meses.getUTCFullYear() - 1);
  return {
    minimo: hace12Meses.toISOString().slice(0, 10),
    maximo: new Date(ahoraMs + DIA_MS).toISOString().slice(0, 10),
  };
}

function quePaso(ofertas: number | null): string {
  if (ofertas === null) return 'Sin dato de ofertas';
  if (ofertas === 0) return 'No se presentó nadie';
  return ofertas === 1 ? 'Se presentó 1 y no valió' : `Se presentaron ${ofertas} y ninguna valió`;
}

// Cada palabra del texto (sin tildes ni mayúsculas) en el título, el lote, el órgano o el expediente. Sin palabras, no
// filtra.
function contieneElTexto(texto: string | undefined): (x: Fila) => boolean {
  const palabras = (normalizar(texto ?? '').match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 12);
  if (!palabras.length) return () => true;
  return (x) => {
    const donde = normalizar([x.titulo, x.nombre_lote ?? '', x.organo_nombre, x.expediente].join(' '));
    return palabras.every((p) => donde.includes(p));
  };
}

function seguidas(db: Db): Map<string, string | null> {
  const filas = db.prepare('SELECT licitacion_id, lote, encontrada_id FROM desiertas_seguidas').all() as {
    licitacion_id: string;
    lote: string;
    encontrada_id: string | null;
  }[];
  return new Map(filas.map((f) => [`${f.licitacion_id}|${f.lote}`, f.encontrada_id]));
}

const menorQue = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// borrada_en va detrás de `datos` en la fila y leerla de una en una cuesta: las retiradas se cargan de una vez
// por el índice parcial `licitaciones_borradas`.
export const SQL_BORRADAS = 'SELECT id FROM licitaciones WHERE borrada_en IS NOT NULL';

/** La fecha con la que ese lote sale en la lista de desiertas (sin filtros), o null si no sale. */
export function fechaDesierta(db: Db, d: { licitacion_id: string; lote: string }, ahoraMs: number): string | null {
  const fila = db.prepare(sqlDesiertas(false, true)).get({ ...ventana(ahoraMs), id: d.licitacion_id, lote: d.lote }) as
    Fila | undefined;
  return fila && db.prepare('SELECT 1 FROM licitaciones WHERE id = ? AND borrada_en IS NULL').get(d.licitacion_id)
    ? fila.fecha_ref
    : null;
}

// Las del periodo, una por licitación y lote y sin las retiradas.
function filasDelPeriodo(db: Db, o: { ahoraMs: number; conocidaDesde?: string }): Fila[] {
  const { minimo, maximo } = ventana(o.ahoraMs);
  const filas = db
    .prepare(sqlDesiertas(o.conocidaDesde !== undefined))
    .all({ minimo, maximo, ...(o.conocidaDesde === undefined ? {} : { desde: o.conocidaDesde }) }) as Fila[];
  // Una por licitación y lote: la más reciente (vienen ordenadas).
  const ultimas = new Map<string, Fila>();
  for (const x of filas)
    if (!ultimas.has(`${x.licitacion_id}|${x.lote}`)) ultimas.set(`${x.licitacion_id}|${x.lote}`, x);
  const borradas = new Set(db.prepare(SQL_BORRADAS).pluck().all() as string[]);
  return [...ultimas.values()].filter((x) => !borradas.has(x.licitacion_id));
}

// Las que pasan los filtros, la más reciente primero (a igual fecha, por licitación y lote).
function queCumplen(filas: Fila[], f: FiltrosData, texto?: string): Fila[] {
  const sigueElTexto = contieneElTexto(texto);
  return filas
    .filter(
      (x) =>
        pasaResuelto(f, {
          titulo: x.titulo,
          nombre_lote: x.nombre_lote,
          tipo_contrato: x.tipo_contrato,
          nuts: x.nuts,
          cpvs: x.cpvs ?? '',
          importe: x.importe,
        }) && sigueElTexto(x),
    )
    .sort(
      (a, b) =>
        menorQue(b.fecha_ref, a.fecha_ref) || menorQue(a.licitacion_id, b.licitacion_id) || menorQue(a.lote, b.lote),
    );
}

function aItems(db: Db, filas: Fila[]): ItemDesierta[] {
  const seguimiento = seguidas(db);
  return filas.map((x) => {
    const id = `${x.licitacion_id}|${x.lote}`;
    return {
      id,
      licitacion_id: x.licitacion_id,
      lote: x.lote,
      titulo: x.titulo,
      titulo_corto: tituloCorto(x.titulo),
      nombre_lote: x.nombre_lote,
      organo: x.organo_nombre,
      fecha: x.fecha_ref,
      importe: x.importe,
      ofertas: x.ofertas,
      que_paso: quePaso(x.ofertas),
      avisar: seguimiento.has(id),
      encontrada_id: seguimiento.get(id) ?? null,
    };
  });
}

const comoTexto = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

// Lo que solo se lee de las filas de la página, porque está en `datos`: el contacto y los requisitos.
const SQL_GUARDADA = `SELECT ${COLUMNAS_LOTES}, l.tipo_contrato, l.valor_estimado,
  CASE WHEN json_valid(l.datos) THEN json_extract(l.datos, '$.organo.contacto') END AS contacto FROM licitaciones l WHERE l.id = ?`;
type Guardada = FilaEvaluable & { contacto: string | null };

// Un dato ilegible se queda en null y no estropea la página.
function contactoDe({ contacto }: Guardada): ContactoOrgano | null {
  if (!contacto) return null;
  try {
    const c = JSON.parse(contacto) as { telefono?: unknown; email?: unknown };
    const leido = { telefono: comoTexto(c.telefono), email: comoTexto(c.email) };
    return leido.telefono || leido.email ? leido : null;
  } catch {
    return null;
  }
}

// El órgano con su superior («área de cultura | ayuntamiento de…») va detrás de `datos`: se lee de una vez por el índice
// `licitaciones_organo_norm`, que lo tiene entero. Con el «+», SQLite no va fila a fila, que con miles tarda cinco veces más.
export const SQL_ORGANOS =
  'SELECT rowid, organo_norm FROM licitaciones WHERE +rowid IN (SELECT value FROM json_each(?)) AND organo_norm IS NOT NULL';
function organosDe(db: Db, filas: Fila[]): Map<number, string> {
  if (!filas.length) return new Map();
  const deLasFilas = JSON.stringify([...new Set(filas.map((x) => x.fila))]);
  return new Map(db.prepare(SQL_ORGANOS).raw().all(deLasFilas) as [number, string][]);
}

// Lo que ponen las fuentes autonómicas cuando no publican el órgano: no son todos el mismo, ni siquiera si dicen el ámbito.
const SIN_NOMBRE = normalizarOrgano('Órgano sin nombre');
const sinNombre = (organo: string) => organo.split(' | ')[0] === SIN_NOMBRE;

// Con qué se reconoce al órgano de cada fila: su NIF o, sin él, su nombre con el superior («Alcaldía» o «Área de Cultura»
// pueden ser de cualquier ayuntamiento); null si no se sabe.
function clavesDeOrgano(db: Db, filas: Fila[]): (x: Fila) => string | null {
  const organos = organosDe(
    db,
    filas.filter((x) => !x.organo_nif),
  );
  return (x) => {
    const nombre = organos.get(x.fila) ?? null;
    return x.organo_nif || (nombre === null || sinNombre(nombre) ? null : nombre);
  };
}

/** Cuántos contratos más se le han quedado desiertos al órgano de cada fila; null si no se sabe qué órgano es. */
function otrasDesiertasEn(delPeriodo: Fila[], claveDe: (x: Fila) => string | null): (x: Fila) => number | null {
  const porOrgano = new Map<string, Set<string>>();
  for (const x of delPeriodo) {
    const clave = claveDe(x);
    if (clave !== null) porOrgano.set(clave, (porOrgano.get(clave) ?? new Set()).add(x.licitacion_id));
  }
  return (x) => {
    const clave = claveDe(x);
    return clave === null ? null : porOrgano.get(clave)!.size - 1;
  };
}

// Sin requisitos publicados, el semáforo manda generar la ficha; en un contrato ya resuelto toca ir al pliego.
const SIN_REQUISITOS = 'No constan los requisitos en lo publicado: habría que mirarlos en el pliego.';
function semaforoDe(evals: Evaluacion[], lotes: string[], todos: boolean): Semaforo {
  const s = semaforo(evals, lotes, todos);
  return evals.some((e) => e.resultado !== 'no_aplica') ? s : { ...s, motivo: SIN_REQUISITOS };
}

// El encaje de una fila con lo que exige su lote. Un fallo la deja sin encaje y no tumba la lista.
function encajesDe(
  db: Db,
  perfil: PerfilEmpresaData | null,
  otrasDesiertas: ReturnType<typeof otrasDesiertasEn>,
  ahoraMs: number,
) {
  const ctx = contextoEncaje(db, perfil, ahoraMs);
  return (x: Fila, afinidad: Afinidad, guardada: Guardada): EncajeDesierta | null => {
    try {
      const lotes_interes = x.lote ? JSON.stringify([{ id: x.lote, motivo: 'Quedó desierto' }]) : null;
      const { evals, lotes, todos } = evaluarFila({ ...guardada, lotes_interes }, perfil, new Date(ahoraMs));
      // El resultado puede nombrar un lote que la licitación no trae: lo que exigen los demás no le toca.
      const soloEse = x.lote !== '' && !todos;
      const requisitos = soloEse ? evals.filter((e) => e.lote === null || e.lote === x.lote) : evals;
      return encajeDesierta(ctx, {
        afinidad,
        ofertas: x.ofertas,
        otrasDesiertas: otrasDesiertas(x),
        importe: x.importe,
        organo_nif: x.organo_nif,
        requisitos,
        semaforo: semaforoDe(requisitos, soloEse ? [x.lote] : lotes, todos),
      });
    } catch (err) {
      // Solo el tipo: el mensaje de JSON.parse cita lo que leía, y en `datos` está el correo del órgano.
      log.error('encaje de una desierta sin calcular', {
        id: x.licitacion_id,
        error: err instanceof Error ? err.name : 'desconocido',
      });
      return null;
    }
  };
}

/** Las que pasan los filtros, la más reciente primero. conocidaDesde (ISO): solo las que se conocen desde entonces. */
export function desiertasQuePasan(
  db: Db,
  f: FiltrosData,
  o: { ahoraMs: number; texto?: string; conocidaDesde?: string },
): ItemDesierta[] {
  return aItems(db, queCumplen(filasDelPeriodo(db, o), f, o.texto));
}

export type ListaDesiertas = { total: number; items: ItemDesiertaDeLaLista[]; orden: 'tematica' | 'fecha' };

// La pestaña se recarga con cada filtro, cada «Ver más» y cada aviso en vivo, y medir miles de filas para el servidor: lo ya
// medido vale mientras no cambien la fila, lo presentado, los CPV del perfil ni lo que pesa cada palabra (unas horas).
type Medidas = Pick<ContextoAfinidad, 'referencias' | 'pesos'> & { porFila: Map<string, Afinidad> };
const medidasDe = new WeakMap<Db, Medidas>();
const claveMedida = (x: Fila) =>
  [x.fila, x.lote, x.titulo, x.nombre_lote ?? '', x.cpvs ?? '', x.organo_nombre].join('\n');

/** Cuánto se parece cada fila a lo que hemos presentado. */
function afinidadesDe(db: Db, filas: Fila[], perfil: PerfilEmpresaData | null, ahoraMs: number): Map<Fila, Afinidad> {
  const ctx = contextoAfinidad(db, perfil, ahoraMs);
  const antes = medidasDe.get(db);
  const vale = antes?.pesos === ctx.pesos && antes.referencias === ctx.referencias;
  const porFila = vale ? antes.porFila : new Map<string, Afinidad>();
  if (!vale) medidasDe.set(db, { referencias: ctx.referencias, pesos: ctx.pesos, porFila });
  const conClave = filas.map((x) => ({ x, clave: claveMedida(x) }));
  const nuevas = conClave.filter((c) => !porFila.has(c.clave));
  const organos = organosDe(
    db,
    nuevas.map((c) => c.x),
  );
  for (const { x, clave } of nuevas)
    porFila.set(
      clave,
      afinidadDe(ctx, {
        titulo: x.titulo,
        lotes: [x.nombre_lote],
        cpvs: (x.cpvs ?? '').split(',').filter(Boolean),
        organo: organos.get(x.fila) ?? x.organo_nombre,
      }),
    );
  return new Map(conClave.map((c) => [c.x, porFila.get(c.clave)!]));
}

/** La pestaña: ordena y filtra por afinidad en todas las que pasan los filtros, no solo en la página. */
export function listaDesiertas(db: Db, f: z.infer<typeof FiltroDesiertas>, ahoraMs = Date.now()): ListaDesiertas {
  // `comunidad` es un prefijo de NUTS, como el de Ajustes › Filtros. Solo la página pasa a ItemDesierta.
  const delPeriodo = filasDelPeriodo(db, { ahoraMs });
  const contactos = contactosApuntados(db);
  const filas = queCumplen(delPeriodo, { ...filtrosDe(f), nuts_prefijos: f.comunidad ?? [] }, f.texto).filter(
    (x) => !f.contacto || f.contacto.includes(contactos.de(x).estado),
  );
  const perfil = leerPerfilEmpresa(db)?.perfil ?? null;
  const { afinidad_min: minima } = f;
  // Por fecha y sin una mínima basta con medir las de la página.
  const deTodas =
    f.orden?.startsWith('fecha') && minima === undefined ? null : afinidadesDe(db, filas, perfil, ahoraMs);
  const valor = (x: Fila) => deTodas?.get(x)?.valor ?? null;
  const pasan = minima === undefined ? filas : filas.filter((x) => (valor(x) ?? 0) >= minima);
  const orden = f.orden ?? (filas.some((x) => valor(x) !== null) ? 'tematica.desc' : 'fecha.desc');
  const [campo, sentido] = orden.split('.') as ['tematica' | 'fecha', 'asc' | 'desc'];
  // A igual afinidad se quedan como venían: la más reciente primero.
  const todas = ordenadas(pasan, (x) => (campo === 'fecha' ? x.fecha_ref : valor(x)), sentido);
  const desde = (f.pagina - 1) * f.limite;
  const pagina = todas.slice(desde, desde + f.limite);
  const leer = db.prepare(SQL_GUARDADA);
  const organoDe = clavesDeOrgano(db, delPeriodo);
  const encaje = encajesDe(db, perfil, otrasDesiertasEn(delPeriodo, organoDe), ahoraMs);
  const afinidades = deTodas ?? afinidadesDe(db, pagina, perfil, ahoraMs);
  const items = aItems(db, pagina).map((item, i) => {
    const x = pagina[i]!;
    const afinidad = afinidades.get(x)!;
    const guardada = leer.get(x.licitacion_id) as Guardada;
    return {
      ...item,
      afinidad,
      encaje: encaje(x, afinidad, guardada),
      contacto: contactoDe(guardada),
      seguimiento: contactos.de(x),
      ya_contactado: contactos.porOtra(x, organoDe(x)),
      url: x.url,
    };
  });
  return { total: todas.length, items, orden: campo };
}
