// API web de las desiertas: GET /api/licitaciones/desiertas, «Avisarme si vuelve a salir» en /desiertas/avisar y cómo va el
// contacto con el órgano en /desiertas/contacto.
import type { Request, Response, Router } from 'express';
import { invalido, responder } from '../../../nucleo/http.js';
import { usuarioDe } from '../../../nucleo/permisos.js';
import { ok } from '../../../nucleo/result.js';
import { dbLicitaciones } from '../db.js';
import { Renovacion } from '../indices/renovaciones.js';
import { CambioContacto, contactosApuntados } from './contacto.js';
import { guardarContacto } from './contactoGuardar.js';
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
  // Cómo está ahora la de un lote, aunque los filtros de la lista ya no la enseñen.
  r.get('/desiertas/contacto', (req, res) => {
    const d = Renovacion.safeParse(req.query);
    if (!d.success) return invalido(res, d.error);
    responder(res, ok(contactosApuntados(dbLicitaciones()).de(d.data)));
  });
  r.put('/desiertas/contacto', (req, res) => {
    const c = CambioContacto.safeParse(req.body);
    if (!c.success) return invalido(res, c.error);
    responder(res, guardarContacto(dbLicitaciones(), c.data, usuarioDe(req)?.id ?? null));
  });
}
