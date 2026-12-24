// Recuperación por rangos: una sola pieza por ejecución y como máximo una tanda de Atom de esa pieza.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { USER_AGENT } from '../../nucleo/http.js';
import { fail, ok, type AppError, type Result } from '../../nucleo/result.js';
import { FUENTES, esUrlDePlataforma } from './placsp/fuentes.js';
import { pedirPermitida } from './placsp/descarga.js';
import { MAX_ZIP_RECUPERACION, recorrerAtomsVerificados } from './placsp/zip.js';
import { leerPaginaAtom, instanteAtomValido, idAtomValido, type Borrada } from './placsp/atom.js';
import { mapearEntrada, type LicitacionData } from './placsp/mapper.js';
import {
  porSiAcaso,
  siguientePiezaRecuperacion,
  SIN_MAS_INTENTOS,
  type PiezaPendiente,
} from './recuperacionIntervalos.js';
import { idCanonico, versionConocida } from './observaciones.js';
import { aplicarPagina } from './sincronizar.js';
import { encolarEfectoIngesta } from './efectosIngesta.js';
import { marcarSemanaCoberturaPendiente } from './cobertura.js';
import type { Db } from './store.js';

const DIA_MS = 86_400_000;
// Unos tres días de reintentos: de sobra para una caída de la PLACSP. Un ZIP de cientos de MB no se baja cada día sin fin
// si nadie lo ha pedido.
const MAX_INTENTOS_POR_SI_ACASO = 10;
const TIMEOUT_MS = 4 * 60 * 60_000;
// El avance se apunta cada 8 MB o, con la línea lenta, cada 15 s: su hora dice si la descarga sigue viva.
const AVISO_BYTES = 8 * 1024 * 1024;
const AVISO_MS = 15_000;
const MAX_TEMPORALES = 2 * MAX_ZIP_RECUPERACION;
const RESERVA_DISCO = 512 * 1024 * 1024;
const MAX_FECHA_MS = Date.parse('9999-12-31T23:59:59.999Z');
type ErrorDescarga = AppError & { retryAfter?: number };
type ResDescarga = { data: { bytes: number }; error: null } | { data: null; error: ErrorDescarga };
export type DescargarZipRecuperacion = (
  url: string,
  destino: string,
  progreso: (bytes: number, total: number | null) => void,
) => Promise<ResDescarga>;

function reintentarDespues(res: Response): number | undefined {
  const raw = res.headers.get('retry-after');
  if (!raw) return undefined;
  const ms = /^\d+$/.test(raw) ? Number(raw) * 1000 : Date.parse(raw) - Date.now();
  return Number.isFinite(ms) && ms > 0 && ms < 8e15 ? ms : undefined;
}

/** Lo que pesará el archivo según el servidor. Con `content-encoding` la cabecera mide lo comprimido, no el archivo. */
function tamanoAnunciado(res: Response): number | null {
  const bytes = Number(res.headers.get('content-length'));
  return Number.isSafeInteger(bytes) && bytes > 0 && !res.headers.get('content-encoding') ? bytes : null;
}

