// API web de las desiertas: GET /api/licitaciones/desiertas y «Avisarme si vuelve a salir» en /desiertas/avisar.
import type { Request, Response, Router } from 'express';
import { invalido, responder } from '../../../nucleo/http.js';
import { usuarioDe } from '../../../nucleo/permisos.js';
import { ok } from '../../../nucleo/result.js';
import { dbLicitaciones } from '../db.js';
import { Renovacion } from '../indices/renovaciones.js';
import { FiltroDesiertas, listaDesiertas } from './lista.js';
import { dejarDeSeguirDesierta, seguirDesierta } from './seguimiento.js';

function avisar(seguir: boolean) {
  return (req: Request, res: Response): void => {
    const d = Renovacion.safeParse(req.body);
    if (!d.success) return invalido(res, d.error);
    responder(
      res,
      seguir
        ? seguirDesierta(dbLicitaciones(), d.data, usuarioDe(req)?.id ?? null)
        : dejarDeSeguirDesierta(dbLicitaciones(), d.data),
    );
  };
}

export function rutasDesiertas(r: Router): void {
  r.get('/desiertas', (req, res) => {
    const f = FiltroDesiertas.safeParse(req.query);
    if (!f.success) return invalido(res, f.error);
    responder(res, ok(listaDesiertas(dbLicitaciones(), f.data)));
  });
  r.post('/desiertas/avisar', avisar(true));
  r.delete('/desiertas/avisar', avisar(false));
}
