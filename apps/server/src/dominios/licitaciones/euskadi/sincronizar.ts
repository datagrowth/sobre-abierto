// Euskadi como fuente del radar: lo que está abierto y lo que cambia, por la API de contratación del Gobierno Vasco.
import { setTimeout as esperar } from 'node:timers/promises';
import { horaLocalEspana, isoConZonaEspana } from '../../../nucleo/fechas.js';
import { ok } from '../../../nucleo/result.js';
import { apuntarComparadas, hayComparadas, olvidarComparadas } from '../comparadas.js';
import { textoDeFuente, type RespuestaFuente } from '../descargaFuente.js';
import type { ResultadoSync } from '../sincronizar.js';
import { guardarSyncEstado, syncEstado, type Db } from '../store.js';
import { FASES_ABIERTAS, leerAnuncio, leerPagina, publicado, SIN_MENORES, type Leido } from './anuncios.js';
import { apuntarFichas, leerFichas, type DescargarFicha } from './fichas.js';

// Cada vuelta se pide todo lo que está abierto, así que da igual cuánto haya estado parada. De lo demás solo interesa lo que
// ya se seguía: cómo acaba.
export type DescargarLista = (url: string) => Promise<RespuestaFuente<string>>;
type Opciones = {
  /** Apuntar lo que traería, sin guardar ninguna licitación. */
  comparar: boolean;
  descargar?: DescargarLista;
  descargarFicha?: DescargarFicha;
  ahora?: () => number;
  pausaMs?: number;
};

const API = 'https://api.euskadi.eus/procurements/contracting-notices';
const DIA_MS = 24 * 60 * 60_000;
// Un día puede seguir recibiendo anuncios después de aparecer.
const MARGEN_MS = 3 * DIA_MS;
const MAX_ATRAS_MS = 45 * DIA_MS;
const POR_PAGINA = 50;
const MAX_PAGINAS = 200;
const PAUSA_MS = 1000;
// Por encima, lo que ha cambiado es el formato.
const MAX_ILEGIBLES = 0.05;

const descargarLista: DescargarLista = (url) =>
  textoDeFuente(url, { fuente: 'euskadi', accept: 'application/json', permitida: (u) => u.startsWith(`${API}?`) });

const abiertas: [string, string][] = FASES_ABIERTAS.map((id) => ['contract-procedure-status-id', String(id)]);
/** Lo publicado desde un día, él incluido. */
const cambiadas = (desde: string): [string, string][] => [
  ['publication-date.gt', desde],
  ...SIN_MENORES.map((id): [string, string] => ['contract-procedure-type-id', String(id)]),
];

type Pedir = { descargar: DescargarLista; pausaMs: number };

/** Todas las páginas de una consulta. Lo que no se entiende se cuenta en `out`. */
async function leerLista(
  filtros: [string, string][],
  { descargar, pausaMs }: Pedir,
  out: ResultadoSync,
): Promise<RespuestaFuente<Leido[]>> {
  const leidos = new Map<string, Leido>();
  for (let n = 1; n <= MAX_PAGINAS; n += 1) {
    if (out.paginas > 0 && pausaMs) await esperar(pausaMs);
    const consulta = new URLSearchParams([
      ['lang', 'SPANISH'],
      ['itemsOfPage', String(POR_PAGINA)],
      ['currentPage', String(n)],
      ...filtros,
    ]);
    const r = await descargar(`${API}?${consulta}`);
    if (r.error) return r;
    const pagina = leerPagina(r.data);
    if (pagina.error) return pagina;
    out.paginas += 1;
    for (const crudo of pagina.data.anuncios.filter(publicado)) {
      const a = leerAnuncio(crudo);
      out.entradas += 1;
      if (a.error) out.errores += 1;
      else leidos.set(a.data.expediente, a.data);
    }
    if (n >= pagina.data.paginas) return ok([...leidos.values()]);
  }
  return { data: null, error: { code: 'recorrido_sin_fin', message: 'La consulta no termina.' } };
}

