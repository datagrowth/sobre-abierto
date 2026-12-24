// Guardar lo que dice cada fuente en una sola licitación, la reconozca por su id de origen o por su clave.
import { urlAnuncioBoe } from './boe/cruce.js';
import { claveOrigen, guardarClave } from './claves.js';
import { autoridad, sinPliegos, type FuenteRadar } from './fuentes.js';
import { fusionar, type Version } from './fusion.js';
import { paradaDesde } from './relevo.js';
import { VERSION_MAPPER, type LicitacionData } from './placsp/mapper.js';
import {
  apuntarBaja,
  bajaGuardada,
  guardarLicitacion,
  marcarBorrada,
  obtenerLicitacion,
  type Db,
  type FilaLicitacion,
  type Guardado,
  type Origen,
} from './store.js';

// Lo último de cada fuente se guarda aparte (`licitacion_fuentes`) solo si hay más de una, o si la única no es la PLACSP:
// con él se vuelve a componer la fila de `licitaciones`, que es la que lee todo lo demás. Lo que solo trae la PLACSP va
// directo, como siempre. El id de la licitación es el de la primera entrada que la trajo y no cambia.

/** Las filas de `licitaciones` guardan lo mismo que el mapper: aquí se deshace. */
function desdeFila(f: FilaLicitacion): LicitacionData {
  const d = JSON.parse(f.datos) as Partial<LicitacionData>;
  return {
    id: f.id,
    atom_id: f.atom_id,
    fuente: f.fuente as FuenteRadar,
    expediente: f.expediente,
    titulo: f.titulo,
    url: f.url,
    estado: f.estado,
    actualizada_en: f.actualizada_en,
    organo: d.organo ?? { nombre: f.organo_nombre, nif: f.organo_nif, dir3: f.organo_dir3, ciudad: null },
    tipo_contrato: f.tipo_contrato,
    procedimiento: f.procedimiento,
    presupuesto_sin_iva: f.presupuesto_sin_iva,
    presupuesto_con_iva: d.presupuesto_con_iva ?? null,
    valor_estimado: f.valor_estimado,
    cpvs: f.cpvs.split(',').filter(Boolean),
    nuts: f.nuts,
    lugar: f.lugar,
    duracion: d.duracion ?? null,
    periodo: d.periodo ?? null,
    publicada_en: f.publicada_en,
    fecha_limite: f.fecha_limite,
    fecha_solicitud: f.fecha_solicitud,
    criterios: d.criterios ?? [],
    requisitos: d.requisitos ?? [],
    garantias: d.garantias ?? [],
    documentos: d.documentos ?? [],
    lotes: d.lotes ?? [],
    presentacion: d.presentacion ?? { codigo: null, maximo_lotes: null, maximo_adjudicables: null, combinacion: null },
    resultados: d.resultados ?? [],
  };
}

type Identidad = Pick<LicitacionData, 'id' | 'atom_id' | 'fuente' | 'url'>;

/**
 * El id con el que está (o estará) guardada: por su id de origen o, si la entrada es nueva, por su clave. Una plataforma
 * puede publicar otra vez el mismo expediente con otro número: es la misma licitación. Si ya hay dos guardadas con esa
 * clave, de antes de reconocerlas, sigue la última que cambió.
 */
export function idCanonico(db: Db, l: Identidad): string {
  const conocida = db
    .prepare(
      `SELECT licitacion_id FROM licitacion_fuentes WHERE fuente = ? AND id_externo = ?
      UNION ALL SELECT id FROM licitaciones WHERE atom_id = ? LIMIT 1`,
    )
    .pluck()
    .get(l.fuente, l.atom_id, l.atom_id) as string | undefined;
  if (conocida) return conocida;
  const clave = claveOrigen(l.url);
  if (!clave) return l.id;
  const deLaClave = db
    .prepare(
      `SELECT l.id FROM licitacion_claves c JOIN licitaciones l ON l.id = c.licitacion_id WHERE c.clave = ?
      ORDER BY julianday(l.actualizada_en) DESC, l.id LIMIT 1`,
    )
    .pluck()
    .get(clave) as string | undefined;
  return deLaClave ?? l.id;
}

/** La fecha de la versión que ya se conoce de esta misma entrada, o null. */
export function versionConocida(db: Db, l: Identidad): string | null {
  return (
    (db
      .prepare(
        `SELECT actualizada_en FROM licitacion_fuentes WHERE fuente = ? AND id_externo = ?
        UNION ALL SELECT actualizada_en FROM licitaciones WHERE atom_id = ? LIMIT 1`,
      )
      .pluck()
      .get(l.fuente, l.atom_id, l.atom_id) as string | undefined) ?? null
  );
}

