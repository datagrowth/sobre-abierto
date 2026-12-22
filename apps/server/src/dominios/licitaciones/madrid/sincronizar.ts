// La Comunidad de Madrid como fuente del radar: su feed, desde lo más nuevo hasta lo que ya se tenía.
import { setTimeout as esperar } from 'node:timers/promises';
import { USER_AGENT } from '../../../nucleo/http.js';
import { logger } from '../../../nucleo/log.js';
import { ok, type AppError } from '../../../nucleo/result.js';
import { claveOrigen } from '../claves.js';
import { leerConTope, pedirPermitida, retryAfterMs } from '../placsp/descarga.js';
import type { LicitacionData } from '../placsp/mapper.js';
import { aplicarPagina, type ResultadoSync } from '../sincronizar.js';
import { guardarSyncEstado, syncEstado, type Db } from '../store.js';
import { leerPaginaMadrid } from './pagina.js';

// El feed solo guarda unas dos semanas y sus páginas se desplazan con cada cambio, así que no hay un cursor que reanudar:
// cada vuelta empieza por la primera y la marca solo avanza si se llega hasta lo ya leído. Repetir páginas no cuesta casi
// nada (300 KB) y lo guardado no cambia al volver a leerlo.
type ErrorMadrid = AppError & { reintentarDespuesMs?: number };
export type DescargarMadrid = (
  url: string,
) => Promise<{ data: string; error: null } | { data: null; error: ErrorMadrid }>;
type Opciones = {
  /** Apuntar lo que traería, sin guardar ninguna licitación. */
  comparar: boolean;
  descargar?: DescargarMadrid;
  ahora?: () => number;
  pausaMs?: number;
};

const log = logger('licitaciones.madrid');
const FEED = 'https://contratos-publicos.comunidad.madrid/feed/licitaciones2';
const permitida = (url: string) =>
  url === FEED || /^\/\d{1,3}$/.test(url.startsWith(FEED) ? url.slice(FEED.length) : '');
const MARGEN_MS = 60 * 60_000;
const MAX_BYTES = 16 * 1024 * 1024;
const TIMEOUT_MS = 60_000;
const PAUSA_MS = 500;
// El feed entero son 33 páginas. Pasada la última sigue dando páginas vacías que enlazan a otra más.
const MAX_PAGINAS = 100;
// Por encima, lo que ha cambiado es el formato.
const MAX_ILEGIBLES = 0.05;