const iso = (ms: number) => new Date(ms).toISOString();

export async function sincronizarEuskadi(db: Db, o: Opciones): Promise<ResultadoSync> {
  const reloj = o.ahora ?? Date.now;
  const ahora = reloj();
  const pedir = { descargar: o.descargar ?? descargarLista, pausaMs: o.pausaMs ?? PAUSA_MS };
  const out: ResultadoSync = { cambiadas: [], paginas: 0, entradas: 0, errores: 0, error: null };
  const previo = syncEstado(db, 'euskadi');
  const marca = previo.hasta ? Date.parse(previo.hasta) - MARGEN_MS : -Infinity;
  const desde = Math.max(marca, ahora - MAX_ATRAS_MS);

  const lista = await leerLista(abiertas, pedir, out);
  const cambios: RespuestaFuente<Leido[]> =
    lista.error || o.comparar || !previo.hasta
      ? ok([])
      : await leerLista(cambiadas(horaLocalEspana(desde).slice(0, 10)), pedir, out);
  const fallo = lista.error ?? cambios.error;
  if (fallo) {
    out.error = `${fallo.code}: ${fallo.message}`;
    if (fallo.reintentarDespuesMs !== undefined) out.reintentarDespuesMs = fallo.reintentarDespuesMs;
  } else if (out.errores > out.entradas * MAX_ILEGIBLES)
    out.error = `entradas_ilegibles: ${out.errores} de ${out.entradas}.`;
  // Siempre hay cientos: sin ninguna, es la lista lo que ha cambiado de forma.
  else if (!lista.data?.length) out.error = 'respuesta_invalida: No hay ninguna licitación abierta.';

  const estado = {
    ...previo,
    entradas: previo.entradas + out.entradas,
    ultimo_error: out.error,
    ultima_vuelta: iso(ahora),
  };
  if (out.error || !lista.data || !cambios.data) {
    guardarSyncEstado(db, estado);
    return out;
  }
  const hoy = horaLocalEspana(ahora);
  const enPlazo = lista.data.filter(({ abierto: l }) => l && (l.fecha_limite === null || l.fecha_limite > hoy));
  const dias = [...lista.data, ...cambios.data].map((a) => a.publicado).sort();
  // El último día que enseña la API está entero, salvo que sea hoy.
  const fin = dias.length ? Date.parse(isoConZonaEspana(`${dias.at(-1)}T23:59:59`) ?? '') : Number.NaN;
  const ultimo = Math.max(Date.parse(previo.hasta ?? '') || 0, Math.min(fin, ahora) || 0);
  const hasta = ultimo > 0 ? iso(ultimo) : null;
  db.transaction(() => {
    if (o.comparar)
      apuntarComparadas(
        db,
        enPlazo.flatMap((a) => a.abierto ?? []),
      );
    else apuntarFichas(db, enPlazo, cambios.data);
    guardarSyncEstado(db, {
      ...estado,
      hasta,
      hasta_observado: hasta,
      // La primera vez, o tras una parada más larga de lo que se mira atrás, solo se responde de lo que sigue abierto.
      ...(marca < desde && { cobertura_desde: iso(ahora) }),
    });
  }).immediate();
  if (!o.comparar) await leerFichas(db, { descargar: o.descargarFicha, ahora: reloj, pausaMs: o.pausaMs }, out);
  if (!out.error && out.errores > out.entradas * MAX_ILEGIBLES)
    out.error = `entradas_ilegibles: ${out.errores} de ${out.entradas}.`;
  guardarSyncEstado(db, {
    ...syncEstado(db, 'euskadi'),
    ultimo_error: out.error,
    ...(!out.error && { ultima_consulta_exitosa: iso(reloj()) }),
  });
  if (!o.comparar && !out.error && hayComparadas(db, 'euskadi')) olvidarComparadas(db, 'euskadi');
  return out;
}
