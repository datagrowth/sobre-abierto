// La clave de origen de cada licitación: con qué se reconoce el mismo expediente cuando llega por otra fuente.
import type { Db } from './store.js';

// Sale del enlace a la ficha en la plataforma que publica, que es el mismo en todas las fuentes que la citan. Solo vale
// una clave exacta: ni el expediente (varios órganos usan «2026/07») ni el título o el importe identifican, y una fusión
// equivocada escondería una licitación. Un enlace que no se reconoce se queda sin clave.
//
// Una licitación puede tener varias (el órgano cambió el enlace). Lo que llega con una clave conocida va a esa licitación
// (observaciones.ts); las que ya compartían una antes de reconocerlas se conservan las dos.
export const SQL_CLAVES = `
CREATE TABLE IF NOT EXISTS licitacion_claves (
  clave TEXT NOT NULL, licitacion_id TEXT NOT NULL, PRIMARY KEY (clave, licitacion_id)) WITHOUT ROWID;
`;

const HOSTS_PLACSP = new Set(['contrataciondelestado.es', 'contrataciondelsectorpublico.gob.es']);
// 16 bytes en base64: distingue mayúsculas, así que no se normalizan.
const ID_EVL = /^[A-Za-z0-9+/]{22}==$/;
const FICHA_MADRID = /^\/contrato-publico\/([^/]+)\/?$/;
const FICHA_EUSKADI = /^\/webkpe00-kpeperfi\/[a-z]{2}\/contenidos\/anuncio_contratacion\/(exp[a-z_]+\d+)\//;
const FICHA_CATALUNA = /^\/[a-z]{2}\/detall-publicacio\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:\/|$)/i;

function clavePlacsp(u: URL): string | null {
  if (u.pathname !== '/wps/poc' || u.searchParams.get('uri') !== 'deeplink:detalle_licitacion') return null;
  const ids = u.searchParams.getAll('idEvl');
  // Un «+» sin codificar se lee como espacio.
  const id = ids.length === 1 ? ids[0]!.replaceAll(' ', '+') : '';
  return ID_EVL.test(id) ? `placsp:${id}` : null;
}

/** «placsp:…», «madrid:…», «cataluna:…» o «euskadi:…» a partir del enlace a la ficha; null si no identifica un expediente. */
export function claveOrigen(url: unknown): string | null {
  if (typeof url !== 'string' || !URL.canParse(url)) return null;
  const u = new URL(url);
  if (u.protocol !== 'https:') return null;
  if (HOSTS_PLACSP.has(u.hostname)) return clavePlacsp(u);
  if (u.hostname === 'contratos-publicos.comunidad.madrid') {
    const ficha = FICHA_MADRID.exec(u.pathname)?.[1];
    return ficha ? `madrid:${ficha}` : null;
  }
  if (u.hostname === 'contractaciopublica.cat') {
    // El número que sigue al UUID es el de la publicación: cambia con cada fase.
    const uuid = FICHA_CATALUNA.exec(u.pathname)?.[1];
    return uuid ? `cataluna:${uuid.toLowerCase()}` : null;
  }
  if (u.hostname === 'www.contratacion.euskadi.eus') {
    const expediente = FICHA_EUSKADI.exec(u.pathname)?.[1];
    return expediente ? `euskadi:${expediente}` : null;
  }
  return null;
}

/** El expediente en SQL para compararlo: cada plataforma pone los espacios y las mayúsculas a su manera. */
export const expedienteComparable = (campo: string): string => `UPPER(REPLACE(${campo}, ' ', ''))`;

export function guardarClave(db: Db, id: string, url: string | null): void {
  const clave = claveOrigen(url);
  if (clave) db.prepare('INSERT OR IGNORE INTO licitacion_claves (clave, licitacion_id) VALUES (?, ?)').run(clave, id);
}

/** Lo que no tiene clave: lo guardado antes de que existieran o con una versión anterior, si se volvió a ella. */
export function rellenarClaves(db: Db): void {
  db.function('clave_origen', { deterministic: true }, claveOrigen);
  db.exec(`INSERT OR IGNORE INTO licitacion_claves (clave, licitacion_id)
    SELECT clave, id FROM (SELECT clave_origen(url) AS clave, id FROM licitaciones
      WHERE id NOT IN (SELECT licitacion_id FROM licitacion_claves)) WHERE clave IS NOT NULL`);
}

/** Las claves que comparten dos o más licitaciones y cuáles son (las primeras 20). */
export function clavesRepetidas(db: Db): { clave: string; licitaciones: string }[] {
  return db
    .prepare(
      `SELECT clave, group_concat(licitacion_id) AS licitaciones FROM licitacion_claves
      GROUP BY clave HAVING COUNT(*) > 1 ORDER BY clave LIMIT 20`,
    )
    .all() as { clave: string; licitaciones: string }[];
}
