// Hilo de ingesta de licitaciones: sincroniza las fuentes, pasa el prefiltro a lo nuevo y cuenta su estado.
import { parentPort, workerData } from 'node:worker_threads';
import { setImmediate } from 'node:timers/promises';
import { FUENTES, type FuenteId } from './placsp/fuentes.js';
import { abrirLicitaciones, contarLicitaciones, guardarSyncEstado, syncEstado } from './store.js';
import { clavesRepetidas, rellenarClaves } from './claves.js';
import { abrirNucleo } from '../../nucleo/db.js';
import { conRelevo, sincronizarFuente, type ResultadoSync } from './sincronizar.js';
import { sincronizarBoe } from './boe/sincronizar.js';
import { sincronizarMadrid } from './madrid/sincronizar.js';
import { sincronizarCataluna } from './cataluna/sincronizar.js';
import { sincronizarEuskadi } from './euskadi/sincronizar.js';
import { RITMOS, type FuenteActiva } from './fuentes.js';
import { prefiltrar, reevaluarCandidatas, reprocesarLotes } from './prefiltro.js';
import { aplicarEfectosIngesta, causaFalloPrefiltro } from './efectosIngesta.js';
import { cargarHistorico } from './historicoCarga.js';
import { siguienteHistorico } from './historico.js';
import { registrarBloqueo, hayRecuperacionPendiente } from './recuperacionIntervalos.js';
import { revisarHuecos } from './huecosIngesta.js';
import { cargarIntervaloPendiente, limpiarTemporalesRecuperacion } from './recuperacionCarga.js';
import { PlanificadorIngesta, agendaSqlite } from './planificadorIngesta.js';
import { horaLocalEspana } from '../../nucleo/fechas.js';
import { logger } from '../../nucleo/log.js';
import type { DatosIngesta, DesdeIngesta, EstadoIngesta, HaciaIngesta, ResumenVuelta } from './protocolo.js';

// Corre cada N minutos. Parsear páginas de 13 MB no debe frenar al servidor, por eso va aparte.
const datos = workerData as DatosIngesta;
// nucleo.db se crea antes de adjuntarla a licitaciones.db.
abrirNucleo(datos.dataDir).close();
const db = abrirLicitaciones(datos.dataDir);
const ultimas: Partial<Record<FuenteActiva, ResumenVuelta>> = {};
const PLAZO_VUELTA_MS = 10 * 60_000;
const DE_PLACSP = Object.keys(FUENTES) as FuenteId[];
const huecosRevisados = new Map<FuenteId, string>();
let archivosEnCurso = false;
let archivosSolicitados = false;
let temporizadorArchivos: ReturnType<typeof setTimeout> | null = null;
let despacho: Promise<void> | null = null;
let repetirDespacho = false;
const log = logger('licitaciones.historico');
const logIngesta = logger('licitaciones');
try {
  limpiarTemporalesRecuperacion(db, datos.dataDir);
} catch {
  log.error('no se pudieron limpiar los temporales de recuperación');
}

try {
  rellenarClaves(db);
  for (const r of clavesRepetidas(db)) logIngesta.warn('licitaciones distintas con la misma clave de origen', r);
} catch {
  logIngesta.error('no se pudieron revisar las claves de origen');
}

function post(msg: DesdeIngesta): void {
  parentPort?.postMessage(msg);
}

function estado(): EstadoIngesta {
  const fuentes = Object.fromEntries(
    datos.fuentes.map((f) => [f, { ...syncEstado(db, f), ultima: ultimas[f] ?? null }]),
  );
  const planificacion = planificador.estado();
  const activa = datos.fuentes.find((f) => planificacion[f]?.en_curso);
  return {
    fase: activa ? `sincronizando ${activa}` : 'esperando',
    fuentes,
    contadores: contarLicitaciones(db),
    planificacion,
  };
}

function publicarEstado(): void {
  try {
    post({ type: 'estado', estado: estado() });
  } catch {
    logIngesta.error('no se pudo leer el estado de ingesta');
  }
}

