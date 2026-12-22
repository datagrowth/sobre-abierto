// Cataluña como fuente del radar: lo que cambia en su conjunto de datos abiertos, que se carga una vez al día.
import { setImmediate as ceder, setTimeout as esperar } from 'node:timers/promises';
import { horaLocalEspana } from '../../../nucleo/fechas.js';
import { ok } from '../../../nucleo/result.js';
import { apuntarComparadas, hayComparadas, olvidarComparadas } from '../comparadas.js';
import { descargarDeFuente, type RespuestaFuente } from '../descargaFuente.js';
import { ultimaVersion } from '../observaciones.js';
import { ESTADOS_ABIERTOS } from '../placsp/codigos.js';
import type { LicitacionData } from '../placsp/mapper.js';
import { aplicarPagina, type ResultadoSync } from '../sincronizar.js';
import { guardarSyncEstado, syncEstado, type Db } from '../store.js';
import { conDetalle } from './detalle.js';
import { apuntarEnlaces, detalleGuardado, enlaceDetalle, leerDetalles, type DescargarDetalle } from './detalles.js';
import { agrupar, CAMPOS, FECHAS_PUBLICACION, leerExpediente, puedenFaltarFilas, type Fila } from './filas.js';

// Cada carga se pregunta por lo publicado desde la anterior y por todo lo que sigue en plazo: ampliar un plazo no
// cambia ninguna fecha de publicación. Que una fila deje de salir no cierra nada.
export type DescargarCataluna = (
  url: string,
  desde: string | null,
) => Promise<RespuestaFuente<{ texto: string | null; modificado: string | null }>>;
type Opciones = {
  /** Apuntar lo que traería, sin guardar ninguna licitación. */
  comparar: boolean;
  descargar?: DescargarCataluna;
  descargarDetalle?: DescargarDetalle;
  ahora?: () => number;
  pausaMs?: number;
};

const CONJUNTO = 'https://analisi.transparenciacatalunya.cat/resource/ybgg-dgi6.json';
const permitida = (url: string) => url.startsWith(`${CONJUNTO}?`);
const DIA_MS = 24 * 60 * 60_000;
// La carga trae lo publicado hasta la noche anterior.
const MARGEN_MS = 2 * DIA_MS;
// Lo más atrás que se mira, la primera vez o después de una parada larga. Lo que sigue en plazo se pide siempre.
const MAX_ATRAS_MS = 45 * DIA_MS;
const POR_PAGINA = 5000;
const MAX_PAGINAS = 100;
// Cuántos expedientes se completan en cada petición: más no caben en una URL.
const POR_CONSULTA = 40;
const POR_TRANSACCION = 200;
const PAUSA_MS = 300;
// Por encima, lo que ha cambiado es el formato.
const MAX_ILEGIBLES = 0.05;
// Más de un millón de contratos ya cerrados que solo se publican agregados, y las consultas previas, que no son licitaciones.
const LICITACIONES = `es_agregada='NO' AND fase_publicacio NOT IN ('Consulta preliminar del mercat', 'Publicació agregada de contractes')`;

const descargarCataluna: DescargarCataluna = (url, desde) =>
  descargarDeFuente(url, { fuente: 'cataluna', accept: 'application/json', permitida, desde });

function urlDe(where: string, pagina: number): string {
  const consulta = new URLSearchParams({
    $select: CAMPOS.join(','),
    $where: where,
    $order: 'id_intern',
    $limit: String(POR_PAGINA),
    $offset: String(pagina * POR_PAGINA),
  });
  return `${CONJUNTO}?${consulta}`;
}

const cambiadas = (desde: string, ahora: string) =>
  `${LICITACIONES} AND (termini_presentacio_ofertes > '${ahora}' OR ${FECHAS_PUBLICACION.map((c) => `${c} >= '${desde}'`).join(' OR ')})`;
const deExpedientes = (uuids: string[]) =>
  `${LICITACIONES} AND (${uuids.map((u) => `starts_with(id_intern, '${u}')`).join(' OR ')})`;

type Carga = { modificado: string; en: string };
type Pagina = { filas: unknown[]; carga: Carga };

/** Lee páginas y comprueba que son todas de la misma carga. */
class Lector {
  carga: Carga | null = null;
  constructor(
    private readonly descargar: DescargarCataluna,
    private readonly pausaMs: number,
  ) {}

