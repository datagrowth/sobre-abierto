// Las peticiones de la web que tardan quedan en el log: con SQLite síncrono, una consulta lenta para a todo el mundo y
// sin este rastro solo se sabe que «va lento», no qué pantalla lo causa.
import type { RequestHandler } from 'express';
import { logger } from './log.js';

/** A partir de aquí una pantalla se nota parada. */
export const PETICION_LENTA_MS = 1_000;

export type PeticionLenta = {
  metodo: string;
  ruta: string;
  ms: number;
  estado: number | null;
  cortada: boolean;
};

const log = logger('peticiones');
const alLog = (p: PeticionLenta): void => log.warn('petición lenta', p);

/**
 * Anota cada petición que pasa del umbral. La ruta es la declarada («/personas/:id»), nunca la dirección: ahí
 * van nombres de archivo y búsquedas. `cortada`: quien pedía se fue antes de tener la respuesta.
 */
export function anotarLentas(avisar = alLog, umbral = PETICION_LENTA_MS): RequestHandler {
  return (req, res, next) => {
    const inicio = performance.now();
    res.once('close', () => {
      const ms = Math.round(performance.now() - inicio);
      if (ms < umbral) return;
      const declarada = (req.route as { path?: unknown } | undefined)?.path;
      avisar({
        metodo: req.method,
        ruta: `${req.baseUrl}${declarada === undefined ? '' : String(declarada)}`,
        ms,
        estado: res.headersSent ? res.statusCode : null,
        cortada: !res.writableFinished,
      });
    });
    next();
  };
}
