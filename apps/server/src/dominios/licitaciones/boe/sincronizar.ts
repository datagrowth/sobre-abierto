// El BOE como fuente del radar: recorre los sumarios desde lo último confirmado y lee cada anuncio de licitación.
import { setTimeout as esperar } from 'node:timers/promises';
import { horaLocalEspana, isoConZonaEspana } from '../../../nucleo/fechas.js';
import { sumarDias } from '../../../nucleo/festivos.js';
import { USER_AGENT } from '../../../nucleo/http.js';
import { fail, ok, type AppError, type Result } from '../../../nucleo/result.js';
import { leerConTope, pedirPermitida, retryAfterMs } from '../placsp/descarga.js';
import { aplicarPagina, type ResultadoSync } from '../sincronizar.js';
import { guardarSyncEstado, syncEstado, type Db } from '../store.js';
import { leerAnuncio, leerSumario, type Anuncio } from './anuncio.js';

// Complementa a la PLACSP: solo están obligados a anunciar en el BOE el Estado y sus entidades. Su valor es que sigue
// publicando aunque la PLACSP se pare. Cada anuncio se apunta en `anuncios_boe` antes de leerlo, así que un corte a
// medias se reanuda, y lo que no se sabe leer queda para una persona en vez de perderse.
type ErrorBoe = AppError & { reintentarDespuesMs?: number };
export type DescargarBoe = (
  url: string,
  accept: string,
) => Promise<{ data: string; error: null } | { data: null; error: ErrorBoe }>;
type Opciones = {
  /** Leer y contar lo que traería, sin guardar ninguna licitación. */
  comparar: boolean;
  descargar?: DescargarBoe;
  ahora?: () => number;
  pausaMs?: number;
};

const BASE = 'https://www.boe.es';
const PERMITIDAS = [
  /^https:\/\/www\.boe\.es\/datosabiertos\/api\/boe\/sumario\/\d{8}$/,
  /^https:\/\/www\.boe\.es\/diario_boe\/xml\.php\?id=BOE-B-\d{4}-\d{1,6}$/,
];
const permitida = (url: string) => PERMITIDAS.some((p) => p.test(url));
const MAX_BYTES = 16 * 1024 * 1024;
const TIMEOUT_MS = 60_000;
// Más que el plazo mínimo de un abierto sujeto a regulación armonizada: la primera carga trae lo que sigue en plazo.
const DIAS_PRIMERA_CARGA = 45;
// Los últimos días se repasan siempre: puede haber un boletín extraordinario.
const DIAS_REPASO = 3;
const MAX_INTENTOS = 5;
// Un documento roto se deja atrás; dos seguidos son el BOE, que está caído o en mantenimiento.
const MAX_FALLOS_SEGUIDOS = 2;
const PAUSA_MS = 300;

const descargarBoe: DescargarBoe = async (url, accept) => {
  const r = await pedirPermitida(
    url,
    { headers: { 'User-Agent': USER_AGENT, Accept: accept }, signal: AbortSignal.timeout(TIMEOUT_MS) },
    permitida,
  );
  if (r.error) return r;
  if (r.data.status !== 200) {
    await r.data.body?.cancel();
    const reintentarDespuesMs = retryAfterMs(r.data);
    const error = { code: `boe_http_${r.data.status}`, message: 'El BOE no ha devuelto el documento.' };
    return { data: null, error: reintentarDespuesMs === undefined ? error : { ...error, reintentarDespuesMs } };
  }
  const cuerpo = await leerConTope(r.data, MAX_BYTES);
  return cuerpo.error ? cuerpo : ok(cuerpo.data.toString('utf8'));
};

function comoJson(texto: string): Result<unknown> {
  try {
    return ok(JSON.parse(texto));
  } catch {
    return fail('sumario_invalido', 'El sumario no es un JSON válido.');
  }
}

const NO_ESTA = 'boe_http_404';
const inicioDe = (dia: string) => isoConZonaEspana(`${dia}T00:00:00`)!;
const textoError = (e: AppError) => `${e.code}: ${e.message}`;

type Pendiente = { id: string; intentos: number };

/** Guarda la licitación del anuncio y lo que se sabe de él, todo o nada. Devuelve los ids que cambian. */
function confirmarAnuncio(db: Db, id: string, a: Anuncio, comparar: boolean): string[] {
  const confirmar = db.transaction(() => {
    const cambiadas = a.licitacion && !comparar ? aplicarPagina(db, { altas: [a.licitacion], bajas: [] }) : [];
    db.prepare(
      `UPDATE anuncios_boe SET estado = ?, motivo = ?, clave = ?, organo_nif = ?, expediente = ?, fecha_limite = ?,
      actualizado_en = ? WHERE id = ?`,
    ).run(
      !a.licitacion ? 'revisar' : comparar ? 'comparado' : 'guardado',
      a.motivo,
      a.clave,
      a.organo_nif,
      a.expediente,
      a.fecha_limite,
      new Date().toISOString(),
      id,
    );
    return cambiadas;
  });
  // Empieza leyendo: sin reservar la escritura, si el servidor escribe a la vez falla en vez de esperar.
  return confirmar.immediate();
}

