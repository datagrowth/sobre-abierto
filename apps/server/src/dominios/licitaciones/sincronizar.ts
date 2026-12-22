// Sincronización incremental de una fuente PLACSP: recorre el feed hacia atrás hasta llegar a lo ya visto.
import { createHash } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { idAtomValido, instanteAtomValido, leerPaginaAtom, type Borrada } from './placsp/atom.js';
import { mapearEntrada, type LicitacionData } from './placsp/mapper.js';
import { esUrlDePlataforma, FUENTES, type Fuente } from './placsp/fuentes.js';
import { leerConTope, pedirPermitida, retryAfterMs } from './placsp/descarga.js';
import type { FuenteOriginal } from './fuentes.js';
import { conCopiaPosterior, guardarDeFuente, idCanonico, retirarDeFuente, volverAComponer } from './observaciones.js';
import { paradaDesde } from './relevo.js';
import {
  guardarSyncEstado,
  syncEstado,
  type Db,
  type FilaLicitacion,
  type Origen,
  type SyncEstado,
  type Recuperacion,
} from './store.js';
import { encolarEfectoIngesta } from './efectosIngesta.js';
import { guardarOrganizacion } from '../../nucleo/organizaciones.js';
import { emitir } from '../../nucleo/eventos.js';
import { USER_AGENT } from '../../nucleo/http.js';
import { fail, ok, type AppError, type Result } from '../../nucleo/result.js';

// Parte de la página más nueva y llega a lo ya visto (con una hora de margen). Guarda cada licitación, sus
// adjudicatarios y órganos, y avisa de cambios de estado.
type Pagina = { xml: string; lastModified: string | null };
// null = la página no ha cambiado desde la última vez (304).
type ErrorDescarga = AppError & { reintentarDespuesMs?: number };
type ResultadoDescarga = { data: Pagina | null; error: null } | { data: null; error: ErrorDescarga };
export type Descargar = (url: string, desde: string | null, signal?: AbortSignal) => Promise<ResultadoDescarga>;

const MARGEN_MS = 60 * 60_000;
// Las páginas del feed pesan ~13 MB y el servidor de la PLACSP es lento.
const TIMEOUT_MS = 10 * 60_000;
const MAX_BYTES = 32 * 1024 * 1024;
const MAX_INTENTOS = 3;
const SEGUIDAS = new Set(['nueva', 'en_preparacion', 'presentada']);

function paginaPermitida(fuente: Fuente, raw: string): boolean {
  if (!esUrlDePlataforma(raw) || raw.length > 1024) return false;
  const u = new URL(raw);
  return (
    !u.username &&
    !u.password &&
    !u.port &&
    !u.search &&
    !u.hash &&
    u.href === raw &&
    new URL('.', u).pathname === new URL('.', fuente.feed).pathname &&
    /\/[\w.-]+\.atom$/.test(u.pathname)
  );
}

// Las redirecciones se validan salto a salto (pedirPermitida): el feed no puede llevarnos
// fuera de la PLACSP.
export const descargarPagina: Descargar = async (url, desde, signal) => {
  const fuente = Object.values(FUENTES).find((f) => paginaPermitida(f, url));
  if (!fuente) return fail('url_no_permitida', 'La página está fuera del canal PLACSP.');
  const headers: Record<string, string> = { 'User-Agent': USER_AGENT, Accept: 'application/atom+xml' };
  if (desde) headers['If-Modified-Since'] = desde;
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const r = await pedirPermitida(url, { headers, signal: signal ? AbortSignal.any([signal, timeout]) : timeout }, (u) =>
    paginaPermitida(fuente, u),
  );
  if (r.error) return r;
  const res = r.data;
  try {
    if (res.status === 304) return ok(null);
    if (res.status !== 200) {
      await res.body?.cancel();
      const reintentarDespuesMs = retryAfterMs(res);
      if (reintentarDespuesMs !== undefined)
        return {
          data: null,
          error: {
            code: `placsp_http_${res.status}`,
            message: 'No se recibió la página completa.',
            reintentarDespuesMs,
          },
        };
      return fail(`placsp_http_${res.status}`, 'No se recibió la página completa.');
    }
    const cuerpo = await leerConTope(res, MAX_BYTES);
    if (cuerpo.error) return cuerpo;
    const xml = new TextDecoder('utf-8', { fatal: true }).decode(cuerpo.data);
    const fecha = res.headers.get('last-modified');
    const lastModified =
      fecha && Number.isFinite(Date.parse(fecha)) && new Date(fecha).toUTCString() === fecha ? fecha : null;
    return ok({ xml, lastModified });
  } catch {
    return fail('atom_invalido', 'No se pudo leer el documento Atom en UTF-8.');
  }
};