const descargarZip: DescargarZipRecuperacion = async (url, destino, progreso) => {
  const base = new URL(url);
  const permitir = (u: string) => {
    if (!esUrlDePlataforma(u)) return false;
    const parsed = new URL(u);
    return (
      parsed.pathname === base.pathname &&
      !parsed.username &&
      !parsed.password &&
      !parsed.port &&
      !parsed.search &&
      !parsed.hash
    );
  };
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const r = await pedirPermitida(
    url,
    {
      headers: { 'User-Agent': USER_AGENT },
      signal,
    },
    permitir,
  );
  if (r.error) return fail<{ bytes: number }>('placsp_inalcanzable', 'No se pudo conectar con la fuente.');
  const res = r.data;
  try {
    if (res.status !== 200 || !res.body) {
      await res.body?.cancel();
      return {
        data: null,
        error: {
          code: `placsp_http_${res.status}`,
          message: 'El archivo no está disponible.',
          retryAfter: reintentarDespues(res),
        },
      };
    }
    if (!/zip|octet-stream/i.test(res.headers.get('content-type') ?? '')) {
      await res.body.cancel();
      return fail<{ bytes: number }>('placsp_sin_zip', 'El proveedor no devolvió un ZIP.');
    }
    const anunciado = res.headers.get('content-length');
    if (anunciado !== null && Number(anunciado) > MAX_ZIP_RECUPERACION) {
      await res.body.cancel();
      return fail<{ bytes: number }>('demasiado_grande', 'El ZIP supera el límite de recuperación.');
    }
    const total = tamanoAnunciado(res);
    let bytes = 0;
    let avisado = 0;
    let avisadoMs = 0;
    const contar = new Transform({
      transform(trozo: Buffer, _codificacion, done) {
        bytes += trozo.length;
        if (bytes > MAX_ZIP_RECUPERACION) return done(new Error('ZIP demasiado grande.'));
        const ahora = Date.now();
        if (bytes - avisado >= AVISO_BYTES || ahora - avisadoMs >= AVISO_MS) {
          avisado = bytes;
          avisadoMs = ahora;
          try {
            progreso(bytes, total);
          } catch {
            // El avance es informativo, y cortar aquí obliga a bajar el ZIP desde el principio. Si la base falla de
            // verdad, lo dirá la escritura del final.
          }
        }
        done(null, trozo);
      },
    });
    await pipeline(
      Readable.fromWeb(res.body as WebReadableStream<Uint8Array>),
      contar,
      fs.createWriteStream(destino, { flags: 'wx' }),
      { signal },
    );
    // Los ZIP recuperados son bytes de archivo; si el servidor anuncia una longitud debe coincidir.
    if (anunciado !== null && !res.headers.get('content-encoding') && Number(anunciado) !== bytes)
      return fail<{ bytes: number }>('zip_ilegible', 'La descarga no está completa.');
    return ok<{ bytes: number }>({ bytes });
  } catch {
    return fail<{ bytes: number }>('placsp_inalcanzable', 'No se pudo descargar el ZIP dentro de los límites.');
  }
};

type Opciones = { dataDir: string; hoy?: Date; descargar?: DescargarZipRecuperacion; maxAtoms?: number };

function rutaZip(dir: string, p: PiezaPendiente): string {
  const temporal = path.join(dir, 'recuperacion-tmp');
  fs.mkdirSync(temporal, { recursive: true, mode: 0o700 });
  if (fs.lstatSync(temporal).isSymbolicLink() || !Number.isSafeInteger(p.intervalo) || !/^\d{4}(-\d{2})?$/.test(p.mes))
    throw new Error('Temporal no válido.');
  return path.join(temporal, `${p.intervalo}-${p.mes}.zip`);
}

/** Un único worker posee este directorio. No se toca ningún archivo ajeno a sus nombres. */
export function limpiarTemporalesRecuperacion(db: Db, dataDir: string): number {
  const dir = path.join(dataDir, 'recuperacion-tmp');
  if (!fs.existsSync(dir)) return 0;
  const info = fs.lstatSync(dir);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Temporal no válido.');
  const existe = db.prepare(`SELECT 1 FROM recuperacion_piezas
    WHERE intervalo=? AND mes=? AND huella_zip IS NOT NULL AND estado IN ('procesando','error')`);
  let bytes = 0;
  for (const nombre of fs.readdirSync(dir)) {
    const m = /^([1-9]\d*)-(\d{4}(?:-\d{2})?)\.zip(\.part)?$/.exec(nombre);
    if (!m || !Number.isSafeInteger(Number(m[1]))) continue;
    const ruta = path.join(dir, nombre);
    const s = fs.lstatSync(ruta);
    // No seguir enlaces ni borrar directorios. Los .part no son reanudables.
    if (s.isSymbolicLink() || (s.isFile() && (m[3] || !existe.get(Number(m[1]), m[2]))))
      fs.rmSync(ruta, { force: true });
    else if (s.isFile()) bytes += s.size;
  }
  return bytes;
}

function espacioDisponible(db: Db, dir: string): boolean {
  const retenidos = limpiarTemporalesRecuperacion(db, dir);
  if (retenidos + MAX_ZIP_RECUPERACION > MAX_TEMPORALES) return false;
  const disco = fs.statfsSync(path.join(dir, 'recuperacion-tmp'), { bigint: true });
  return disco.bavail * disco.bsize >= BigInt(MAX_ZIP_RECUPERACION + RESERVA_DISCO);
}

