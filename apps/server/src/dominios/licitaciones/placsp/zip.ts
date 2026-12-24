// Lectura en streaming de los ZIP del histórico de la PLACSP, archivo a archivo desde el disco.
import fs from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32, createInflateRaw } from 'node:zlib';
import { Unzip, UnzipInflate, type UnzipFile } from 'fflate';
import { errorMessage, fail, ok, type Result } from '../../../nucleo/result.js';

// Cada ZIP trae decenas de .atom de ~15 MB; se descomprime sin tener nunca el ZIP entero en memoria.
// Recibe el XML de cada .atom con su posición (0, 1, …) dentro del ZIP.
export type AlAtom = (xml: string, indice: number) => void;

type Lectura = { indice: number; fallo: string | null };

function unir(trozos: Uint8Array[]): Uint8Array {
  const total = trozos.reduce((n, t) => n + t.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const t of trozos) {
    out.set(t, pos);
    pos += t.length;
  }
  return out;
}

// Un archivo que no se arranca deja sus datos comprimidos en memoria dentro de fflate:
// los que se saltan también se arrancan, y lo descomprimido se tira.
function leerArchivo(file: UnzipFile, saltar: boolean, alTerminar: (xml: string) => void, estado: Lectura): void {
  const trozos: Uint8Array[] = [];
  file.ondata = (err, dato, final) => {
    if (err) {
      estado.fallo = err.message;
      return;
    }
    if (saltar) return;
    trozos.push(dato);
    if (final) alTerminar(new TextDecoder('utf-8').decode(unir(trozos)));
  };
  file.start();
}

function crearUnzip(saltar: number, alAtom: AlAtom, estado: Lectura): Unzip {
  const unzip = new Unzip((file) => {
    if (!file.name.toLowerCase().endsWith('.atom')) {
      leerArchivo(file, true, () => {}, estado);
      return;
    }
    const indice = estado.indice++;
    leerArchivo(
      file,
      indice < saltar,
      (xml) => {
        try {
          alAtom(xml, indice);
        } catch (err) {
          estado.fallo = errorMessage(err);
        }
      },
      estado,
    );
  });
  unzip.register(UnzipInflate);
  return unzip;
}

/**
 * Recorre los .atom de un ZIP en disco, en el orden en que están, y salta los
 * `saltar` primeros (ya procesados en una vuelta anterior). Devuelve cuántos hay.
 */
export async function recorrerAtoms(ruta: string, saltar: number, alAtom: AlAtom): Promise<Result<{ atoms: number }>> {
  const estado: Lectura = { indice: 0, fallo: null };
  const unzip = crearUnzip(saltar, alAtom, estado);
  try {
    for await (const trozo of fs.createReadStream(ruta, { highWaterMark: 1 << 20 })) {
      unzip.push(trozo as Buffer);
      if (estado.fallo) break;
    }
    if (!estado.fallo) unzip.push(new Uint8Array(0), true);
  } catch (err) {
    return fail('zip_ilegible', errorMessage(err));
  }
  if (estado.fallo) return fail('zip_ilegible', estado.fallo);
  // fflate no se queja de un archivo que no es ZIP: simplemente no encuentra nada.
  if (estado.indice === 0) return fail('zip_ilegible', 'El archivo no es un ZIP de la PLACSP o no trae ningún .atom.');
  return ok({ atoms: estado.indice });
}

// Para recuperar intervalos no basta haber encontrado alguna entrada local: un ZIP parcial
// puede contener varias entradas válidas y carecer del directorio central y del cierre.
// Se verifica el directorio, se leen por streaming los Atom de esta porción y se comprueba su CRC.
export const MAX_ZIP_RECUPERACION = 1024 * 1024 * 1024;
const MAX_ATOM = 32 * 1024 * 1024;
const MAX_TOTAL = 8 * MAX_ZIP_RECUPERACION;
const MAX_ARCHIVOS = 4096;
const MAX_DIRECTORIO = 4 * 1024 * 1024;
const MAX_TIEMPO = 10 * 60_000;