/** Lo último que dijo una fuente de una licitación, tal como se guardó, o null. No lo hay si solo la trae la PLACSP. */
export function ultimaVersion(
  db: Db,
  { fuente, atom_id }: Pick<Identidad, 'fuente' | 'atom_id'>,
): LicitacionData | null {
  const datos = db
    .prepare('SELECT datos FROM licitacion_fuentes WHERE fuente = ? AND id_externo = ?')
    .pluck()
    .get(fuente, atom_id) as string | undefined;
  return datos ? (JSON.parse(datos) as LicitacionData) : null;
}

/**
 * La versión que hay que guardar de una fuente que no da la hora de cada cambio, o null si no ha cambiado nada. Lo que
 * cambia sin una publicación nueva, como un plazo ampliado, lleva la hora en que se supo (`cuando`): con la de la
 * publicación pasaría por lo que ya se tenía.
 */
export function versionNueva(db: Db, leida: LicitacionData, cuando: string): LicitacionData | null {
  const previa = ultimaVersion(db, leida);
  if (!previa) return leida;
  // Cada rectificación mueve la fecha del anuncio: la primera es la que se vio antes.
  const publicada_en = [previa.publicada_en, leida.publicada_en].filter((x) => x !== null).sort()[0] ?? null;
  const l = { ...leida, publicada_en };
  const contenido = (x: LicitacionData) => JSON.stringify({ ...x, actualizada_en: null });
  if (contenido(l) === contenido(previa)) return null;
  return Date.parse(l.actualizada_en) > Date.parse(previa.actualizada_en) ? l : { ...l, actualizada_en: cuando };
}

/** `primera`: cuándo la trajo esta fuente por primera vez, si fue antes de tener más de una. */
function apuntar(db: Db, id: string, l: LicitacionData, mapper: number | null, primera?: string): void {
  const ahora = new Date().toISOString();
  db.prepare(
    `INSERT INTO licitacion_fuentes (fuente, id_externo, licitacion_id, actualizada_en, datos, mapper, vista_en, primera_en)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(fuente, id_externo) DO UPDATE SET actualizada_en = excluded.actualizada_en, datos = excluded.datos,
      mapper = excluded.mapper, vista_en = excluded.vista_en`,
  ).run(l.fuente, l.atom_id, id, l.actualizada_en, JSON.stringify(l), mapper, ahora, primera ?? ahora);
}

/** Apunta como la versión de su fuente lo que solo consta en la fila, antes de que la licitación tenga varias. */
function apuntarFila(db: Db, fila: FilaLicitacion): void {
  // Las retiradas anteriores a `licitaciones_bajas` solo constan en la fila.
  if (fila.borrada_en) apuntarBaja(db, fila.atom_id, { cuando: fila.borrada_en, motivo: fila.borrada_motivo });
  const { mapper } = JSON.parse(fila.datos) as { mapper?: number };
  apuntar(db, fila.id, desdeFila(fila), mapper ?? 0, fila.vista_en);
}

const tieneFuentes = (db: Db, id: string): boolean =>
  db.prepare('SELECT 1 FROM licitacion_fuentes WHERE licitacion_id = ? LIMIT 1').get(id) !== undefined;

const numero = (v: Version) => Number(/\d+$/.exec(v.l.id)?.[0] ?? NaN);
const acabada = (v: Version) => v.baja !== null || v.l.estado === 'ANUL';

/**
 * Lo que vale de cada fuente. Si publicó el expediente otra vez con otro número, cuenta lo último que dijo; pero anular o
 * retirar la entrada vieja no afecta a la que la sustituyó, que es la del número mayor.
 */
function versionesDe(db: Db, id: string): Version[] {
  const filas = db
    .prepare(
      `SELECT datos, mapper FROM licitacion_fuentes WHERE licitacion_id = ?
      ORDER BY julianday(actualizada_en) DESC, id_externo DESC`,
    )
    .all(id) as { datos: string; mapper: number | null }[];
  const vigentes = new Map<FuenteRadar, Version>();
  for (const { datos, mapper } of filas) {
    const l = JSON.parse(datos) as LicitacionData;
    const baja = bajaGuardada(db, l.atom_id);
    const v = { l, baja: baja && Date.parse(baja.cuando) >= Date.parse(l.actualizada_en) ? baja : null, mapper };
    const elegida = vigentes.get(l.fuente);
    if (!elegida || (acabada(elegida) && !acabada(v) && numero(v) > numero(elegida))) vigentes.set(l.fuente, v);
  }
  return [...vigentes.values()];
}

export type Procedencia = { fuente: FuenteRadar; url: string | null; actualizada_en: string };

