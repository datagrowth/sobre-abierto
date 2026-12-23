// Una licitación añadida a mano que puede ser la misma que ha traído después una fuente: se avisa y decide una persona.
import { fail, ok, type Result } from '../../nucleo/result.js';
import { organoParecido } from './antecedentes/organo.js';
import { expedienteComparable } from './claves.js';
import { SOLO_A_MANO, type FuenteRadar } from './fuentes.js';
import type { Db } from './store.js';

// Con el enlace a su ficha se funden solas (claves.ts). Sin él solo quedan el expediente y el órgano, que no identifican:
// varios órganos usan el mismo número y el nombre lo ha escrito una persona.
export type PosibleDuplicada = {
  id: string;
  expediente: string;
  titulo: string;
  organo: string;
  fuente: FuenteRadar;
  fecha_limite: string | null;
};
type Fila = PosibleDuplicada & { organo_norm: string | null };

// Con una descartada ya está decidido con cuál se sigue. A la oficial la descartan también los filtros y Hermes, y eso no cuenta.
const descartada = (condicion: string) =>
  `EXISTS (SELECT 1 FROM oportunidades o WHERE o.licitacion_id = l.id AND o.estado = 'descartada' ${condicion})`;
const MANUAL_PENDIENTE = `(${SOLO_A_MANO} AND NOT ${descartada('')})`;
const OFICIAL_PENDIENTE = `(NOT ${SOLO_A_MANO} AND NOT ${descartada('AND o.cambiada_a_mano = 1')})`;

/** Las que pueden ser la misma que esta: si se añadió a mano, las de las fuentes; si no, las añadidas a mano. */
export function posiblesDuplicadas(db: Db, id: string): PosibleDuplicada[] {
  const l = db
    .prepare(
      `SELECT l.expediente, l.organo_norm, l.fuente, (${MANUAL_PENDIENTE} OR ${OFICIAL_PENDIENTE}) AS pendiente, ${SOLO_A_MANO} AS a_mano
      FROM licitaciones l WHERE l.id = ? AND l.borrada_en IS NULL`,
    )
    .get(id) as (Pick<Fila, 'expediente' | 'organo_norm'> & { pendiente: number; a_mano: number }) | undefined;
  if (!l?.pendiente) return [];
  const filas = db
    .prepare(
      `SELECT l.id, l.expediente, l.titulo, l.organo_nombre AS organo, l.organo_norm, l.fuente, l.fecha_limite
      FROM licitaciones l WHERE ${expedienteComparable('l.expediente')} = ${expedienteComparable('@expediente')}
      AND l.id <> @id AND l.borrada_en IS NULL AND ${l.a_mano ? OFICIAL_PENDIENTE : MANUAL_PENDIENTE}
      AND NOT EXISTS (SELECT 1 FROM licitaciones_distintas d WHERE d.una = min(l.id, @id) AND d.otra = max(l.id, @id))
      ORDER BY julianday(l.actualizada_en) DESC, l.id`,
    )
    .all({ id, expediente: l.expediente }) as Fila[];
  return filas
    .filter((f) => organoParecido(f.organo_norm, l.organo_norm))
    .map(({ organo_norm: _norma, ...posible }) => posible);
}

/** Los ids de todas las que tienen el aviso, a los dos lados. Las añadidas a mano son pocas: se parte de ellas. */
export function conPosibleDuplicada(db: Db): Set<string> {
  const manuales = db
    .prepare("SELECT DISTINCT licitacion_id FROM licitacion_fuentes WHERE fuente = 'manual'")
    .pluck()
    .all() as string[];
  const avisadas = manuales.flatMap((id) => {
    const otras = esSoloAMano(db, id) ? posiblesDuplicadas(db, id) : [];
    return otras.length ? [id, ...otras.map((x) => x.id)] : [];
  });
  return new Set(avisadas);
}

const esSoloAMano = (db: Db, id: string): boolean =>
  db.prepare(`SELECT 1 FROM licitaciones l WHERE l.id = ? AND ${SOLO_A_MANO}`).get(id) !== undefined;

function apuntarDistintas(db: Db, id: string, otra: string): void {
  const [a, b] = [id, otra].sort() as [string, string];
  db.prepare('INSERT OR IGNORE INTO licitaciones_distintas (una, otra, decidido_en) VALUES (?, ?, ?)').run(
    a,
    b,
    new Date().toISOString(),
  );
}

export const yaNoSeParecen = <T>(): Result<T> =>
  fail('conflicto', 'Ya no se avisa de que puedan ser la misma: ha cambiado alguna de las dos o ya se decidió.');

/** Una persona dice que no son la misma: no se vuelve a avisar. */
export function marcarDistintas(db: Db, id: string, otra: string): Result<{ id: string }> {
  if (!posiblesDuplicadas(db, id).some((x) => x.id === otra)) return yaNoSeParecen();
  apuntarDistintas(db, id, otra);
  return ok({ id });
}

/** El id con el que sigue guardada: otro, si se unió a otra. */
export function idVigente(db: Db, id: string): string {
  const a = db.prepare('SELECT a FROM licitaciones_unidas WHERE de = ?').pluck().get(id) as string | undefined;
  return a ?? id;
}
