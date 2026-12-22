// Todas las fuentes del radar: los dos feeds de la PLACSP y las que publican por su cuenta.
import { FUENTES, type Fuente, type FuenteId } from './placsp/fuentes.js';

export const FUENTES_RADAR = ['perfiles', 'agregadas', 'madrid', 'cataluna', 'boe'] as const;
export type FuenteRadar = (typeof FUENTES_RADAR)[number];

/** Las que se consultan: los dos feeds de la PLACSP, siempre, y las demás si se activan en la configuración. */
export type FuenteActiva = FuenteId | 'boe';
type Ritmo = Pick<Fuente, 'corto' | 'sinNovedadesHoras'> & {
  /** Cada cuánto se consulta, si no es el intervalo general. */
  minutos?: number;
};
export const RITMOS: Record<FuenteActiva, Ritmo> = {
  ...FUENTES,
  // Un boletín al día, a primera hora, y ninguno los domingos: con un lunes festivo pasan más de tres días.
  boe: { corto: 'Boletín Oficial del Estado (BOE)', sinNovedadesHoras: 96, minutos: 180 },
};

// Qué fuente publica el expediente de cada clase de clave (claves.ts): sus datos son el original.
const ORIGEN: Record<string, FuenteRadar> = { placsp: 'perfiles', madrid: 'madrid', cataluna: 'cataluna' };

/**
 * Cuánto manda una fuente sobre una licitación (0 es lo que más): el original, la copia que agrega la PLACSP y, por
 * último, los boletines, que anuncian la licitación pero no la gestionan.
 */
export function autoridad(fuente: FuenteRadar, clave: string | null): number {
  if (clave && ORIGEN[clave.slice(0, clave.indexOf(':'))] === fuente) return 0;
  return fuente === 'boe' ? 2 : 1;
}