export function guardarOrganizaciones(db: Db, l: LicitacionData): void {
  if (l.organo.nif)
    guardarOrganizacion(db, {
      nif: l.organo.nif,
      nombre: l.organo.nombre,
      tipo: 'organismo',
      dir3: l.organo.dir3,
      ciudad: l.organo.ciudad,
      cp: l.organo.cp,
      nuts: l.nuts,
    });
  for (const r of l.resultados) {
    if (r.adjudicatario_nif && r.adjudicatario_nombre)
      guardarOrganizacion(db, { nif: r.adjudicatario_nif, nombre: r.adjudicatario_nombre, tipo: 'empresa' });
  }
}

// Una licitación que sigue la empresa y cambia de estado (p. ej. EV → ADJ) es un evento.
function avisarCambio(
  db: Db,
  l: Pick<LicitacionData, 'id' | 'estado' | 'titulo'>,
  estadoPrevio: string | undefined,
): void {
  if (!estadoPrevio || estadoPrevio === l.estado) return;
  const op = db.prepare('SELECT estado FROM oportunidades WHERE licitacion_id = ?').get(l.id) as
    { estado: string } | undefined;
  if (!op || !SEGUIDAS.has(op.estado)) return;
  emitir(db, {
    tipo: 'licitacion.estado',
    dominio: 'licitaciones',
    recurso: l.id,
    datos: { de: estadoPrevio, a: l.estado, titulo: l.titulo },
  });
}

const huella = (xml: string) => createHash('sha256').update(xml).digest('hex');

type Preparada = {
  altas: LicitacionData[];
  bajas: Borrada[];
  masAntigua: number;
  masReciente: string | null;
  errores: number;
  total: number;
  siguiente: string | null;
  rechazos: string[];
  ordenada: boolean;
};

// El mapeo se hace sin retener el candado de escritura. Si falla una entrada, su huella
// permite reconocer el rechazo sin persistir la respuesta ni los datos del contacto.
function prepararPagina(fuente: Fuente, xml: string): Result<Preparada> {
  const r = leerPaginaAtom(fuente.id, xml);
  if (r.error) return r;
  const { bajas, siguiente, entradas } = r.data;
  if (siguiente && !paginaPermitida(fuente, siguiente))
    return fail('url_no_permitida', 'La página siguiente está fuera del canal PLACSP.');
  const altas: LicitacionData[] = [];
  const rechazos: string[] = [];
  for (const entrada of entradas) {
    const m = mapearEntrada(fuente.id, entrada);
    if (!m.data || !idAtomValido(fuente.id, m.data.atom_id) || !instanteAtomValido(m.data.actualizada_en)) {
      const id = entrada.match(/<id>([^<]+)<\/id>/)?.[1]?.trim();
      const fecha = entrada.match(/<updated>([^<]+)<\/updated>/)?.[1]?.trim();
      rechazos.push(
        id && fecha && idAtomValido(fuente.id, id) && instanteAtomValido(fecha)
          ? huella(`${id}|${Date.parse(fecha)}`)
          : huella(entrada),
      );
      continue;
    }
    altas.push(m.data);
  }
  let masReciente: string | null = null;
  // Las bajas pueden venir agrupadas antes de las altas. Una baja antigua aislada no acredita
  // que las altas hayan llegado al corte (ni a la inversa).
  let masAntigua = -Infinity;
  let ordenada = true;
  for (const fechas of [altas.map((l) => l.actualizada_en), bajas.map((b) => b.cuando)]) {
    if (!fechas.length) continue;
    let previa = Infinity;
    let minima = Infinity;
    for (const fecha of fechas) {
      const instante = Date.parse(fecha);
      if (instante > previa) ordenada = false;
      previa = instante;
      minima = Math.min(minima, instante);
      masReciente = masRecienteDe(masReciente, fecha);
    }
    masAntigua = Math.max(masAntigua, minima);
  }
  return ok({
    altas,
    bajas,
    masAntigua,
    masReciente,
    errores: entradas.length - altas.length,
    total: entradas.length,
    siguiente,
    rechazos,
    ordenada,
  });
}