function urlPieza(p: PiezaPendiente): string {
  const fuente = FUENTES[p.fuente];
  const anio = Number(p.mes.slice(0, 4));
  return p.mes.length === 4 ? fuente.zipAnual(anio) : fuente.zipMensual(anio, Number(p.mes.slice(5)));
}

function regular(ruta: string): fs.Stats | null {
  if (!fs.existsSync(ruta)) return null;
  const s = fs.lstatSync(ruta);
  return s.isFile() && !s.isSymbolicLink() && s.size > 0 && s.size <= MAX_ZIP_RECUPERACION ? s : null;
}

async function huella(ruta: string): Promise<string> {
  const s = regular(ruta);
  if (!s) throw new Error('ZIP no válido.');
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const trozo of fs.createReadStream(ruta)) {
    bytes += (trozo as Buffer).length;
    if (bytes > MAX_ZIP_RECUPERACION) throw new Error('ZIP demasiado grande.');
    hash.update(trozo as Buffer);
  }
  if (bytes !== s.size) throw new Error('ZIP incompleto.');
  return hash.digest('hex');
}

const clave = (p: PiezaPendiente) => [p.intervalo, p.mes];

function completarFallo(
  db: Db,
  p: PiezaPendiente,
  hoy: Date,
  error: ErrorDescarga,
  ruta: string,
  conservar: boolean,
): void {
  // Nunca se guardan respuestas remotas, URLs ni mensajes internos en el estado administrativo.
  const codigo = /^placsp_http_[1-5]\d\d$/.test(error.code) ? error.code : null;
  const mensajes: Record<string, string> = {
    placsp_sin_zip: 'El proveedor no tiene el ZIP disponible.',
    zip_ilegible: 'El ZIP está incompleto, dañado o excede los límites.',
    demasiado_grande: 'El ZIP excede el presupuesto de recuperación.',
    espacio_insuficiente: 'No hay espacio suficiente para otra descarga de recuperación.',
    recuperacion_procesado: 'No se pudo confirmar el Atom en la base.',
    entradas_rechazadas: 'Hay entradas o bajas no válidas en el archivo.',
  };
  const mensaje = codigo
    ? `Archivo no disponible (HTTP ${codigo.slice(-3)}).`
    : Object.hasOwn(mensajes, error.code)
      ? mensajes[error.code]
      : 'No se pudo procesar el archivo de recuperación.';
  // Con entradas rechazadas el archivo ya se ha leído entero y lo válido está guardado: bajarlo otra vez no aporta nada.
  const dejarlo =
    porSiAcaso(p.motivo) && (error.code === 'entradas_rechazadas' || p.intentos + 1 >= MAX_INTENTOS_POR_SI_ACASO);
  const demora = Math.max(Math.min(DIA_MS, 15 * 60_000 * 2 ** Math.min(p.intentos, 7)), error.retryAfter ?? 0);
  db.prepare(
    `UPDATE recuperacion_piezas SET estado='error', intentos=intentos+1, error=?,
     actualizado_en=?, proximo_intento=?, huella_zip=CASE WHEN ? THEN huella_zip ELSE NULL END,
     descargado_en=CASE WHEN ? THEN descargado_en ELSE NULL END WHERE intervalo=? AND mes=?`,
  ).run(
    mensaje,
    hoy.toISOString(),
    dejarlo ? SIN_MAS_INTENTOS : new Date(Math.min(MAX_FECHA_MS, hoy.getTime() + demora)).toISOString(),
    Number(conservar),
    Number(conservar),
    ...clave(p),
  );
  fs.rmSync(`${ruta}.part`, { force: true });
  if (!conservar) fs.rmSync(ruta, { force: true });
}

