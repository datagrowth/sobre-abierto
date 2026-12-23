// Añadir a mano una licitación que no trae ninguna fuente, buscando antes si ya está guardada.
import crypto from 'node:crypto';
import { z } from 'zod';
import { logger } from '../../nucleo/log.js';
import { fail, ok, type Result } from '../../nucleo/result.js';
import { organoParecido } from './antecedentes/organo.js';
import { normalizarOrgano } from './antecedentes/texto.js';
import { claveOrigen, expedienteComparable } from './claves.js';
import { SOLO_A_MANO } from './fuentes.js';
import { ES_ID_LICITACION } from './idLicitacion.js';
import { marcarDistintas, posiblesDuplicadas } from './duplicadas.js';
import { guardarDeFuente } from './observaciones.js';
import { seguirLicitacion } from './oportunidades.js';
import type { LicitacionData } from './placsp/mapper.js';
import { esUrlDePliego } from './placsp/fuentes.js';
import type { Db } from './store.js';

// Es una fuente más, la que menos manda (fuentes.ts): cuando otra traiga la licitación, reconocida por el enlace a su
// ficha, quedará una sola con los datos oficiales y con lo que ya se hubiera hecho en ella. El enlace solo sirve para eso y
// para abrirlo en el navegador: el servidor no lo visita (SOLO_A_MANO).
const log = logger('licitaciones.alta');

const MAX_COINCIDENCIAS = 20;
const MAX_VISTAS = 500;

const Texto = (max: number) =>
  z
    .string()
    .transform((t) => t.replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(1, 'No puede estar vacío.').max(max));

// Uno que no identifique la licitación no serviría para reconocerla cuando llegue por una fuente.
const Enlace = z
  .string()
  .trim()
  .max(2000)
  .refine(
    (url) => esUrlDePliego(url) && claveOrigen(url) !== null,
    'El enlace tiene que ser el de su ficha en la PLACSP (el que lleva «idEvl») o en las plataformas de Madrid, Cataluña o Euskadi. Si no lo tienes, usa el número de expediente y deja el enlace vacío.',
  )
  .transform((raw) => new URL(raw).href);

