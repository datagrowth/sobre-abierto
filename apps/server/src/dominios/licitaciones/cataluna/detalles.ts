// Cuándo se lee el detalle de cada licitación catalana (detalle.ts) y dónde queda.
import { setTimeout as esperar } from 'node:timers/promises';
import { horaLocalEspana } from '../../../nucleo/fechas.js';
import { logger } from '../../../nucleo/log.js';
import { textoDeFuente, type RespuestaFuente } from '../descargaFuente.js';
import { ultimaVersion } from '../observaciones.js';
import { aplicarPagina } from '../sincronizar.js';
import type { Db } from '../store.js';
import { conDetalle, detalleDe, leerDetalle, type Detalle } from './detalle.js';

// Solo el de lo que ha pasado el prefiltro y sigue en plazo: los datos abiertos ya bastan para lo demás. Cada
// publicación nueva, como una rectificación, tiene su propio detalle, y se lee otra vez.
export type DescargarDetalle = (url: string) => Promise<RespuestaFuente<string>>;
export type EnlaceDetalle = { uuid: string; url: string; publicacion: string };

const log = logger('licitaciones.cataluna');
const DETALLES = 'https://contractaciopublica.cat/portal-api/documents-publicacio/json-xifrat/';
const permitida = (url: string) => url.startsWith(DETALLES);
// Lo que pide el robots.txt de la plataforma: una petición por segundo, de 18:00 a 07:00.
export const PAUSA_DETALLE_MS = 1000;
const DESDE = 18;
const HASTA = 7;
// Unos diez minutos. Lo que quede sigue en la vuelta siguiente.
const MAX_POR_VUELTA = 500;
const MAX_INTENTOS = 5;
/** Fallos de esa licitación y no del servicio: se sigue con la siguiente. */
const SOLO_ESTA = ['cataluna_http_404', 'cataluna_http_410', 'detalle_invalido', 'demasiado_grande'];

const descargarDetalle: DescargarDetalle = (url) =>
  textoDeFuente(url, { fuente: 'cataluna', accept: 'application/json', permitida });

/** El robots.txt no dice de qué zona es la hora: se cumple en UTC y en la peninsular. */
function enHorario(ms: number): boolean {
  const horas = [new Date(ms).toISOString(), horaLocalEspana(ms)].map((h) => Number(h.slice(11, 13)));
  return horas.every((h) => h >= DESDE || h < HASTA);
}

/** Dónde está el detalle, si el enlace es de los que se pueden pedir. */
export function enlaceDetalle(uuid: string, url: string | undefined): EnlaceDetalle | null {
  const publicacion = url && permitida(url) ? /^\d+(?=\/)/.exec(url.slice(DETALLES.length))?.[0] : undefined;
  return url && publicacion ? { uuid, url, publicacion } : null;
}

/** Apunta los enlaces de una carga. La dirección cambia aunque la publicación sea la misma: solo cuenta su número. */
export function apuntarEnlaces(db: Db, enlaces: EnlaceDetalle[]): void {
  const apuntar = db.prepare(
    `INSERT INTO detalles_cataluna (uuid, url, publicacion) VALUES (?, ?, ?)
    ON CONFLICT(uuid) DO UPDATE SET url = excluded.url, publicacion = excluded.publicacion,
      intentos = CASE WHEN publicacion = excluded.publicacion THEN intentos ELSE 0 END`,
  );
  for (const e of enlaces) apuntar.run(e.uuid, e.url, e.publicacion);
}

/** Lo último que se leyó del detalle de un expediente. */
export function detalleGuardado(db: Db, uuid: string): Detalle | null {
  const datos = db.prepare('SELECT datos FROM detalles_cataluna WHERE uuid = ?').pluck().get(uuid);
  return detalleDe(datos as string | null | undefined);
}

const SIN_LEER = `FROM detalles_cataluna d
  JOIN licitacion_fuentes f ON f.fuente = 'cataluna' AND f.id_externo = d.uuid
  JOIN oportunidades o ON o.licitacion_id = f.licitacion_id JOIN licitaciones l ON l.id = f.licitacion_id
  WHERE d.leida IS NOT d.publicacion AND o.estado IN ('candidata', 'nueva', 'en_preparacion')
    AND (l.fecha_limite IS NULL OR l.fecha_limite > @hoy)`;

const pendientes = (db: Db, ahora: number) =>
  db
    .prepare(
      `SELECT d.uuid, d.url, d.publicacion ${SIN_LEER} AND d.intentos < @max
      ORDER BY d.intentos, o.estado = 'candidata', l.fecha_limite LIMIT @tope`,
    )
    .all({ hoy: horaLocalEspana(ahora), max: MAX_INTENTOS, tope: MAX_POR_VUELTA }) as EnlaceDetalle[];

/** Las oportunidades en plazo a las que les falta el detalle vigente. `fallidos`: las que ya no se vuelven a intentar. */
export function detallesSinLeer(db: Db, ahora = Date.now()): { pendientes: number; fallidos: number } {
  return db
    .prepare(
      `SELECT COUNT(*) - TOTAL(d.intentos >= @max) AS pendientes, TOTAL(d.intentos >= @max) AS fallidos ${SIN_LEER}`,
    )
    .get({ max: MAX_INTENTOS, hoy: horaLocalEspana(ahora) }) as { pendientes: number; fallidos: number };
}

/** Guarda el detalle y vuelve a componer la licitación con él. */
function guardar(db: Db, { uuid, publicacion }: EnlaceDetalle, detalle: Detalle): string[] {
  return db
    .transaction(() => {
      db.prepare('UPDATE detalles_cataluna SET leida = ?, datos = ?, intentos = 0 WHERE uuid = ?').run(
        publicacion,
        JSON.stringify(detalle),
        uuid,
      );
      const previa = ultimaVersion(db, { fuente: 'cataluna', atom_id: uuid });
      return previa ? aplicarPagina(db, { altas: [conDetalle(previa, detalle)], bajas: [] }) : [];
    })
    .immediate();
}

type Opciones = { descargar?: DescargarDetalle; ahora: () => number; pausaMs?: number };

/** Lee los detalles que faltan, si es hora. Devuelve las licitaciones que cambian. */
export async function leerDetalles(db: Db, o: Opciones): Promise<string[]> {
  if (!enHorario(o.ahora())) return [];
  const descargar = o.descargar ?? descargarDetalle;
  const cambiadas: string[] = [];
  let leidos = 0;
  let fallidos = 0;
  for (const enlace of pendientes(db, o.ahora())) {
    if (leidos + fallidos > 0) await esperar(o.pausaMs ?? PAUSA_DETALLE_MS);
    if (!enHorario(o.ahora())) break;
    const r = await descargar(enlace.url);
    const detalle = r.error ? r : leerDetalle(r.data);
    if (!detalle.error) {
      cambiadas.push(...guardar(db, enlace, detalle.data));
      leidos += 1;
      continue;
    }
    fallidos += 1;
    db.prepare('UPDATE detalles_cataluna SET intentos = intentos + 1 WHERE uuid = ?').run(enlace.uuid);
    if (!SOLO_ESTA.includes(detalle.error.code)) {
      log.warn('la plataforma catalana no da los detalles: se sigue en otra vuelta', { error: detalle.error.code });
      break;
    }
  }
  if (leidos + fallidos > 0) log.info('detalles de licitaciones catalanas', { leidos, fallidos });
  return cambiadas;
}