export function aplicarPagina(db: Db, p: Pick<Preparada, 'altas' | 'bajas'>, origen: Origen = 'feed'): string[] {
  const filaDe = db.prepare('SELECT id, estado, titulo, borrada_en FROM licitaciones WHERE id = ?');
  const leer = (id: string) => filaDe.get(id) as Pick<FilaLicitacion, 'id' | 'estado' | 'titulo' | 'borrada_en'>;
  const previos = new Map<string, string | undefined>();
  const guardadas = new Set<string>();
  const cambiadas = new Set<string>();
  for (const l of p.altas) {
    const conocida = idCanonico(db, l);
    if (!previos.has(conocida)) previos.set(conocida, leer(conocida)?.estado);
    const { id, guardado } = guardarDeFuente(db, l, origen);
    if (guardado === 'igual') continue;
    cambiadas.add(id);
    guardadas.add(id);
    guardarOrganizaciones(db, l);
  }
  for (const b of p.bajas) {
    const id = retirarDeFuente(db, b.atomId, b.cuando, b.motivo);
    if (id) cambiadas.add(id);
  }
  for (const id of cambiadas) {
    const final = leer(id);
    if (guardadas.has(id) && !final.borrada_en) avisarCambio(db, final, previos.get(id));
    encolarEfectoIngesta(db, id);
  }
  return [...cambiadas];
}

/** Revisa quién manda en las licitaciones de `fuente` de las que otra ha dicho algo después de `desde`. */
export function recomponerCopias(db: Db, fuente: FuenteOriginal, desde: string): string[] {
  const estadoDe = db.prepare('SELECT id, estado, titulo FROM licitaciones WHERE id = ?');
  const leer = (id: string) => estadoDe.get(id) as Pick<FilaLicitacion, 'id' | 'estado' | 'titulo'>;
  const recomponer = db.transaction(() =>
    conCopiaPosterior(db, fuente, desde).filter((id) => {
      const { estado } = leer(id);
      if (!volverAComponer(db, id)) return false;
      avisarCambio(db, leer(id), estado);
      encolarEfectoIngesta(db, id);
      return true;
    }),
  );
  return recomponer.immediate();
}

/** Una vuelta de una fuente original. Si estaba parada o lo está ahora, revisa quién manda en lo que cambió sin ella. */
export async function conRelevo(
  db: Db,
  fuente: FuenteOriginal,
  vuelta: () => Promise<ResultadoSync>,
): Promise<ResultadoSync> {
  const antes = paradaDesde(db, fuente);
  const r = await vuelta();
  const desde = antes ?? paradaDesde(db, fuente);
  return desde ? { ...r, cambiadas: [...r.cambiadas, ...recomponerCopias(db, fuente, desde)] } : r;
}

