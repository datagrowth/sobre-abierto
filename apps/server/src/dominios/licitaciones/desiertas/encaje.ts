// El encaje que tendríamos, con los datos de hoy, en un contrato que quedó desierto: para saber si vale la pena preguntar al
// órgano. Comparte criterios con el de Oportunidades (encaje.ts), pero no la fórmula: aquí no opina Hermes, no hay plazo que
// mida la capacidad y, en vez de cuánta competencia se espera, cuenta el hueco que dejó.
import type { Afinidad } from '../afinidad.js';
import {
  economia,
  historial,
  solvencia,
  sumarEncaje,
  type ContextoEncaje,
  type Encaje,
  type Medida,
} from '../encaje.js';
import type { Evaluacion } from '../evaluador.js';
import type { Semaforo } from '../gonogo.js';

const COMPONENTES = [
  { clave: 'tematica', etiqueta: 'Temática', peso: 0.35 },
  { clave: 'solvencia', etiqueta: 'Solvencia y medios', peso: 0.2 },
  { clave: 'hueco', etiqueta: 'Hueco', peso: 0.15 },
  { clave: 'economia', etiqueta: 'Economía', peso: 0.15 },
  { clave: 'historial', etiqueta: 'Historial', peso: 0.15 },
] as const;
export type EncajeDesierta = Encaje<(typeof COMPONENTES)[number]['clave']>;

const HUECO_SIN_OFERTAS = 0.8;
const HUECO_NO_VALIDAS = 0.5;
// Un órgano al que se le quedan contratos sin adjudicar una y otra vez agradece que le escriban.
const HUECO_ORGANO_REPITE = 0.2;
const MIN_OTRAS_DESIERTAS = 2;

export type EntradaDesierta = {
  afinidad: Afinidad;
  /** Cuántas se presentaron; null si no consta. */
  ofertas: number | null;
  /** Otros contratos del mismo órgano que quedaron desiertos en 12 meses; null si no se sabe qué órgano es. */
  otrasDesiertas: number | null;
  importe: number | null;
  organo_nif: string | null;
  /** Los publicados que cuentan para ese lote. */
  requisitos: Evaluacion[];
  semaforo: Semaforo;
};

function hueco({ ofertas, otrasDesiertas }: EntradaDesierta): Medida {
  if (ofertas === null) return { valor: null, detalle: 'No consta cuántas ofertas hubo.' };
  const quePaso = ofertas === 0 ? 'No se presentó nadie' : 'Hubo ofertas y ninguna valió';
  const base = ofertas === 0 ? HUECO_SIN_OFERTAS : HUECO_NO_VALIDAS;
  if (otrasDesiertas === null || otrasDesiertas < MIN_OTRAS_DESIERTAS) return { valor: base, detalle: quePaso };
  return {
    valor: base + HUECO_ORGANO_REPITE,
    detalle: `${quePaso} · el órgano tiene otros ${otrasDesiertas} contratos desiertos en 12 meses`,
  };
}

// «Todavía» sobra en un contrato ya resuelto: no va a llegar otra lectura de los pliegos.
function solvenciaPublicada(e: EntradaDesierta): Medida {
  const medida = solvencia(e);
  return medida.valor === null ? { valor: null, detalle: 'No constan requisitos en lo publicado.' } : medida;
}

/**
 * Sin saber si el tema es lo nuestro (ni perfil ni ofertas con qué comparar) no hay número: los demás criterios, solos, darían
 * un encaje alto a cualquier contrato al que no se presentó nadie.
 */
export function encajeDesierta(ctx: ContextoEncaje, e: EntradaDesierta): EncajeDesierta {
  const { valor, detalle } = e.afinidad;
  const medidas = {
    tematica: { valor: valor === null ? null : valor / 100, detalle },
    solvencia: solvenciaPublicada(e),
    hueco: hueco(e),
    economia: economia(ctx, e),
    historial: historial(ctx, e),
  };
  const encaje = sumarEncaje(COMPONENTES, medidas, e.semaforo, null);
  return valor === null ? { ...encaje, valor: null } : encaje;
}
