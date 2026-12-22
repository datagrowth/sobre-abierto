// Qué fichas de la plataforma de Euskadi hay que leer (ficha.ts) y qué se hace con cada una.
import { setTimeout as esperar } from 'node:timers/promises';
import { textoDeFuente, type RespuestaFuente } from '../descargaFuente.js';
import { ultimaVersion, versionNueva } from '../observaciones.js';
import { esquemaLicitacion, type LicitacionData } from '../placsp/mapper.js';
import { aplicarPagina, type ResultadoSync } from '../sincronizar.js';
import type { Db } from '../store.js';
import type { Leido } from './anuncios.js';
import { conFicha } from './ficha.js';

// Una por licitación nueva, y otra vez cuando la API dice que ha cambiado. Las que están pendientes se apuntan antes de
// leer ninguna: si la vuelta se corta o la web no responde, la siguiente sigue por donde iba.
export type DescargarFicha = (url: string) => Promise<RespuestaFuente<string>>;

const FICHA =
  /^https:\/\/www\.contratacion\.euskadi\.eus\/webkpe00-kpeperfi\/es\/contenidos\/anuncio_contratacion\/exp[a-z_]+\d+\/es_doc\/\w+\.html$/;
const PAUSA_MS = 1000;
// Unos diez minutos. Lo que quede sigue en la vuelta siguiente.
const MAX_POR_VUELTA = 500;
const MAX_INTENTOS = 5;
/** Fallos de esa ficha y no de la web: se sigue con la siguiente. */
const SOLO_ESTA = ['euskadi_http_404', 'euskadi_http_410', 'ficha_invalida', 'demasiado_grande', 'url_no_permitida'];

const descargarFicha: DescargarFicha = (url) =>
  textoDeFuente(url, {
    fuente: 'euskadi',
    accept: 'text/html',
    permitida: (u) => FICHA.test(u),
    codificacion: 'windows-1252',
  });

/** Apunta lo que está abierto y, de lo que ya se seguía, que ha cambiado aunque ya no lo esté. */
export function apuntarFichas(db: Db, abiertos: Leido[], cambios: Leido[]): void {
  const apuntar = db.prepare(
    `INSERT INTO fichas_euskadi (expediente, version, datos) VALUES (?, ?, ?)
    ON CONFLICT(expediente) DO UPDATE SET datos = excluded.datos, version = excluded.version,
      intentos = CASE WHEN version = excluded.version THEN intentos ELSE 0 END`,
  );
  for (const { expediente, version, abierto } of abiertos) apuntar.run(expediente, version, JSON.stringify(abierto));
  const cambiar = db.prepare(
    'UPDATE fichas_euskadi SET version = ?, intentos = 0 WHERE expediente = ? AND version <> ?',
  );
  for (const { expediente, version } of cambios) cambiar.run(version, expediente, version);
}

const SIN_LEER = 'FROM fichas_euskadi WHERE leida IS NOT version';
type Pendiente = { expediente: string; version: string; datos: string };

/** Cuántas faltan por leer. `fallidos`: las que ya no se vuelven a intentar. */
export function fichasSinLeer(db: Db): { pendientes: number; fallidos: number } {
  return db
    .prepare(`SELECT COUNT(*) - TOTAL(intentos >= @max) AS pendientes, TOTAL(intentos >= @max) AS fallidos ${SIN_LEER}`)
    .get({ max: MAX_INTENTOS }) as { pendientes: number; fallidos: number };
}

function guardar(db: Db, p: Pendiente, l: LicitacionData, ahora: number): string[] {
  return db
    .transaction(() => {
      db.prepare('UPDATE fichas_euskadi SET leida = ?, intentos = 0 WHERE expediente = ?').run(p.version, p.expediente);
      const nueva = versionNueva(db, l, new Date(ahora).toISOString());
      return nueva ? aplicarPagina(db, { altas: [nueva], bajas: [] }) : [];
    })
    .immediate();
}

/** Una ficha que no se deja leer no puede esconder la licitación: si aún no está, se guarda con lo que da la API. */
function guardarSinFicha(db: Db, p: Pendiente, l: LicitacionData): string[] {
  return db
    .transaction(() => {
      db.prepare('UPDATE fichas_euskadi SET intentos = intentos + 1 WHERE expediente = ?').run(p.expediente);
      return ultimaVersion(db, l) ? [] : aplicarPagina(db, { altas: [l], bajas: [] });
    })
    .immediate();
}

type Opciones = { descargar?: DescargarFicha | undefined; ahora: () => number; pausaMs?: number | undefined };

/** Lee las fichas que faltan, primero las que antes vencen, y apunta en `out` lo que cambia y lo que falla. */
export async function leerFichas(db: Db, o: Opciones, out: ResultadoSync): Promise<void> {
  const descargar = o.descargar ?? descargarFicha;
  const pendientes = db
    .prepare(
      `SELECT expediente, version, datos ${SIN_LEER} AND intentos < ?
      ORDER BY intentos, leida IS NOT NULL, json_extract(datos, '$.fecha_limite'), expediente LIMIT ?`,
    )
    .all(MAX_INTENTOS, MAX_POR_VUELTA) as Pendiente[];
  for (const [i, p] of pendientes.entries()) {
    if (i > 0) await esperar(o.pausaMs ?? PAUSA_MS);
    const l = esquemaLicitacion.parse(JSON.parse(p.datos));
    const r = await descargar(l.url!);
    const leida = r.error ? r : conFicha(l, r.data);
    if (!leida.error) {
      out.cambiadas.push(...guardar(db, p, leida.data, o.ahora()));
      continue;
    }
    if (!SOLO_ESTA.includes(leida.error.code)) {
      out.error = `${leida.error.code}: ${leida.error.message}`;
      if (r.error?.reintentarDespuesMs !== undefined) out.reintentarDespuesMs = r.error.reintentarDespuesMs;
      return;
    }
    out.errores += 1;
    out.cambiadas.push(...guardarSinFicha(db, p, l));
  }
}
