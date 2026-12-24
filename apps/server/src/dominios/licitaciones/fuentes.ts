// Todas las fuentes del radar: los dos feeds de la PLACSP, las que publican por su cuenta y lo que añade una persona.
import { FUENTES, type Fuente, type FuenteId } from './placsp/fuentes.js';

export const FUENTES_RADAR = ['perfiles', 'agregadas', 'madrid', 'cataluna', 'euskadi', 'boe', 'manual'] as const;
export type FuenteRadar = (typeof FUENTES_RADAR)[number];

/** Las que se consultan: los dos feeds de la PLACSP, siempre, y las demás si se activan en la configuración. */
export type FuenteActiva = FuenteId | FuenteOriginal | 'boe';
/** Las plataformas que publican ellas mismas lo que la PLACSP agrega. */
export const ORIGINALES = ['madrid', 'cataluna', 'euskadi'] as const;
export type FuenteOriginal = (typeof ORIGINALES)[number];
type Ritmo = Pick<Fuente, 'corto' | 'sinNovedadesHoras'> & {
  /** Cada cuánto se consulta, si no es el intervalo general. */
  minutos?: number;
};
export const RITMOS: Record<FuenteActiva, Ritmo> = {
  ...FUENTES,
  // Publica a los pocos segundos de cada cambio, pero nada en festivo: en un puente pasan más de dos días.
  madrid: { corto: 'Portal de contratación de la Comunidad de Madrid', sinNovedadesHoras: 72, minutos: 15 },
  // Una carga al día, a media mañana. Tres días cubren un fin de semana sin ella.
  cataluna: {
    corto: 'Plataforma de contratación pública de la Generalitat de Catalunya',
    sinNovedadesHoras: 80,
    minutos: 180,
  },
  // Da el día de cada publicación, no la hora, y la enseña uno o dos días después: con un fin de semana son cuatro.
  euskadi: { corto: 'Contratación pública en Euskadi', sinNovedadesHoras: 120, minutos: 180 },
  // Un boletín al día, a primera hora, y ninguno los domingos: con un lunes festivo pasan más de tres días.
  boe: { corto: 'Boletín Oficial del Estado (BOE)', sinNovedadesHoras: 96, minutos: 180 },
};

/** Las que no siempre traen los pliegos: que falten no quiere decir que la plataforma no los publique. */
export const SIN_PLIEGOS: readonly FuenteRadar[] = ['cataluna', 'euskadi', 'boe', 'manual'];
export const sinPliegos = (fuente: FuenteRadar): boolean => SIN_PLIEGOS.includes(fuente);

// Qué fuente publica el expediente de cada clase de clave (claves.ts): sus datos son el original.
const ORIGEN: Record<string, FuenteRadar> = {
  placsp: 'perfiles',
  madrid: 'madrid',
  cataluna: 'cataluna',
  euskadi: 'euskadi',
};

/**
 * Cuánto manda una fuente sobre una licitación (0 es lo que más): el original, la copia que agrega la PLACSP, los
 * boletines, que anuncian la licitación pero no la gestionan, y, por último, lo que escribió una persona.
 */
export function autoridad(fuente: FuenteRadar, clave: string | null): number {
  if (clave && ORIGEN[clave.slice(0, clave.indexOf(':'))] === fuente) return 0;
  if (fuente === 'manual') return 3;
  return fuente === 'boe' ? 2 : 1;
}

/** Condición SQL: la licitación `l` la añadió una persona y aún no la ha traído ninguna fuente. */
export const SOLO_A_MANO = `(l.fuente = 'manual' AND NOT EXISTS (SELECT 1 FROM licitacion_fuentes x
  WHERE x.licitacion_id = l.id AND x.fuente <> 'manual'))`;