type Miembro = {
  nombre: Buffer;
  inicio: number;
  comprimido: number;
  talla: number;
  crc: number;
  metodo: number;
  flags: number;
  datos: number;
};

function exigir(valor: unknown): asserts valor {
  if (!valor) throw new Error('ZIP fuera de los límites o directorio no válido.');
}

async function leerExacto(f: FileHandle, posicion: number, talla: number): Promise<Buffer> {
  const b = Buffer.alloc(talla);
  let leidos = 0;
  while (leidos < talla) {
    const r = await f.read(b, leidos, talla - leidos, posicion + leidos);
    exigir(r.bytesRead > 0);
    leidos += r.bytesRead;
  }
  return b;
}

async function directorio(f: FileHandle): Promise<Miembro[]> {
  const { size, isFile } = await f.stat().then((s) => ({ size: s.size, isFile: s.isFile() }));
  exigir(isFile && size >= 22 && size <= MAX_ZIP_RECUPERACION);
  const cola = await leerExacto(f, Math.max(0, size - 65_557), Math.min(size, 65_557));
  let fin = -1;
  for (let i = cola.length - 22; i >= 0; i--) {
    if (cola.readUInt32LE(i) === 0x06054b50 && i + 22 + cola.readUInt16LE(i + 20) === cola.length) {
      fin = i;
      break;
    }
  }
  exigir(fin >= 0);
  const total = cola.readUInt16LE(fin + 10);
  const longitud = cola.readUInt32LE(fin + 12);
  const posicion = cola.readUInt32LE(fin + 16);
  // Solo ZIP de un volumen y tamaños ZIP32, dentro del presupuesto de recuperación.
  exigir(cola.readUInt16LE(fin + 4) === 0 && cola.readUInt16LE(fin + 6) === 0);
  exigir(total > 0 && total <= MAX_ARCHIVOS && cola.readUInt16LE(fin + 8) === total);
  exigir(longitud <= MAX_DIRECTORIO && posicion + longitud === size - cola.length + fin);
  const central = await leerExacto(f, posicion, longitud);
  const miembros: Miembro[] = [];
  const nombres = new Set<string>();
  let i = 0;
  let suma = 0;
  for (let n = 0; n < total; n++) {
    exigir(i + 46 <= central.length && central.readUInt32LE(i) === 0x02014b50);
    const nombreLen = central.readUInt16LE(i + 28);
    const siguiente = i + 46 + nombreLen + central.readUInt16LE(i + 30) + central.readUInt16LE(i + 32);
    exigir(nombreLen > 0 && siguiente <= central.length && central.readUInt16LE(i + 34) === 0);
    const m: Miembro = {
      nombre: central.subarray(i + 46, i + 46 + nombreLen),
      inicio: central.readUInt32LE(i + 42),
      comprimido: central.readUInt32LE(i + 20),
      talla: central.readUInt32LE(i + 24),
      crc: central.readUInt32LE(i + 16),
      metodo: central.readUInt16LE(i + 10),
      flags: central.readUInt16LE(i + 8),
      datos: 0,
    };
    exigir((m.flags & 0x2041) === 0 && (m.metodo === 0 || m.metodo === 8));
    exigir(m.metodo !== 0 || m.comprimido === m.talla);
    exigir(m.inicio + 30 <= posicion && m.comprimido <= MAX_ZIP_RECUPERACION && m.talla <= MAX_ATOM);
    const clave = m.nombre.toString('hex');
    exigir(!nombres.has(clave));
    nombres.add(clave);
    suma += m.talla;
    exigir(suma <= MAX_TOTAL);
    miembros.push(m);
    i = siguiente;
  }
  exigir(i === central.length);
  miembros.sort((a, b) => a.inicio - b.inicio);
  for (let n = 0; n < miembros.length; n++) {
    const m = miembros[n]!;
    const local = await leerExacto(f, m.inicio, 30);
    exigir(
      local.readUInt32LE(0) === 0x04034b50 && local.readUInt16LE(6) === m.flags && local.readUInt16LE(8) === m.metodo,
    );
    exigir(local.readUInt16LE(26) === m.nombre.length);
    exigir((await leerExacto(f, m.inicio + 30, m.nombre.length)).equals(m.nombre));
    m.datos = m.inicio + 30 + m.nombre.length + local.readUInt16LE(28);
    const finDatos = m.datos + m.comprimido;
    const limite = miembros[n + 1]?.inicio ?? posicion;
    exigir(finDatos <= limite);
    if (!(m.flags & 8))
      exigir(
        local.readUInt32LE(14) === m.crc &&
          local.readUInt32LE(18) === m.comprimido &&
          local.readUInt32LE(22) === m.talla,
      );
    else {
      // Un descriptor de datos puede incluir o no su firma de cuatro bytes.
      exigir(finDatos + 12 <= limite);
      const d = await leerExacto(f, finDatos, Math.min(16, limite - finDatos));
      const coincide = (offset: number) =>
        d.readUInt32LE(offset) === m.crc &&
        d.readUInt32LE(offset + 4) === m.comprimido &&
        d.readUInt32LE(offset + 8) === m.talla;
      exigir(coincide(0) || (d.length >= 16 && d.readUInt32LE(0) === 0x08074b50 && coincide(4)));
    }
  }
  return miembros;
}

