// Qué aporta el BOE frente a la PLACSP y qué anuncios esperan a una persona (Ajustes › Fuentes y filtros).
import { horaLocalEspana } from '../../../nucleo/fechas.js';
import { sumarDias } from '../../../nucleo/festivos.js';
import { fail, ok, type Result } from '../../../nucleo/result.js';
import type { Db } from '../store.js';

// Se calcula al pedirlo, con la clave de cada anuncio, así que vale igual cuando la fuente solo compara. El órgano y el
// expediente solo sirven para avisar de que puede ser la misma: varias licitaciones pueden compartirlos (claves.ts).
type AnuncioPorRevisar = {
  id: string;
  fecha: string;
  titulo: string;
  motivo: string | null;
  expediente: string | null;
  fecha_limite: string | null;
  url: string;
};
export type CruceBoe = {
  /** Primer día contado. */
  desde: string;
  anuncios: number;
  en_placsp: number;
  /** La PLACSP tiene otra del mismo órgano y expediente, sin un enlace común. */
  parecidas: number;
  solo_boe: number;
  sin_leer: number;
  /** De cualquier fecha: un anuncio no deja de estar por revisar por ser antiguo. */
  por_revisar: { total: number; items: AnuncioPorRevisar[] };
};

const DIAS = 30;
const MAX_POR_REVISAR = 100;

export const urlAnuncioBoe = (id: string) => `https://www.boe.es/diario_boe/txt.php?id=${id}`;

const EN_PLACSP = `(l.fuente IN ('perfiles', 'agregadas') OR EXISTS (SELECT 1 FROM licitacion_fuentes x
  WHERE x.licitacion_id = l.id AND x.fuente IN ('perfiles', 'agregadas')))`;
const POR_CLAVE = `EXISTS (SELECT 1 FROM licitacion_claves c JOIN licitaciones l ON l.id = c.licitacion_id
  WHERE c.clave = b.clave AND ${EN_PLACSP})`;
const sinEspacios = (campo: string) => `UPPER(REPLACE(${campo}, ' ', ''))`;
const PARECIDA = `EXISTS (SELECT 1 FROM licitaciones l WHERE l.organo_nif = b.organo_nif
  AND ${sinEspacios('l.expediente')} = ${sinEspacios('b.expediente')} AND ${EN_PLACSP})`;

export function cruceBoe(db: Db, ahora = Date.now()): CruceBoe {
  const desde = sumarDias(horaLocalEspana(ahora).slice(0, 10), -DIAS);
  const contados = db
    .prepare(
      `SELECT COUNT(*) AS anuncios, COALESCE(SUM(en), 0) AS en_placsp, COALESCE(SUM(NOT en AND parecida), 0) AS parecidas,
      COALESCE(SUM(NOT en AND NOT parecida AND estado IN ('comparado', 'guardado')), 0) AS solo_boe,
      COALESCE(SUM(estado = 'pendiente'), 0) AS sin_leer
      FROM (SELECT b.estado, b.estado <> 'pendiente' AND ${POR_CLAVE} AS en,
        b.estado <> 'pendiente' AND ${PARECIDA} AS parecida FROM anuncios_boe b WHERE b.fecha >= ?)`,
    )
    .get(desde) as Omit<CruceBoe, 'desde' | 'por_revisar'>;
  const POR_REVISAR = `FROM anuncios_boe b WHERE b.estado = 'revisar' AND NOT ${PARECIDA}`;
  const total = db.prepare(`SELECT COUNT(*) ${POR_REVISAR}`).pluck().get() as number;
  const items = db
    .prepare(
      `SELECT b.id, b.fecha, b.titulo, b.motivo, b.expediente, b.fecha_limite ${POR_REVISAR}
      ORDER BY b.fecha DESC, b.id DESC LIMIT ${MAX_POR_REVISAR}`,
    )
    .all() as Omit<AnuncioPorRevisar, 'url'>[];
  return {
    desde,
    ...contados,
    por_revisar: { total, items: items.map((a) => ({ ...a, url: urlAnuncioBoe(a.id) })) },
  };
}

/** Lo quita de la lista: una persona ya lo ha mirado. No crea ni cambia ninguna licitación. */
export function darPorRevisado(db: Db, id: string): Result<{ id: string }> {
  const { changes } = db
    .prepare("UPDATE anuncios_boe SET estado = 'revisado', actualizado_en = ? WHERE id = ? AND estado = 'revisar'")
    .run(new Date().toISOString(), id);
  return changes ? ok({ id }) : fail('not_found', 'Ese anuncio no está por revisar.');
}
