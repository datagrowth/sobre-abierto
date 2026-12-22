// Todas las fuentes del radar: los dos feeds de la PLACSP y las que publican por su cuenta.
export const FUENTES_RADAR = ['perfiles', 'agregadas', 'madrid', 'cataluna', 'boe'] as const;
export type FuenteRadar = (typeof FUENTES_RADAR)[number];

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