async function obtenerArchivo(db: Db, p: PiezaPendiente, ruta: string, o: Opciones, hoy: Date): Promise<ResDescarga> {
  if (p.huella_zip && regular(ruta)) {
    // Reclamar la pieza antes del await: una repetición manual no invalida el checkpoint en uso.
    db.prepare(
      `UPDATE recuperacion_piezas SET estado='procesando', actualizado_en=?
      WHERE intervalo=? AND mes=?`,
    ).run(hoy.toISOString(), ...clave(p));
    if ((await huella(ruta)) === p.huella_zip) return ok<{ bytes: number }>({ bytes: p.bytes });
  }
  // Una copia desaparecida, cambiada o de una pasada anterior no comparte checkpoint ni contadores.
  fs.rmSync(ruta, { force: true });
  fs.rmSync(`${ruta}.part`, { force: true });
  db.prepare(
    `UPDATE recuperacion_piezas SET estado='descargando', atoms_hechos=0, entradas=0, guardadas=0,
     bajas=0, errores=0, bytes=0, bytes_total=NULL, huella_zip=NULL, descargado_en=NULL, error=NULL,
     actualizado_en=? WHERE intervalo=? AND mes=?`,
  ).run(hoy.toISOString(), ...clave(p));
  if (!espacioDisponible(db, o.dataDir))
    return fail<{ bytes: number }>('espacio_insuficiente', 'No hay espacio para otra descarga.');
  const progreso = db.prepare(
    'UPDATE recuperacion_piezas SET bytes=?, bytes_total=?, actualizado_en=? WHERE intervalo=? AND mes=?',
  );
  const r = await (o.descargar ?? descargarZip)(urlPieza(p), `${ruta}.part`, (bytes, total) =>
    progreso.run(bytes, total, (o.hoy ?? new Date()).toISOString(), ...clave(p)),
  );
  if (r.error) return r;
  const stat = regular(`${ruta}.part`);
  if (!stat || stat.size !== r.data.bytes) return fail<{ bytes: number }>('zip_ilegible', 'Descarga parcial.');
  const hash = await huella(`${ruta}.part`);
  fs.renameSync(`${ruta}.part`, ruta);
  db.prepare(
    `UPDATE recuperacion_piezas SET estado='procesando', huella_zip=?, descargado_en=?, bytes=?,
      actualizado_en=? WHERE intervalo=? AND mes=?`,
  ).run(hash, hoy.toISOString(), stat.size, (o.hoy ?? new Date()).toISOString(), ...clave(p));
  p.atoms_hechos = 0;
  p.descargado_en = hoy.toISOString();
  return r;
}

function prepararAtom(p: PiezaPendiente, xml: string) {
  const altas: LicitacionData[] = [];
  const bajas: Borrada[] = [];
  const dentro = (s: string) => {
    const ms = Date.parse(s);
    return ms >= Date.parse(p.desde) && ms < Date.parse(p.hasta) + DIA_MS;
  };
  const r = leerPaginaAtom(p.fuente, xml);
  if (r.error) return { altas, bajas, errores: 1, entradas: 0 };
  let errores = 0;
  for (const entrada of r.data.entradas) {
    const m = mapearEntrada(p.fuente, entrada);
    if (!m.data || !idAtomValido(p.fuente, m.data.atom_id) || !instanteAtomValido(m.data.actualizada_en)) errores++;
    else if (dentro(m.data.actualizada_en)) altas.push(m.data);
  }
  for (const b of r.data.bajas) if (dentro(b.cuando)) bajas.push(b);
  return { altas, bajas, errores, entradas: r.data.entradas.length };
}

function confirmarAtom(db: Db, p: PiezaPendiente, hoy: Date, xml: string, indice: number): void {
  const preparada = prepararAtom(p, xml);
  db.transaction(() => {
    const consultar = db.prepare('SELECT publicada_en FROM licitaciones WHERE id=?').pluck();
    const previas = new Map<string, string | null>();
    for (const l of preparada.altas) {
      const id = idCanonico(db, l);
      previas.set(id, (consultar.get(id) as string | null) ?? null);
    }
    // Una instantánea no sustituye ninguna versión ya conocida con igual updated:
    // dos copias contradictorias no se pueden ordenar ni deben alternar avisos.
    // Una baja vigente sí conserva su autoridad. También deduplicamos dentro del Atom.
    const vistas = new Map<string, number>();
    const altas = preparada.altas.filter((l) => {
      const previa = vistas.get(l.id) ?? Date.parse(versionConocida(db, l) ?? '');
      const actual = Date.parse(l.actualizada_en);
      if (actual <= previa) return false;
      vistas.set(l.id, actual);
      return true;
    });
    for (const id of aplicarPagina(db, { altas, bajas: preparada.bajas }, 'historico')) {
      if (!previas.has(id)) continue;
      marcarSemanaCoberturaPendiente(db, previas.get(id) ?? null);
      marcarSemanaCoberturaPendiente(db, (consultar.get(id) as string | null) ?? null);
    }
    // Una versión ya presente puede proceder de la ingesta antigua que perdió su prefiltro.
    for (const l of preparada.altas) encolarEfectoIngesta(db, idCanonico(db, l));
    db.prepare(
      `UPDATE recuperacion_piezas SET atoms_hechos=?, entradas=entradas+?, guardadas=guardadas+?,
       bajas=bajas+?, errores=errores+?, estado='procesando', actualizado_en=?,
       proximo_intento=? WHERE intervalo=? AND mes=?`,
    ).run(
      indice + 1,
      preparada.entradas,
      preparada.altas.length,
      preparada.bajas.length,
      preparada.errores,
      hoy.toISOString(),
      hoy.toISOString(),
      ...clave(p),
    );
  }).immediate();
}