/** Qué fuentes traen una licitación y dónde se ve en cada una; la primera, la que la trajo. */
export function procedencia(db: Db, id: string): Procedencia[] {
  const fila = obtenerLicitacion(db, id);
  if (!fila) return [];
  const versiones = versionesDe(db, id).map(({ l }) => l);
  const primera = (f: string) => (f === fila.fuente ? 0 : 1);
  const todas = versiones.length ? versiones.sort((a, b) => primera(a.fuente) - primera(b.fuente)) : [desdeFila(fila)];
  return todas.map((l) => ({
    fuente: l.fuente,
    // La URL de un anuncio del BOE es la de la ficha que anuncia.
    url: l.fuente === 'boe' ? urlAnuncioBoe(l.id.replace('b-', 'BOE-B-')) : l.url,
    actualizada_en: l.actualizada_en,
  }));
}

function recomponer(db: Db, id: string, nueva: Identidad, origen: Origen): Guardado {
  const fila = obtenerLicitacion(db, id);
  const guardada = fila && desdeFila(fila);
  const versiones = versionesDe(db, id);
  const original = versiones.find((v) => autoridad(v.l.fuente, claveOrigen(v.l.url)) === 0);
  const { l, baja, mapper } = fusionar(
    versiones,
    guardada?.lotes.map((x) => x.id),
    original && paradaDesde(db, original.l.fuente),
  );
  const { atom_id, fuente } = guardada ?? nueva;
  return guardarLicitacion(db, { ...l, id, atom_id, fuente }, origen, { baja, mapper });
}

/** Guarda lo que trae una fuente en su licitación. Dentro de la transacción de quien llama. */
export function guardarDeFuente(
  db: Db,
  l: LicitacionData,
  origen: Origen = 'feed',
): { id: string; guardado: Guardado } {
  const id = idCanonico(db, l);
  const dePlacsp = l.fuente === 'perfiles' || l.fuente === 'agregadas';
  const varias = tieneFuentes(db, id);
  if (id === l.id && dePlacsp && !varias) return { id, guardado: guardarLicitacion(db, l, origen) };
  const conocida = versionConocida(db, l);
  if (conocida && Date.parse(conocida) > Date.parse(l.actualizada_en)) return { id, guardado: 'igual' };
  const fila = varias ? null : obtenerLicitacion(db, id);
  if (fila && fila.atom_id !== l.atom_id) apuntarFila(db, fila);
  apuntar(db, id, l, sinPliegos(l.fuente) && !l.documentos.length ? null : VERSION_MAPPER);
  guardarClave(db, id, l.url);
  return { id, guardado: recomponer(db, id, l, origen) };
}

/** Pasa a `queda` lo que han dicho las fuentes de `sobra` y sus claves: lo siguiente que digan irá a ella. */
export function pasarFuentes(db: Db, sobra: string, queda: string): void {
  for (const id of [sobra, queda]) {
    const fila = tieneFuentes(db, id) ? null : obtenerLicitacion(db, id);
    if (fila) apuntarFila(db, fila);
  }
  db.prepare('UPDATE licitacion_fuentes SET licitacion_id = ? WHERE licitacion_id = ?').run(queda, sobra);
  db.prepare('UPDATE OR IGNORE licitacion_claves SET licitacion_id = ? WHERE licitacion_id = ?').run(queda, sobra);
}

/** Las licitaciones de una fuente de las que otra ha dicho algo después de `desde`. */
export function conCopiaPosterior(db: Db, fuente: FuenteRadar, desde: string): string[] {
  return db
    .prepare(
      `SELECT DISTINCT c.licitacion_id FROM licitacion_fuentes c JOIN licitacion_fuentes o
      ON o.licitacion_id = c.licitacion_id AND o.fuente = ? WHERE c.fuente <> o.fuente
      AND julianday(c.actualizada_en) > julianday(?)`,
    )
    .pluck()
    .all(fuente, desde) as string[];
}

/** Vuelve a componer la licitación con lo que ya se sabe de cada fuente. Devuelve si ha cambiado. */
export function volverAComponer(db: Db, id: string): boolean {
  const fila = obtenerLicitacion(db, id);
  return fila !== null && recomponer(db, id, desdeFila(fila), 'feed') !== 'igual';
}

/** Apunta que una fuente retira su entrada. Devuelve el id de la licitación si con eso cambia; si no, null. */
export function retirarDeFuente(db: Db, atomId: string, cuando: string, motivo: string | null): string | null {
  const datos = db.prepare('SELECT datos FROM licitacion_fuentes WHERE id_externo = ?').pluck().get(atomId) as
    string | undefined;
  if (!datos) return marcarBorrada(db, atomId, cuando, motivo);
  if (!Number.isFinite(Date.parse(cuando))) return null;
  const l = JSON.parse(datos) as LicitacionData;
  const id = idCanonico(db, l);
  apuntarBaja(db, atomId, { cuando, motivo });
  return recomponer(db, id, l, 'feed') === 'igual' ? null : id;
}