export function procesarPagina(db: Db, fuente: Fuente, xml: string) {
  const p = prepararPagina(fuente, xml);
  if (p.error) return { cambiadas: [], masAntigua: Infinity, masReciente: null, errores: 1, total: 0 };
  const { masAntigua, masReciente, errores, total } = p.data;
  const cambiadas = db.transaction(() => aplicarPagina(db, p.data))();
  return { cambiadas, masAntigua, masReciente, errores, total };
}

export type ResultadoSync = {
  cambiadas: string[];
  paginas: number;
  entradas: number;
  errores: number;
  error: string | null;
  reintentarDespuesMs?: number;
};

function masRecienteDe(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(a) >= Date.parse(b) ? a : b;
}

type Enlace = { url: string; huella: string; last_modified: string | null; mas_antigua: number };

// Al revalidar la cabecera sólo se compara el tramo del objetivo fijo. Si la fuente se ha limitado
// a anteponer publicaciones, el enlace sigue siendo válido y se pedirá la nueva cabecera después.
function huellaTramo(p: Preparada, objetivo: string | null): string {
  const limite = objetivo ? Date.parse(objetivo) : Infinity;
  return huella(
    JSON.stringify([
      p.siguiente,
      p.altas.filter((l) => Date.parse(l.actualizada_en) <= limite),
      p.bajas.filter((b) => Date.parse(b.cuando) <= limite),
    ]),
  );
}

function iniciarRecuperacion(s: SyncEstado, fuente: Fuente): Recuperacion {
  const marca = s.hasta ?? s.hasta_heredado;
  // El solape no puede exigir datos anteriores al principio conocido de una primera carga corta.
  const inicio = s.cobertura_desde ? Date.parse(s.cobertura_desde) : -Infinity;
  const corte = marca ? Math.max(Date.parse(marca) - MARGEN_MS, inicio) : -Infinity;
  return {
    desde: Number.isFinite(corte) ? new Date(corte).toISOString() : null,
    objetivo: null,
    siguiente: fuente.feed,
    ultimo_avance: null,
    estado: 'pendiente',
    motivo: null,
    paginas: 0,
    intentos: 0,
    rechazadas: 0,
  };
}

function reiniciarRecorrido(db: Db, fuente: Fuente): void {
  db.prepare('DELETE FROM sync_paginas WHERE fuente = ?').run(fuente.id);
}

// Los fallos de transporte conservan la página a reintentar. Ante un enlace inválido se reconstruye
// el recorrido desde cabecera sin mover el objetivo. Un hueco persistente requiere reconciliación.
function anotarFallo(
  db: Db,
  fuente: Fuente,
  s: SyncEstado,
  trabajo: Recuperacion,
  mensaje: string,
  reiniciar: boolean,
): void {
  s.ultimo_error = mensaje;
  s.ultima_vuelta = new Date().toISOString();
  if (reiniciar || s.recuperacion) {
    if (reiniciar) {
      reiniciarRecorrido(db, fuente);
      trabajo.siguiente = fuente.feed;
      trabajo.intentos++;
      if (trabajo.intentos >= MAX_INTENTOS) trabajo.estado = 'bloqueada';
    }
    trabajo.motivo = mensaje;
    s.recuperacion = trabajo;
  }
  guardarSyncEstado(db, s);
}