  /** `desde`: la fecha de la última carga leída. `data: null` si no hay otra. */
  async pagina(where: string, n: number, desde: string | null = null): Promise<RespuestaFuente<Pagina | null>> {
    if (this.carga && this.pausaMs) await esperar(this.pausaMs);
    const r = await this.descargar(urlDe(where, n), desde);
    if (r.error) return r;
    if (r.data.texto === null) return ok(null);
    const filas = comoLista(r.data.texto);
    const en = Date.parse(r.data.modificado ?? '');
    if (!filas || !Number.isFinite(en))
      return { data: null, error: { code: 'respuesta_invalida', message: 'Falta la lista o la fecha de la carga.' } };
    const carga = { modificado: r.data.modificado!, en: new Date(en).toISOString() };
    this.carga ??= carga;
    if (this.carga.en !== carga.en)
      return { data: null, error: { code: 'carga_cambiada', message: 'Hay una carga nueva a mitad de la lectura.' } };
    return ok({ filas, carga });
  }
}

function comoLista(texto: string): unknown[] | null {
  try {
    const datos: unknown = JSON.parse(texto);
    return Array.isArray(datos) ? datos : null;
  } catch {
    return null;
  }
}

type Expedientes = Map<string, Fila[]>;

/** Pide enteros los expedientes de los que la consulta puede haber traído solo una parte. Devuelve las filas ilegibles. */
async function completar(lector: Lector, expedientes: Expedientes): Promise<RespuestaFuente<number>> {
  const uuids = [...expedientes].filter(([, filas]) => puedenFaltarFilas(filas)).map(([uuid]) => uuid);
  let ilegibles = 0;
  for (let i = 0; i < uuids.length; i += POR_CONSULTA) {
    const where = deExpedientes(uuids.slice(i, i + POR_CONSULTA));
    const filas: unknown[] = [];
    let leidas = POR_PAGINA;
    for (let n = 0; leidas === POR_PAGINA && n < MAX_PAGINAS; n += 1) {
      const p = await lector.pagina(where, n);
      if (p.error) return p;
      leidas = p.data?.filas.length ?? 0;
      filas.push(...(p.data?.filas ?? []));
    }
    const enteros = agrupar(filas);
    ilegibles += enteros.ilegibles;
    for (const [uuid, suyas] of enteros.expedientes) expedientes.set(uuid, suyas);
  }
  return ok(ilegibles);
}

/**
 * La versión que hay que guardar, o null si no ha cambiado nada. Lo que cambia sin una publicación nueva, como un plazo
 * ampliado, lleva la hora de la carga: con la de la publicación pasaría por lo que ya se tenía.
 */
function versionNueva(db: Db, leida: LicitacionData, carga: string): LicitacionData | null {
  const previa = ultimaVersion(db, leida);
  if (!previa) return leida;
  // Cada rectificación mueve la fecha del anuncio: la primera es la que se vio antes.
  const publicada_en = [previa.publicada_en, leida.publicada_en].filter((x) => x !== null).sort()[0] ?? null;
  const l = { ...leida, publicada_en };
  const contenido = (x: LicitacionData) => JSON.stringify({ ...x, actualizada_en: null });
  if (contenido(l) === contenido(previa)) return null;
  return Date.parse(l.actualizada_en) > Date.parse(previa.actualizada_en) ? l : { ...l, actualizada_en: carga };
}

