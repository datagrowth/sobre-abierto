// API web de las desiertas: GET /api/licitaciones/desiertas.
import type { Router } from 'express';
import { invalido, responder } from '../../../nucleo/http.js';
import { ok } from '../../../nucleo/result.js';
import { dbLicitaciones } from '../db.js';
import { FiltroDesiertas, listaDesiertas } from './lista.js';

export function rutasDesiertas(r: Router): void {
  r.get('/desiertas', (req, res) => {
    const f = FiltroDesiertas.safeParse(req.query);
    if (!f.success) return invalido(res, f.error);
    responder(res, ok(listaDesiertas(dbLicitaciones(), f.data)));
  });
}