async function despacharPendientes(): Promise<void> {
  let candidatas = 0;
  let omitidas = 0;
  for (;;) {
    const r = aplicarEfectosIngesta(db, Date.now(), omitidas);
    if (r.error) {
      logIngesta.error('prefiltro y revisión de lotes pendientes de reintento', { error: r.error.message });
      break;
    }
    candidatas += r.data.candidatas;
    if (r.data.fallo) {
      // Siguen al principio de la cola y solo se omiten hasta el próximo despacho.
      omitidas += r.data.fallo.cantidad;
      logIngesta.error('tanda de prefiltro con pendientes de reintento', r.data.fallo);
    }
    if (!r.data.quedan) break;
    await setImmediate();
  }
  // El servidor también consulta las candidatas sin lote cada minuto si se pierde el mensaje.
  if (candidatas > 0) post({ type: 'candidatas', nuevas: candidatas });
}

// La agenda de cada fuente y los ZIP comparten una sola ejecución de la cola durable.
function solicitarDespacho(): Promise<void> {
  repetirDespacho = true;
  despacho ??= (async () => {
    do {
      repetirDespacho = false;
      await despacharPendientes();
    } while (repetirDespacho);
  })().finally(() => {
    despacho = null;
  });
  return despacho;
}

function registrarIntervalo(f: FuenteId): boolean {
  const r = registrarBloqueo(db, f);
  if (r.error) {
    logIngesta.error('no se pudo registrar el intervalo de ingesta');
    return false;
  }
  if (r.data.pedidos > 0) lanzarArchivos();
  return true;
}

async function vueltaPlacsp(f: FuenteId): Promise<ResultadoSync> {
  const bloqueada = syncEstado(db, f).recuperacion?.estado === 'bloqueada';
  const reintentarBloqueo = bloqueada && registrarIntervalo(f);
  // Si registrar el hueco falla no se desbloquea en silencio; el feed se intentará de nuevo.
  const r = await sincronizarFuente(db, FUENTES[f], datos.maxPaginas, undefined, {
    plazoMs: PLAZO_VUELTA_MS,
    reintentarBloqueo,
    observarBloqueo: bloqueada && !reintentarBloqueo,
  });
  if (syncEstado(db, f).recuperacion?.estado === 'bloqueada') registrarIntervalo(f);
  return r;
}

function sincronizar(f: FuenteActiva): Promise<ResultadoSync> {
  const comparar = datos.comparar.includes(f);
  if (f === 'boe') return sincronizarBoe(db, { comparar });
  if (f === 'madrid') return conRelevo(db, f, () => sincronizarMadrid(db, { comparar }));
  if (f === 'cataluna') return conRelevo(db, f, () => sincronizarCataluna(db, { comparar }));
  if (f === 'euskadi') return conRelevo(db, f, () => sincronizarEuskadi(db, { comparar }));
  return vueltaPlacsp(f);
}

async function vueltaFuente(f: FuenteActiva): Promise<ResultadoSync> {
  let r: ResultadoSync = { cambiadas: [], paginas: 0, entradas: 0, errores: 0, error: null };
  try {
    r = await sincronizar(f);
  } catch {
    r.error = 'Fallo de ingesta de la fuente.';
    logIngesta.error('vuelta de una fuente fallida', { fuente: f });
    try {
      guardarSyncEstado(db, { ...syncEstado(db, f), ultimo_error: r.error, ultima_vuelta: new Date().toISOString() });
    } catch {
      /* La agenda y el siguiente intento siguen; el disco puede no admitir escrituras. */
    }
  }
  ultimas[f] = {
    en: new Date().toISOString(),
    paginas: r.paginas,
    entradas: r.entradas,
    errores: r.errores,
    cambiadas: r.cambiadas.length,
    error: r.error,
  };
  // Las otras fuentes no esperan esta vuelta ni su red, pero los efectos se despachan en serie.
  await solicitarDespacho();
  return r;
}

const planificador = new PlanificadorIngesta({
  fuentes: datos.fuentes,
  intervaloMs: (f) => (RITMOS[f].minutos ?? datos.syncMinutos) * 60_000,
  ejecutar: vueltaFuente,
  alEstado: publicarEstado,
  persistencia: agendaSqlite(db),
  alFalloAgenda: (fuente) => logIngesta.error('no se pudo persistir la agenda de una fuente', { fuente }),
});