async function leerAtomVerificado(f: FileHandle, m: Miembro, signal: AbortSignal): Promise<string> {
  exigir(m.comprimido > 0);
  let bytes = 0;
  let crc = 0;
  const trozos: Buffer[] = [];
  const destino = new Writable({
    write(trozo: Buffer, _codificacion, done) {
      bytes += trozo.length;
      if (bytes > m.talla || bytes > MAX_ATOM) return done(new Error('Atom demasiado grande.'));
      crc = crc32(trozo, crc);
      trozos.push(trozo);
      done();
    },
  });
  const entrada = f.createReadStream({ start: m.datos, end: m.datos + m.comprimido - 1, autoClose: false });
  if (m.metodo === 0) await pipeline(entrada, destino, { signal });
  else {
    const inflador = createInflateRaw();
    await pipeline(entrada, inflador, destino, { signal });
    exigir(inflador.bytesWritten === m.comprimido);
  }
  exigir(bytes === m.talla && crc === m.crc);
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(trozos));
}

export async function recorrerAtomsVerificados(
  ruta: string,
  saltar: number,
  maxAtoms: number,
  alAtom: AlAtom,
): Promise<Result<{ atoms: number; siguiente: number }>> {
  let f: FileHandle | undefined;
  try {
    f = await fs.promises.open(ruta, 'r');
    const miembros = (await directorio(f)).filter((m) => m.nombre.toString('utf8').toLowerCase().endsWith('.atom'));
    exigir(
      miembros.length > 0 &&
        saltar >= 0 &&
        saltar <= miembros.length &&
        Number.isInteger(saltar) &&
        Number.isInteger(maxAtoms) &&
        maxAtoms > 0 &&
        maxAtoms <= 16,
    );
    const siguiente = Math.min(saltar + maxAtoms, miembros.length);
    const signal = AbortSignal.timeout(MAX_TIEMPO);
    for (let i = saltar; i < siguiente; i++) {
      const xml = await leerAtomVerificado(f, miembros[i]!, signal);
      signal.throwIfAborted();
      try {
        alAtom(xml, i);
      } catch {
        return fail('recuperacion_procesado', 'No se pudo confirmar el Atom en la base.');
      }
    }
    return ok({ atoms: miembros.length, siguiente });
  } catch {
    return fail('zip_ilegible', 'El ZIP está incompleto, dañado o excede los límites de recuperación.');
  } finally {
    await f?.close();
  }
}