function comprobarTramo(
  db: Db,
  fuente: Fuente,
  trabajo: Recuperacion,
  url: string,
  p: Preparada,
  enlace?: Enlace,
  marcaAnterior?: string | null,
): string | null {
  if (p.rechazos.length) return 'La página contiene entradas inválidas.';
  if (!p.ordenada) return 'Las fechas no siguen el orden del feed.';
  if (
    p.siguiente === url ||
    (p.siguiente && db.prepare('SELECT 1 FROM sync_paginas WHERE fuente = ? AND url = ?').get(fuente.id, p.siguiente))
  )
    return 'Ciclo en los enlaces del feed.';
  if (enlace && p.masReciente && Date.parse(p.masReciente) > enlace.mas_antigua)
    return 'El orden de las páginas ha cambiado.';
  const referencia = masRecienteDe(trabajo.objetivo, marcaAnterior ?? null);
  if (!enlace && referencia && p.masReciente && Date.parse(p.masReciente) < Date.parse(referencia))
    return 'La cabecera ya no alcanza el objetivo pendiente.';
  if (!p.siguiente && trabajo.desde && p.masAntigua > Date.parse(trabajo.desde))
    return 'El feed termina antes de alcanzar el corte anterior.';
  return null;
}

function registrarPagina(
  db: Db,
  fuente: Fuente,
  s: SyncEstado,
  trabajo: Recuperacion,
  pagina: Enlace,
  p: Preparada,
  problema: string | null,
  enlace?: Enlace,
): string[] {
  const cambiadas = aplicarPagina(db, p);
  s.ultima_vuelta = new Date().toISOString();
  s.hasta_observado = masRecienteDe(s.hasta_observado, p.masReciente);
  s.entradas += p.total;
  const marcaAnterior = s.hasta ?? s.hasta_heredado;
  if (p.masReciente && (!marcaAnterior || Date.parse(p.masReciente) >= Date.parse(marcaAnterior)))
    trabajo.objetivo ??= p.masReciente;
  // Verificar una página adicional al cruzar el corte antes de confiar en el orden de los enlaces.
  const corte = trabajo.desde ? Date.parse(trabajo.desde) : -Infinity;
  const termina =
    !p.siguiente || (enlace && enlace.mas_antigua < corte && p.masReciente && Date.parse(p.masReciente) < corte);
  if (trabajo.rechazadas || p.errores) {
    const recuperar = db.prepare('DELETE FROM sync_rechazos WHERE fuente = ? AND huella = ?');
    for (const l of p.altas) recuperar.run(fuente.id, huella(`${l.atom_id}|${Date.parse(l.actualizada_en)}`));
    const rechazar = db.prepare('INSERT OR IGNORE INTO sync_rechazos (fuente,huella) VALUES (?,?)');
    for (const h of p.rechazos) rechazar.run(fuente.id, h);
    trabajo.rechazadas = db
      .prepare('SELECT COUNT(*) FROM sync_rechazos WHERE fuente = ?')
      .pluck()
      .get(fuente.id) as number;
    if (termina && trabajo.rechazadas) problema ??= 'Aún faltan entradas rechazadas en una lectura anterior.';
  }
  if (problema) {
    anotarFallo(db, fuente, s, trabajo, problema, true);
    return cambiadas;
  }
  s.ultima_consulta_exitosa = s.ultima_vuelta;
  s.ultimo_error = null;
  trabajo.paginas++;
  trabajo.ultimo_avance = s.ultima_vuelta;
  trabajo.motivo = null;
  trabajo.siguiente = p.siguiente;
  db.prepare(
    'INSERT INTO sync_paginas(fuente,url,huella,last_modified,mas_antigua) VALUES (@fuente,@url,@huella,@last_modified,@mas_antigua)',
  ).run({ fuente: fuente.id, ...pagina });
  // En caso de empate, leer la página siguiente para no perder entradas con la misma hora.
  if (termina) {
    s.hasta = masRecienteDe(s.hasta, trabajo.objetivo);
    s.cobertura_desde ??= trabajo.desde ?? new Date(p.masAntigua).toISOString();
    // Una cabecera posterior al objetivo debe volver a pedirse al terminar este intervalo.
    s.last_modified =
      s.hasta === s.hasta_observado && !trabajo.intentos
        ? (db
            .prepare('SELECT last_modified FROM sync_paginas WHERE fuente = ? AND url = ?')
            .pluck()
            .get(fuente.id, fuente.feed) as string | null)
        : null;
    s.recuperacion = null;
    reiniciarRecorrido(db, fuente);
  } else {
    s.recuperacion = trabajo;
  }
  guardarSyncEstado(db, s);
  return cambiadas;
}

