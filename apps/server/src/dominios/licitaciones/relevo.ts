// Cuándo se da por parada la plataforma que publica una licitación: desde entonces manda la copia que siga llegando por
// la PLACSP (fusion.ts).
import { ORIGINALES, RITMOS, type FuenteRadar } from './fuentes.js';
import { syncEstado, type Db } from './store.js';

const HORA_MS = 60 * 60_000;
// Varias vueltas seguidas sin poder leerla, y no un corte de un rato: la copia llega una vez al día.
const HORAS_SIN_LEER = 12;

/**
 * La última vez que se supo algo de una fuente original que está parada, porque no se deja leer o porque responde sin
 * publicar nada más tiempo del normal. null si va al día. Una fuente apagada acaba contando como parada.
 */
export function paradaDesde(db: Db, fuente: FuenteRadar, ahora = Date.now()): string | null {
  const original = ORIGINALES.find((f) => f === fuente);
  if (!original) return null;
  const { ultima_consulta_exitosa: leida, hasta_observado: ultima } = syncEstado(db, original);
  const hace = (cuando: string | null, horas: number) => ahora - Date.parse(cuando ?? '') > horas * HORA_MS;
  if (hace(leida, HORAS_SIN_LEER)) return leida;
  return hace(ultima, RITMOS[original].sinNovedadesHoras) ? ultima : null;
}