/** Lee la carga página a página y guarda lo que entiende. `data`: si había una nueva. */
async function leerCarga(
  db: Db,
  lector: Lector,
  { where, conocida, ahora, comparar }: { where: string; conocida: string | null; ahora: number; comparar: boolean },
  out: ResultadoSync,
): Promise<RespuestaFuente<boolean>> {
  for (let n = 0; n < MAX_PAGINAS; n += 1) {
    const p = await lector.pagina(where, n, n === 0 ? conocida : null);
    if (p.error) return p;
    if (!p.data) return ok(false);
    const { filas, carga } = p.data;
    const { expedientes, ilegibles } = agrupar(filas);
    const deMas = await completar(lector, expedientes);
    if (deMas.error) return deMas;
    out.paginas += 1;
    out.errores += ilegibles + deMas.data;
    out.entradas += expedientes.size + ilegibles;
    const altas = [...expedientes].flatMap(([uuid, suyas]) => {
      const l = leerExpediente(uuid, suyas, ahora, carga.en);
      if (l.error) out.errores += 1;
      return l.data ? [l.data] : [];
    });
    // De lo que ya no está en plazo se queda lo último que se leyó.
    const enlaceDe = (l: LicitacionData) =>
      ESTADOS_ABIERTOS.has(l.estado)
        ? enlaceDetalle(l.atom_id, expedientes.get(l.atom_id)![0]!.url_json_licitacio?.url)
        : null;
    for (let i = 0; i < altas.length; i += POR_TRANSACCION) {
      const tanda = altas.slice(i, i + POR_TRANSACCION);
      // La reserva de escritura va desde el principio: el servidor puede estar escribiendo a la vez.
      const guardar = db.transaction(() => {
        if (comparar) return (apuntarComparadas(db, tanda), []);
        apuntarEnlaces(
          db,
          tanda.map(enlaceDe).filter((x) => x !== null),
        );
        const enteras = tanda.map((l) => conDetalle(l, detalleGuardado(db, l.atom_id)));
        const nuevas = enteras.map((l) => versionNueva(db, l, carga.en)).filter((l) => l !== null);
        return aplicarPagina(db, { altas: nuevas, bajas: [] });
      });
      out.cambiadas.push(...guardar.immediate());
      await ceder();
    }
    if (filas.length < POR_PAGINA) return ok(true);
  }
  return { data: null, error: { code: 'recorrido_sin_fin', message: 'La consulta no termina.' } };
}

const iso = (ms: number) => new Date(ms).toISOString();

export async function sincronizarCataluna(db: Db, o: Opciones): Promise<ResultadoSync> {
  const ahora = (o.ahora ?? Date.now)();
  const lector = new Lector(o.descargar ?? descargarCataluna, o.pausaMs ?? PAUSA_MS);
  const out: ResultadoSync = { cambiadas: [], paginas: 0, entradas: 0, errores: 0, error: null };
  const previo = syncEstado(db, 'cataluna');
  // Lo que solo se comparó no está guardado: al activar la fuente se lee otra vez como la primera.
  const porGuardar = !o.comparar && hayComparadas(db, 'cataluna');
  const marca = previo.hasta && !porGuardar ? Date.parse(previo.hasta) - MARGEN_MS : -Infinity;
  const desde = Math.max(marca, ahora - MAX_ATRAS_MS);

  const r = await leerCarga(
    db,
    lector,
    {
      where: cambiadas(horaLocalEspana(desde), horaLocalEspana(ahora)),
      conocida: Number.isFinite(marca) ? previo.last_modified : null,
      ahora,
      comparar: o.comparar,
    },
    out,
  );
  if (r.error) {
    out.error = `${r.error.code}: ${r.error.message}`;
    if (r.error.reintentarDespuesMs !== undefined) out.reintentarDespuesMs = r.error.reintentarDespuesMs;
  } else if (out.errores > out.entradas * MAX_ILEGIBLES)
    out.error = `entradas_ilegibles: ${out.errores} de ${out.entradas}.`;

  const estado = {
    ...previo,
    entradas: previo.entradas + out.entradas,
    ultimo_error: out.error,
    ultima_vuelta: iso(ahora),
  };
  if (out.error) {
    guardarSyncEstado(db, estado);
    return out;
  }
  const carga = r.data ? lector.carga : null;
  db.transaction(() => {
    guardarSyncEstado(db, {
      ...estado,
      ...(carga && { hasta: carga.en, hasta_observado: carga.en, last_modified: carga.modificado }),
      // La primera vez, o tras una parada más larga de lo que se mira atrás, solo se responde de lo que se ha pedido.
      ...(carga && marca < desde && { cobertura_desde: iso(desde) }),
      ultima_consulta_exitosa: iso(ahora),
    });
    if (porGuardar) olvidarComparadas(db, 'cataluna');
  }).immediate();
  if (!o.comparar) {
    const { descargarDetalle: descargar, pausaMs } = o;
    out.cambiadas.push(...(await leerDetalles(db, { descargar, ahora: o.ahora ?? Date.now, pausaMs })));
  }
  return out;
}
