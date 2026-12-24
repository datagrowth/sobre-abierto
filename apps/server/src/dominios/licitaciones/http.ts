// Validación del :id de licitación en la API web de Licitaciones; las respuestas
// comunes (responder, invalido, fallo) son del núcleo.
import type { Request, Response } from 'express';
import { z } from 'zod';
import { dbLicitaciones } from './db.js';
import { idVigente } from './duplicadas.js';
import { ES_ID_LICITACION } from './idLicitacion.js';

const Id = z.string().regex(ES_ID_LICITACION);

/** «?confirmar=1»: la persona ya vio el aviso (p. ej. que queda poco plazo) y lo pide igualmente. */
export function confirmado(req: Request): boolean {
  return req.query['confirmar'] === '1';
}

/**
 * Valida el :id de licitación de la ruta antes de llamar al manejador. Si se unió a otra, leer da la que quedó, pero escribir no:
 * quien tiene abierta la antigua cree que cambia esa, y podría descartar la que otra persona está preparando.
 */
export function conId(fn: (id: string, req: Request, res: Response) => void) {
  return (req: Request, res: Response): void => {
    const id = Id.safeParse(req.params['id']);
    if (!id.success) {
      res.status(400).json({ error: 'invalid_input', message: 'Id de licitación no válido.' });
      return;
    }
    const vigente = idVigente(dbLicitaciones(), id.data);
    if (vigente !== id.data && req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(409).json({
        error: 'conflicto',
        message: 'Esta licitación se unió a otra. Vuelve a abrirla para seguir con la que quedó.',
      });
      return;
    }
    fn(vigente, req, res);
  };
}

const IdNumerico = z.coerce.number().int().positive();

/** Valida un :n numérico de la ruta (propuestas, borradores, evaluaciones, búsquedas guardadas) antes de llamar al manejador. */
export function conNumero(fn: (n: number, req: Request, res: Response) => void) {
  return (req: Request, res: Response): void => {
    const n = IdNumerico.safeParse(req.params['n']);
    if (!n.success) {
      res.status(400).json({ error: 'invalid_input', message: 'Id no válido.' });
      return;
    }
    fn(n.data, req, res);
  };
}
