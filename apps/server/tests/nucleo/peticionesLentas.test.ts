// Las peticiones que tardan quedan en el log con su ruta declarada, nunca con lo que trae la dirección.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { anotarLentas, type PeticionLenta } from '../../src/nucleo/peticionesLentas.js';

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function conServidor(umbral: number, fn: (url: string, vistas: PeticionLenta[]) => Promise<void>) {
  const vistas: PeticionLenta[] = [];
  const app = express();
  app.use(
    '/api',
    anotarLentas((p) => vistas.push(p), umbral),
  );
  const rutas = express.Router();
  rutas.get('/personas/:nombre', async (_req, res) => {
    await espera(60);
    res.status(404).json({ error: 'not_found' });
  });
  rutas.get('/eterna', () => undefined);
  app.use('/api/colaboradores', rutas);
  const server = http.createServer(app).listen(0);
  try {
    await new Promise((r) => server.once('listening', r));
    await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, vistas);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

async function hastaQue(cumple: () => boolean) {
  for (let i = 0; i < 100 && !cumple(); i++) await espera(10);
}

test('should_log_a_slow_request_by_its_declared_route_without_what_the_address_carries', async () => {
  await conServidor(30, async (url, vistas) => {
    await (await fetch(`${url}/api/colaboradores/personas/Persona%20A?q=secreto`)).text();
    await hastaQue(() => vistas.length > 0);
    assert.equal(vistas.length, 1);
    const { ms, ...resto } = vistas[0]!;
    assert.ok(ms >= 30);
    assert.deepEqual(resto, {
      metodo: 'GET',
      ruta: '/api/colaboradores/personas/:nombre',
      estado: 404,
      cortada: false,
    });
  });
});

test('should_not_log_a_request_under_the_threshold', async () => {
  await conServidor(5_000, async (url, vistas) => {
    await (await fetch(`${url}/api/colaboradores/personas/x`)).text();
    await espera(30);
    assert.deepEqual(vistas, []);
  });
});

test('should_log_as_cut_a_slow_request_whose_client_left_before_the_answer', async () => {
  await conServidor(30, async (url, vistas) => {
    await assert.rejects(fetch(`${url}/api/colaboradores/eterna`, { signal: AbortSignal.timeout(80) }));
    await hastaQue(() => vistas.length > 0);
    assert.equal(vistas[0]?.ruta, '/api/colaboradores/eterna');
    assert.equal(vistas[0]?.cortada, true);
  });
});