function finalizarPieza(db: Db, p: PiezaPendiente, hoy: Date, ruta: string): void {
  const errores = db
    .prepare('SELECT errores FROM recuperacion_piezas WHERE intervalo=? AND mes=?')
    .pluck()
    .get(...clave(p));
  if (errores) {
    completarFallo(db, p, hoy, { code: 'entradas_rechazadas', message: '' }, ruta, false);
    return;
  }
  // Un archivo del mes en curso es mutable. Incluso la revisión cerrada conserva el hueco visible. Un hueco no espera: si
  // hace falta leer el mes otra vez, lo decide la revisión de huecos (huecosIngesta.ts).
  const esperando = p.motivo !== 'hueco' && (p.descargado_en ?? hoy.toISOString()).slice(0, p.mes.length) <= p.mes;
  db.prepare(
    `UPDATE recuperacion_piezas SET estado=?, intentos=0, error=NULL, huella_zip=NULL, descargado_en=NULL,
      actualizado_en=?, proximo_intento=? WHERE intervalo=? AND mes=?`,
  ).run(
    esperando ? 'esperando' : 'parcial',
    hoy.toISOString(),
    new Date(Math.min(MAX_FECHA_MS, hoy.getTime() + DIA_MS)).toISOString(),
    ...clave(p),
  );
  fs.rmSync(ruta, { force: true });
}

/** `terminada`: con esta tanda se ha acabado de leer el archivo de un mes. */
export async function cargarIntervaloPendiente(
  db: Db,
  o: Opciones,
): Promise<Result<{ procesadas: number; terminada: boolean }>> {
  const hoy = o.hoy ?? new Date();
  let p: PiezaPendiente | undefined;
  let ruta: string | undefined;
  try {
    limpiarTemporalesRecuperacion(db, o.dataDir);
    p = siguientePiezaRecuperacion(db, hoy);
    if (!p) return ok({ procesadas: 0, terminada: false });
    let terminada = false;
    ruta = rutaZip(o.dataDir, p);
    const bajada = await obtenerArchivo(db, p, ruta, o, hoy);
    if (bajada.error) completarFallo(db, p, o.hoy ?? new Date(), bajada.error, ruta, false);
    else {
      db.prepare(
        "UPDATE recuperacion_piezas SET estado='procesando', actualizado_en=? WHERE intervalo=? AND mes=?",
      ).run((o.hoy ?? new Date()).toISOString(), ...clave(p));
      const r = await recorrerAtomsVerificados(ruta, p.atoms_hechos, o.maxAtoms ?? 16, (xml, indice) =>
        confirmarAtom(db, p!, o.hoy ?? new Date(), xml, indice),
      );
      if (r.error) completarFallo(db, p, o.hoy ?? new Date(), r.error, ruta, r.error.code === 'recuperacion_procesado');
      else if (r.data.siguiente === r.data.atoms) {
        finalizarPieza(db, p, o.hoy ?? new Date(), ruta);
        terminada = true;
      }
    }
    return ok({ procesadas: 1, terminada });
  } catch {
    try {
      if (p && ruta)
        completarFallo(db, p, o.hoy ?? new Date(), { code: 'recuperacion_fallida', message: '' }, ruta, false);
    } catch {
      /* La base sigue conservando el checkpoint y el scheduler volverá a intentarlo. */
    }
    return fail('recuperacion_fallida', 'No se pudo completar la porción de recuperación.');
  }
}