const descargarMadrid: DescargarMadrid = async (url) => {
  const r = await pedirPermitida(
    url,
    {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/atom+xml, application/xml' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
    permitida,
  );
  if (r.error) return r;
  if (r.data.status !== 200) {
    await r.data.body?.cancel();
    const reintentarDespuesMs = retryAfterMs(r.data);
    const error = { code: `madrid_http_${r.data.status}`, message: 'El portal no ha devuelto la página.' };
    return { data: null, error: reintentarDespuesMs === undefined ? error : { ...error, reintentarDespuesMs } };
  }
  const cuerpo = await leerConTope(r.data, MAX_BYTES);
  return cuerpo.error ? cuerpo : ok(cuerpo.data.toString('utf8'));
};

function apuntarComparadas(db: Db, altas: LicitacionData[]): void {
  const apuntar = db.prepare(
    `INSERT INTO fuentes_comparadas (fuente, id, clave, titulo, organo, url, estado, fecha_limite, primera_en)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(fuente, id) DO UPDATE SET clave = excluded.clave,
      titulo = excluded.titulo, organo = excluded.organo, url = excluded.url, estado = excluded.estado,
      fecha_limite = excluded.fecha_limite`,
  );
  const cuando = new Date().toISOString();
  // La página va de lo más nuevo a lo más antiguo: si un expediente sale dos veces, queda lo último.
  for (const l of [...altas].reverse())
    apuntar.run(l.fuente, l.id, claveOrigen(l.url), l.titulo, l.organo.nombre, l.url, l.estado, l.fecha_limite, cuando);
}

type Recorrido = { reciente: number; antigua: number; completo: boolean };

/** Lee y guarda página a página hasta pasar `corte` o acabar el feed. `completo`: lo ha conseguido sin fallos. */
async function recorrer(
  db: Db,
  corte: number,
  comparar: boolean,
  pedir: DescargarMadrid,
  out: ResultadoSync,
): Promise<Recorrido> {
  const r: Recorrido = { reciente: -Infinity, antigua: Infinity, completo: false };
  let url = FEED;
  while (out.paginas < MAX_PAGINAS) {
    const d = await pedir(url);
    const pagina = d.error ? d : leerPaginaMadrid(d.data);
    if (pagina.error) {
      if (pagina.error.code === 'atom_vacio' && out.paginas > 0) return { ...r, completo: true };
      out.error = `${pagina.error.code}: ${pagina.error.message}`;
      if (d.error?.reintentarDespuesMs !== undefined) out.reintentarDespuesMs = d.error.reintentarDespuesMs;
      return r;
    }
    const { altas, errores, siguiente } = pagina.data;
    // La reserva de escritura va desde el principio: el servidor puede estar escribiendo a la vez.
    const guardar = db.transaction(() =>
      comparar ? (apuntarComparadas(db, altas), []) : aplicarPagina(db, { altas, bajas: [] }),
    );
    out.cambiadas.push(...guardar.immediate());
    out.paginas += 1;
    out.entradas += altas.length + errores;
    out.errores += errores;
    const fechas = altas.map((l) => Date.parse(l.actualizada_en));
    r.reciente = Math.max(r.reciente, ...fechas);
    r.antigua = Math.min(r.antigua, ...fechas);
    // Con las fechas en orden basta una entrada anterior al corte; si no, la página entera.
    const enOrden = fechas.every((f, i) => i === 0 || f <= fechas[i - 1]!);
    if (!siguiente || (fechas.length && (enOrden ? Math.min(...fechas) : Math.max(...fechas)) < corte))
      return { ...r, completo: true };
    url = siguiente;
  }
  out.error = 'recorrido_sin_fin: El feed no termina.';
  return r;
}

const iso = (ms: number) => new Date(ms).toISOString();

export async function sincronizarMadrid(db: Db, o: Opciones): Promise<ResultadoSync> {
  const descargar = o.descargar ?? descargarMadrid;
  const pausa = o.pausaMs ?? PAUSA_MS;
  const pedir: DescargarMadrid = async (url) => {
    if (pausa && url !== FEED) await esperar(pausa);
    return descargar(url);
  };
  const out: ResultadoSync = { cambiadas: [], paginas: 0, entradas: 0, errores: 0, error: null };
  const previo = syncEstado(db, 'madrid');
  // Lo que solo se comparó no está guardado: al activar la fuente se lee otra vez la ventana entera.
  const porGuardar =
    !o.comparar && db.prepare("SELECT 1 FROM fuentes_comparadas WHERE fuente = 'madrid' LIMIT 1").get() !== undefined;
  const corte = previo.hasta && !porGuardar ? Date.parse(previo.hasta) - MARGEN_MS : -Infinity;

  const { reciente, antigua, completo } = await recorrer(db, corte, o.comparar, pedir, out);
  if (completo && out.errores > out.entradas * MAX_ILEGIBLES)
    out.error = `entradas_ilegibles: ${out.errores} de ${out.entradas}.`;

  const cuando = iso((o.ahora ?? Date.now)());
  const estado = {
    ...previo,
    entradas: previo.entradas + out.entradas,
    ultimo_error: out.error,
    ultima_vuelta: cuando,
  };
  if (out.error) {
    guardarSyncEstado(db, estado);
    return out;
  }
  const hueco = Number.isFinite(corte) && antigua > corte;
  if (hueco) log.warn('el feed ya no llega hasta lo último leído', { hasta: previo.hasta, desde: iso(antigua) });
  const hasta = previo.hasta && Date.parse(previo.hasta) >= reciente ? previo.hasta : iso(reciente);
  db.transaction(() => {
    guardarSyncEstado(db, {
      ...estado,
      hasta,
      hasta_observado: hasta,
      // Tras un hueco, o sin marca de la que partir, solo se responde de lo que se acaba de leer.
      cobertura_desde: hueco || !Number.isFinite(corte) ? iso(antigua) : previo.cobertura_desde,
      ultima_consulta_exitosa: cuando,
    });
    if (porGuardar) db.prepare("DELETE FROM fuentes_comparadas WHERE fuente = 'madrid'").run();
  }).immediate();
  return out;
}
