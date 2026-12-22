// Pedir un documento a las fuentes del radar que no son la PLACSP: el BOE y las plataformas autonómicas.
import { USER_AGENT } from '../../nucleo/http.js';
import { ok, type AppError } from '../../nucleo/result.js';
import { leerConTope, pedirPermitida, retryAfterMs } from './placsp/descarga.js';

/** `reintentarDespuesMs`: lo que pide esperar el servidor, si lo dice. */
type ErrorFuente = AppError & { reintentarDespuesMs?: number };
export type RespuestaFuente<T> = { data: T; error: null } | { data: null; error: ErrorFuente };
type Peticion = {
  /** Con lo que empieza el código de error: «boe» da `boe_http_503`. */
  fuente: string;
  accept: string;
  /** Las únicas direcciones a las que se puede ir, también tras una redirección. */
  permitida: (url: string) => boolean;
  /** Solo si ha cambiado desde esta fecha (la `Last-Modified` de la última vez). */
  desde?: string | null;
  /** Si no es UTF-8. */
  codificacion?: 'windows-1252';
};

const MAX_BYTES = 32 * 1024 * 1024;
const TIMEOUT_MS = 60_000;

/** El documento y su fecha, o `texto: null` si no ha cambiado (304). */
export async function descargarDeFuente(
  url: string,
  { fuente, accept, permitida, desde, codificacion }: Peticion,
): Promise<RespuestaFuente<{ texto: string | null; modificado: string | null }>> {
  const headers: Record<string, string> = { 'User-Agent': USER_AGENT, Accept: accept };
  if (desde) headers['If-Modified-Since'] = desde;
  const r = await pedirPermitida(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) }, permitida);
  if (r.error) return r;
  const { status } = r.data;
  const modificado = r.data.headers.get('last-modified');
  if (status !== 200) {
    await r.data.body?.cancel();
    if (status === 304 && desde) return ok({ texto: null, modificado });
    const reintentarDespuesMs = retryAfterMs(r.data);
    const error = { code: `${fuente}_http_${status}`, message: 'La fuente no ha devuelto el documento.' };
    return { data: null, error: reintentarDespuesMs === undefined ? error : { ...error, reintentarDespuesMs } };
  }
  const cuerpo = await leerConTope(r.data, MAX_BYTES);
  return cuerpo.error ? cuerpo : ok({ texto: new TextDecoder(codificacion).decode(cuerpo.data), modificado });
}

/** Solo el texto, de una fuente a la que siempre se le pide entero. */
export async function textoDeFuente(url: string, p: Omit<Peticion, 'desde'>): Promise<RespuestaFuente<string>> {
  const r = await descargarDeFuente(url, p);
  return r.error ? r : ok(r.data.texto ?? '');
}