// Un solo trabajo de archivos a la vez. Se prioriza la reconciliación de huecos;
// mientras termina una descarga ya iniciada de histórico, el feed sigue en paralelo.
function lanzarArchivos(ms = 0): void {
  if (temporizadorArchivos) clearTimeout(temporizadorArchivos);
  if (archivosEnCurso) {
    archivosSolicitados = true;
    return;
  }
  temporizadorArchivos = setTimeout(() => {
    void procesarArchivos();
  }, ms);
}

// Cada fuente, una vez al día desde su primera carga, y otra vez al acabar un archivo, que puede haber traído lo que faltaba.
// Si falla no para lo que se esté cargando: se vuelve a mirar al día siguiente.
function vigilarHuecos(): void {
  try {
    revisarHuecosDelDia();
  } catch {
    log.error('no se pudieron revisar los huecos de la ingesta');
  }
}

function revisarHuecosDelDia(): void {
  const hoy = horaLocalEspana().slice(0, 10);
  const fuentes = DE_PLACSP.filter(
    (f) => datos.fuentes.includes(f) && huecosRevisados.get(f) !== hoy && syncEstado(db, f).hasta,
  );
  if (!fuentes.length) return;
  for (const f of fuentes) huecosRevisados.set(f, hoy);
  const r = revisarHuecos(db, fuentes);
  if (r.error) log.warn('huecos de la ingesta sin pedir hasta la próxima revisión', { codigo: r.error.code });
}

async function procesarArchivos(): Promise<void> {
  archivosEnCurso = true;
  archivosSolicitados = false;
  let avance = false;
  try {
    vigilarHuecos();
    if (hayRecuperacionPendiente(db)) {
      const r = await cargarIntervaloPendiente(db, { dataDir: datos.dataDir });
      if (r.error) log.error('recuperación del intervalo fallida');
      else {
        avance = r.data.procesadas > 0;
        if (r.data.terminada) huecosRevisados.clear();
      }
      await solicitarDespacho();
    } else if (siguienteHistorico(db)) {
      const r = await cargarHistorico(db, {
        dataDir: datos.dataDir,
        todo: datos.historicoTodo,
        alCandidatas: (nuevas) => post({ type: 'candidatas', nuevas }),
        // El histórico puede durar días, y sin mirar aquí los huecos nadie los pediría hasta el final.
        ceder: () => {
          vigilarHuecos();
          return hayRecuperacionPendiente(db);
        },
      });
      if (r.error) log.error('carga del histórico fallida');
      else avance = hayRecuperacionPendiente(db);
    }
  } catch {
    log.error('trabajo de archivos interrumpido');
  } finally {
    archivosEnCurso = false;
    lanzarArchivos(archivosSolicitados ? 0 : avance ? 5_000 : 60_000);
  }
}

parentPort?.on('message', (msg: HaciaIngesta) => {
  try {
    if (msg.type === 'sync') {
      if (datos.fuentes.length) planificador.pedir(msg.persistida);
      else void solicitarDespacho().then(publicarEstado);
    }
    if (msg.type === 'historico' || msg.type === 'recuperacion') lanzarArchivos();
    if (msg.type === 'prefiltrar') {
      reevaluarCandidatas(db);
      const nuevas = prefiltrar(db, 'todas');
      publicarEstado();
      if (nuevas > 0) post({ type: 'candidatas', nuevas });
    }
  } catch {
    logIngesta.error('petición de ingesta interrumpida');
  }
});

// Lo guardado con una versión anterior del prefiltro se pone al día antes de la primera
// vuelta; las candidatas nuevas se avisan como las de cualquier vuelta. Si falla, la
// ingesta sigue y cada vuelta recupera el trabajo pendiente de las páginas confirmadas.
try {
  const reprocesadas = reprocesarLotes(db);
  if (reprocesadas > 0) post({ type: 'candidatas', nuevas: reprocesadas });
} catch (err) {
  logIngesta.error('reproceso del prefiltro por lote fallido', { error: causaFalloPrefiltro(err) });
}
// Lo que quedó a medias en el arranque anterior se reanuda solo.
solicitarDespacho()
  .then(() => {
    planificador.iniciar();
    lanzarArchivos();
  })
  .catch(() => {
    post({ type: 'fatal', error: 'Fallo al arrancar la agenda de ingesta.' });
    process.exit(1);
  });