const existe = (local: string): boolean => {
  const ms = Date.parse(`${local}Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(local);
};
// En hora peninsular y sin zona, como los plazos de la PLACSP.
const Plazo = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/, 'El plazo es una fecha con hora.')
  .transform((t) => (t.length === 16 ? `${t}:00` : t))
  .refine(existe, 'Esa fecha no existe.');

/** Si un formulario deja un campo sin rellenar, llega vacío. */
const opcional = <T extends z.ZodType>(campo: T) => z.preprocess((v) => (v === '' ? null : v), campo.nullish());

export const BusquedaAlta = z
  .object({ enlace: opcional(Enlace), expediente: opcional(Texto(100)) })
  .refine((b) => b.enlace || b.expediente, 'Escribe el enlace o el número de expediente.');

export const AltaManual = z.object({
  expediente: Texto(100),
  titulo: Texto(1000),
  organo: Texto(300),
  enlace: opcional(Enlace),
  fecha_limite: opcional(Plazo),
  importe: z.number().nonnegative().max(1e12).nullish(),
  // Con el dígito de control («72300000-8») o sin él: se guarda sin él, como los de las fuentes.
  cpvs: z
    .array(
      z
        .string()
        .trim()
        .regex(/^\d{8}(-\d)?$/, 'Un CPV son ocho cifras.')
        .transform((c) => c.slice(0, 8)),
    )
    .max(50)
    .default([]),
  // Las guardadas con el mismo expediente que ya ha visto quien la añade: dice que no es ninguna.
  vistas: z.array(z.string().regex(ES_ID_LICITACION)).max(MAX_VISTAS).default([]),
});
export type AltaManualData = z.infer<typeof AltaManual>;

export type Coincidencia = {
  id: string;
  expediente: string;
  titulo: string;
  organo: string;
  fecha_limite: string | null;
};
export type Encontradas = {
  por: 'enlace' | 'expediente';
  /** Las últimas que cambiaron, sin pasar de MAX_COINCIDENCIAS. */
  coincidencias: Coincidencia[];
  total: number;
};
export type ResultadoAlta = { nueva: true; id: string } | ({ nueva: false } & Encontradas);

type Fila = Coincidencia & { organo_norm: string | null };
const COLUMNAS = 'l.id, l.expediente, l.titulo, l.organo_nombre AS organo, l.organo_norm, l.fecha_limite';
const RECIENTES = 'ORDER BY julianday(l.actualizada_en) DESC, l.id';

const encontradas = (por: Encontradas['por'], filas: Fila[]): Encontradas => ({
  por,
  coincidencias: filas.slice(0, MAX_COINCIDENCIAS).map(({ organo_norm: _norma, ...c }) => c),
  total: filas.length,
});

const porEnlace = (db: Db, enlace: string): Fila[] =>
  db
    .prepare(
      `SELECT ${COLUMNAS} FROM licitacion_claves c JOIN licitaciones l ON l.id = c.licitacion_id WHERE c.clave = ? ${RECIENTES}`,
    )
    .all(claveOrigen(enlace)) as Fila[];

// Varios órganos usan el mismo número: que coincida no dice que sea la misma.
const porExpediente = (db: Db, expediente: string): Fila[] =>
  db
    .prepare(
      `SELECT ${COLUMNAS} FROM licitaciones l
      WHERE ${expedienteComparable('l.expediente')} = ${expedienteComparable('?')} ${RECIENTES}`,
    )
    .all(expediente) as Fila[];

/** Las licitaciones guardadas con ese enlace o, sin él, con ese expediente. */
export const buscarParaAlta = (db: Db, b: z.infer<typeof BusquedaAlta>): Encontradas =>
  b.enlace
    ? encontradas('enlace', porEnlace(db, b.enlace))
    : encontradas('expediente', porExpediente(db, b.expediente!));

function licitacionDe(id: string, e: AltaManualData): LicitacionData {
  return {
    id,
    atom_id: `manual:${id}`,
    fuente: 'manual',
    expediente: e.expediente,
    titulo: e.titulo,
    url: e.enlace ?? null,
    estado: 'PUB',
    actualizada_en: new Date().toISOString(),
    organo: { nombre: e.organo, nif: null, dir3: null, ciudad: null },
    tipo_contrato: null,
    procedimiento: null,
    presupuesto_sin_iva: e.importe ?? null,
    presupuesto_con_iva: null,
    valor_estimado: null,
    cpvs: [...new Set(e.cpvs)],
    nuts: null,
    lugar: null,
    duracion: null,
    periodo: null,
    publicada_en: null,
    fecha_limite: e.fecha_limite ?? null,
    fecha_solicitud: null,
    criterios: [],
    requisitos: [],
    garantias: [],
    documentos: [],
    lotes: [],
    presentacion: { codigo: null, maximo_lotes: null, maximo_adjudicables: null, combinacion: null },
    resultados: [],
  };
}

/** Las guardadas que impiden añadirla: con el mismo enlace, siempre; con el mismo expediente y órgano, si no se han visto ya. */
function repetidas(db: Db, e: AltaManualData): Encontradas | null {
  const mismas = e.enlace ? porEnlace(db, e.enlace) : [];
  if (mismas.length) return encontradas('enlace', mismas);
  const organo = normalizarOrgano(e.organo);
  const vistas = new Set(e.vistas);
  const parecidas = porExpediente(db, e.expediente).filter(
    (l) => !vistas.has(l.id) && organoParecido(l.organo_norm, organo),
  );
  return parecidas.length ? encontradas('expediente', parecidas) : null;
}

/** Añade la licitación a Por revisar, o devuelve las que ya están guardadas y pueden ser la misma. */
export function anadirAMano(db: Db, e: AltaManualData): ResultadoAlta {
  // Con el bloqueo desde el principio: el hilo de ingesta puede estar guardando la misma.
  return db
    .transaction((): ResultadoAlta => {
      const ya = repetidas(db, e);
      if (ya) return { nueva: false, ...ya };
      const id = `x-${crypto.randomBytes(6).toString('hex')}`;
      guardarDeFuente(db, licitacionDe(id, e));
      seguirLicitacion(db, id);
      // Las que se parecen ya las ha visto quien la añade, o no se habría llegado aquí.
      for (const x of posiblesDuplicadas(db, id)) marcarDistintas(db, id, x.id);
      log.info('licitación añadida a mano', { licitacion: id });
      return { nueva: true, id };
    })
    .immediate();
}

/** Cambia lo que se escribió al añadirla, mientras no la haya traído ninguna fuente. */
export function corregirAMano(db: Db, id: string, e: AltaManualData): Result<{ id: string }> {
  return db
    .transaction((): Result<{ id: string }> => {
      const l = db.prepare(`SELECT ${SOLO_A_MANO} AS a_mano FROM licitaciones l WHERE l.id = ?`).get(id) as
        { a_mano: number } | undefined;
      if (!l) return fail('not_found', `No hay ninguna licitación con id «${id}».`);
      if (!l.a_mano) return fail('conflicto', 'Sus datos son los de la fuente que la publica: no se corrigen a mano.');
      const otra = (e.enlace ? porEnlace(db, e.enlace) : []).find((x) => x.id !== id);
      if (otra) return fail('conflicto', `Ya hay otra guardada con ese enlace: «${otra.titulo}».`);
      // El enlace que se corrige podía ser el de otra licitación, que al llegar se fundiría con esta.
      db.prepare('DELETE FROM licitacion_claves WHERE licitacion_id = ?').run(id);
      guardarDeFuente(db, licitacionDe(id, e));
      return ok({ id });
    })
    .immediate();
}