/** Una porción de trabajo. Al reanudar, una consulta de control valida el enlace sin consumir
 * una página nueva del presupuesto: incluso con límite uno se puede continuar. */
export async function sincronizarFuente(
  db: Db,
  fuente: Fuente,
  maxPaginas: number,
  descargar: Descargar = descargarPagina,
  opciones: { plazoMs?: number; signal?: AbortSignal; reintentarBloqueo?: boolean; observarBloqueo?: boolean } = {},
): Promise<ResultadoSync> {
  const s = syncEstado(db, fuente.id);
  const bloqueada = s.recuperacion?.estado === 'bloqueada';
  const trabajo = s.recuperacion ? { ...s.recuperacion } : iniciarRecuperacion(s, fuente);
  const out: ResultadoSync = { cambiadas: [], paginas: 0, entradas: 0, errores: 0, error: null };
  const limite = opciones.plazoMs === undefined ? undefined : AbortSignal.timeout(opciones.plazoMs);
  const signal = limite && opciones.signal ? AbortSignal.any([limite, opciones.signal]) : (limite ?? opciones.signal);
  if (bloqueada && opciones.observarBloqueo) {
    // Sin plaza para registrar el archivo, conservar el bloqueo durable. Observar nuevas
    // publicaciones no demuestra continuidad ni abandona el cursor anterior.
    const motivo = 'Pendiente de registrar el intervalo de recuperación.';
    function resultadoObservado(mensaje: string): ResultadoSync {
      s.ultima_vuelta = new Date().toISOString();
      s.ultimo_error = mensaje;
      guardarSyncEstado(db, s);
      return { ...out, error: mensaje };
    }
    if (signal?.aborted) return resultadoObservado(motivo);
    const r = await descargar(fuente.feed, null, signal);
    if (r.error) {
      if (r.error.reintentarDespuesMs !== undefined) out.reintentarDespuesMs = r.error.reintentarDespuesMs;
      return resultadoObservado(`${motivo} ${r.error.code}: fallo de consulta a PLACSP.`);
    }
    if (!r.data) return resultadoObservado(`${motivo} 304 sin validador confirmado.`);
    const p = prepararPagina(fuente, r.data.xml);
    if (p.error) return resultadoObservado(`${motivo} ${p.error.code}: página no válida.`);
    return db
      .transaction(() => {
        out.cambiadas = aplicarPagina(db, p.data);
        out.paginas = 1;
        out.entradas = p.data.total;
        out.errores = p.data.errores;
        s.entradas += p.data.total;
        s.hasta_observado = masRecienteDe(s.hasta_observado, p.data.masReciente);
        if (!p.data.errores && p.data.ordenada) s.ultima_consulta_exitosa = new Date().toISOString();
        if (p.data.rechazos.length) {
          const insertar = db.prepare('INSERT OR IGNORE INTO sync_rechazos (fuente,huella) VALUES (?,?)');
          for (const h of p.data.rechazos) insertar.run(fuente.id, h);
          trabajo.rechazadas = db
            .prepare('SELECT COUNT(*) FROM sync_rechazos WHERE fuente = ?')
            .pluck()
            .get(fuente.id) as number;
          s.recuperacion = trabajo;
        }
        return resultadoObservado(motivo);
      })
      .immediate();
  }
  if (bloqueada) {
    if (!opciones.reintentarBloqueo) return { ...out, error: trabajo.motivo };
    // Tras guardar el intervalo de investigación, volver a consultar sin eliminar el
    // objetivo, los rechazos ni la marca anterior. Solo una nueva prueba cierra el hueco.
    trabajo.estado = 'pendiente';
    trabajo.siguiente = fuente.feed;
  }
  function fallo(mensaje: string, reiniciar = true): ResultadoSync {
    if (bloqueada && !out.paginas) trabajo.estado = 'bloqueada';
    db.transaction(() => anotarFallo(db, fuente, s, trabajo, mensaje, reiniciar))();
    return { ...out, error: mensaje };
  }
  function errorHttp(error: ErrorDescarga): ResultadoSync {
    if (
      signal?.aborted &&
      out.paginas &&
      error.code === 'placsp_inalcanzable' &&
      error.reintentarDespuesMs === undefined
    )
      return out;
    if (error.reintentarDespuesMs !== undefined) out.reintentarDespuesMs = error.reintentarDespuesMs;
    const expirado = [
      'placsp_http_404',
      'placsp_http_410',
      'url_no_permitida',
      'demasiado_grande',
      'atom_invalido',
    ].includes(error.code);
    return fallo(`${error.code}: caída de la conexión o respuesta no válida de PLACSP.`, expirado);
  }

  let enlace: Enlace | undefined;
  if (trabajo.siguiente !== fuente.feed) {
    enlace = db
      .prepare(
        'SELECT url,huella,last_modified,mas_antigua FROM sync_paginas WHERE fuente = ? ORDER BY rowid DESC LIMIT 1',
      )
      .get(fuente.id) as Enlace | undefined;
    if (!enlace || !paginaPermitida(fuente, enlace.url)) return fallo('Falta la página de enlace.');
    if (signal?.aborted) return out;
    const control = await descargar(enlace.url, enlace.last_modified, signal);
    if (control.error) return errorHttp(control.error);
    if (control.data) {
      const leida = prepararPagina(fuente, control.data.xml);
      if (
        leida.error ||
        leida.data.errores ||
        !leida.data.ordenada ||
        huellaTramo(leida.data, enlace.url === fuente.feed ? trabajo.objetivo : null) !== enlace.huella
      )
        return fallo('Ha cambiado la página de enlace.');
      s.hasta_observado = masRecienteDe(s.hasta_observado, leida.data.masReciente);
    } else if (!enlace.last_modified) return fallo('304 sin validador para la página de enlace.');
  }

  while (out.paginas < maxPaginas && !signal?.aborted) {
    const url = trabajo.siguiente;
    if (!url || !paginaPermitida(fuente, url)) return fallo('Cursor no permitido para esta fuente.');
    const validador = !s.recuperacion && s.hasta ? s.last_modified : null;
    const r = await descargar(url, validador, signal);
    if (r.error) return errorHttp(r.error);
    if (r.data === null) {
      if (!validador) return fallo('304 sin validador confirmado.');
      const ahora = new Date().toISOString();
      guardarSyncEstado(db, { ...s, ultimo_error: null, ultima_vuelta: ahora, ultima_consulta_exitosa: ahora });
      break;
    }
    const leida = prepararPagina(fuente, r.data.xml);
    if (leida.error) return fallo(`${leida.error.code}: ${leida.error.message}`);
    const p = leida.data;
    const problema = comprobarTramo(db, fuente, trabajo, url, p, enlace, s.hasta ?? s.hasta_heredado);
    const pagina = {
      url,
      huella: huellaTramo(p, url === fuente.feed ? trabajo.objetivo : null),
      last_modified: r.data.lastModified,
      mas_antigua: p.masAntigua,
    };
    const cambiadas = db
      .transaction(() => registrarPagina(db, fuente, s, trabajo, pagina, p, problema, enlace))
      .immediate();
    out.cambiadas.push(...cambiadas);
    out.paginas++;
    out.entradas += p.total;
    out.errores += p.errores;
    out.error = s.ultimo_error;
    if (out.error || !s.recuperacion) break;
    enlace = pagina;
    // Ceder turno entre escrituras para que una red de baja latencia tampoco monopolice el hilo.
    await setImmediate();
  }
  return out;
}