/** Apunta los anuncios de los días por leer. Devuelve hasta qué instante quedan confirmados y si el BOE no responde. */
async function leerSumarios(
  db: Db,
  desde: string,
  ahora: number,
  pedir: DescargarBoe,
  out: ResultadoSync,
): Promise<{ confirmado: string; ultimo: string | null; caido: boolean }> {
  const hoy = horaLocalEspana(ahora).slice(0, 10);
  const apuntar = db.prepare(
    `INSERT INTO anuncios_boe (id, fecha, titulo, estado, actualizado_en) VALUES (?, ?, ?, 'pendiente', ?)
    ON CONFLICT(id) DO NOTHING`,
  );
  let ultimo: string | null = null;
  let sinLeer: string | null = null;
  let seguidos = 0;
  for (let dia = desde; dia <= hoy; dia = sumarDias(dia, 1)) {
    const r = await pedir(`${BASE}/datosabiertos/api/boe/sumario/${dia.replaceAll('-', '')}`, 'application/json');
    // Los domingos, y cada mañana hasta que sale, no hay boletín.
    if (r.error?.code === NO_ESTA) continue;
    const json = r.error ? r : comoJson(r.data);
    const anuncios = json.error ? json : leerSumario(json.data, dia);
    if (anuncios.error) {
      out.error ??= textoError(anuncios.error);
      sinLeer ??= inicioDe(dia);
      seguidos += 1;
      const esperar = r.error?.reintentarDespuesMs;
      if (esperar !== undefined) out.reintentarDespuesMs = esperar;
      if (esperar !== undefined || seguidos === MAX_FALLOS_SEGUIDOS)
        return { confirmado: sinLeer, ultimo, caido: true };
      continue;
    }
    seguidos = 0;
    out.paginas += 1;
    db.transaction(() => {
      for (const a of anuncios.data) out.entradas += apuntar.run(a.id, dia, a.titulo, new Date().toISOString()).changes;
    })();
    ultimo = inicioDe(dia);
  }
  return { confirmado: sinLeer ?? new Date(ahora).toISOString(), ultimo, caido: false };
}

async function leerPendientes(db: Db, comparar: boolean, pedir: DescargarBoe, out: ResultadoSync): Promise<void> {
  const pendientes = db
    .prepare("SELECT id, intentos FROM anuncios_boe WHERE estado = 'pendiente' ORDER BY intentos, id")
    .all() as Pendiente[];
  const fallido = db.prepare(
    'UPDATE anuncios_boe SET intentos = intentos + 1, estado = ?, motivo = ?, actualizado_en = ? WHERE id = ?',
  );
  let seguidos = 0;
  for (const { id, intentos } of pendientes) {
    const r = await pedir(`${BASE}/diario_boe/xml.php?id=${id}`, 'application/xml');
    // Una página de mantenimiento también llega con un 200: lo que no es un anuncio se vuelve a pedir.
    const a = r.error ? r : leerAnuncio(r.data);
    if (!a.error) {
      out.cambiadas.push(...confirmarAnuncio(db, id, a.data, comparar));
      seguidos = 0;
      continue;
    }
    out.errores += 1;
    const agotado = intentos + 1 >= MAX_INTENTOS;
    fallido.run(
      agotado ? 'revisar' : 'pendiente',
      agotado ? 'El BOE no devuelve el anuncio o no se puede leer.' : null,
      new Date().toISOString(),
      id,
    );
    if (!agotado) out.error ??= textoError(a.error);
    const esperar = r.error?.reintentarDespuesMs;
    if (esperar !== undefined) out.reintentarDespuesMs = esperar;
    // Si falta un anuncio se sigue con los demás; si el que falla es el BOE, se deja para la próxima vuelta.
    if (a.error.code !== NO_ESTA) seguidos += 1;
    if (esperar !== undefined || seguidos === MAX_FALLOS_SEGUIDOS) return;
  }
}

const antes = (a: string, b: string) => (Date.parse(a) <= Date.parse(b) ? a : b);

export async function sincronizarBoe(db: Db, o: Opciones): Promise<ResultadoSync> {
  const ahora = (o.ahora ?? Date.now)();
  const descargar = o.descargar ?? descargarBoe;
  const pausa = o.pausaMs ?? PAUSA_MS;
  const pedir: DescargarBoe = async (url, accept) => {
    if (pausa) await esperar(pausa);
    return descargar(url, accept);
  };
  const out: ResultadoSync = { cambiadas: [], paginas: 0, entradas: 0, errores: 0, error: null };
  const previo = syncEstado(db, 'boe');
  // Lo que solo se comparó se guarda en cuanto se activa la fuente.
  if (!o.comparar) db.prepare("UPDATE anuncios_boe SET estado = 'pendiente' WHERE estado = 'comparado'").run();
  const desde = previo.hasta
    ? sumarDias(horaLocalEspana(Date.parse(previo.hasta)).slice(0, 10), -DIAS_REPASO)
    : sumarDias(horaLocalEspana(ahora).slice(0, 10), -DIAS_PRIMERA_CARGA);

  const { confirmado, ultimo, caido } = await leerSumarios(db, desde, ahora, pedir, out);
  if (!caido) await leerPendientes(db, o.comparar, pedir, out);

  const sinLeer = db.prepare("SELECT MIN(fecha) FROM anuncios_boe WHERE estado = 'pendiente'").pluck().get() as
    string | null;
  const hasta = sinLeer ? antes(confirmado, inicioDe(sinLeer)) : confirmado;
  const cuando = new Date().toISOString();
  guardarSyncEstado(db, {
    ...previo,
    // Un anuncio que aparece tarde en un día ya confirmado no hace retroceder la marca.
    hasta: previo.hasta && antes(hasta, previo.hasta) === hasta ? previo.hasta : hasta,
    hasta_observado: ultimo ?? previo.hasta_observado,
    cobertura_desde: previo.cobertura_desde ?? inicioDe(desde),
    entradas: previo.entradas + out.entradas,
    ultimo_error: out.error,
    ultima_vuelta: cuando,
    ultima_consulta_exitosa: out.error ? previo.ultima_consulta_exitosa : cuando,
  });
  return out;
}
