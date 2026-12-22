// Lo que enseña la web del BOE: el cruce con la PLACSP, los anuncios por revisar y la procedencia de cada licitación.
import { test, after, before, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { licitacion } from '../helpers/sinteticas.js';
import { escucharLocal } from '../helpers/servidorLocal.js';
import { comoPersona } from '../helpers/persona.js';
import type { Db } from '../../src/dominios/licitaciones/store.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'boe-cruce-'));
for (const d of ['conocimiento', '.agentes', 'salidas']) fs.mkdirSync(path.join(tmp, d), { recursive: true });
process.env.PLATAFORMA_DATA_DIR = path.join(tmp, 'datos');
process.env.AGENTES_DIR = path.join(tmp, '.agentes');
process.env.SALIDAS_DIR = path.join(tmp, 'salidas');
process.env.VAULT_PATH = path.join(tmp, 'conocimiento');
process.env.LICITACIONES_ACTIVO = '0';
process.env.LICITACIONES_FUENTE_BOE = 'comparar';
process.env.HERMES_VAULT_CONFIG_PATH = path.join(tmp, '__no_config__.json');
process.env.BIBLIOTECA_INDEX_DIR = path.join(tmp, 'index');
process.env.HOME = tmp;
process.env.NODE_ENV = 'test';

const express = (await import('express')).default;
const { iniciarNucleo, cerrarNucleo } = await import('../../src/nucleo/contexto.js');
const { rutasLicitaciones } = await import('../../src/dominios/licitaciones/rutas.js');
const { dbLicitaciones, cerrarDbLicitaciones } = await import('../../src/dominios/licitaciones/db.js');
const { abrirLicitaciones } = await import('../../src/dominios/licitaciones/store.js');
const { guardarDeFuente, procedencia } = await import('../../src/dominios/licitaciones/observaciones.js');
const { cruceBoe, darPorRevisado } = await import('../../src/dominios/licitaciones/boe/cruce.js');

iniciarNucleo();
let server: http.Server;
let base = '';
before(() => {
  const app = express();
  app.use(express.json());
  app.use(comoPersona);
  app.use('/api/licitaciones', rutasLicitaciones());
  server = escucharLocal(http.createServer(app));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/licitaciones`;
});
after(() => {
  server.close();
  cerrarDbLicitaciones();
  cerrarNucleo();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const HOY = Date.parse('2026-12-22T10:00:00+01:00');
const evl = (letra: string) => `${letra.repeat(22)}==`;
const url = (letra: string) =>
  `https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&idEvl=${encodeURIComponent(evl(letra))}`;
const ORGANO = { nombre: 'Junta de Ejemplo', nif: 'S0000000A' };

function temporal(t: TestContext): Db {
  const dir = fs.mkdtempSync(path.join(tmp, 'bd-'));
  const db = abrirLicitaciones(path.join(dir, 'licitaciones.db'));
  t.after(() => db.close());
  return db;
}
type Fila = { estado?: string; letra?: string; expediente?: string; fecha?: string; motivo?: string };
function anuncio(db: Db, n: number, f: Fila = {}): string {
  const id = `BOE-B-2026-${n}`;
  db.prepare(
    `INSERT INTO anuncios_boe (id, fecha, titulo, estado, motivo, clave, organo_nif, expediente, actualizado_en)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, '')`,
  ).run(
    id,
    f.fecha ?? '2026-12-21',
    `Anuncio ${n}`,
    f.estado ?? 'comparado',
    f.motivo ?? null,
    f.letra ? `placsp:${evl(f.letra)}` : null,
    ORGANO.nif,
    f.expediente ?? `EXP/${n}`,
  );
  return id;
}
const dePlacsp = (db: Db, letra: string, expediente: string) =>
  guardarDeFuente(db, {
    ...licitacion({ titulo: 'Servicio de datos', publicada: '2026-12-20', organo: ORGANO }),
    url: url(letra),
    expediente,
  }).id;

test('should_tell_what_only_the_gazette_announces_even_while_comparing', (t) => {
  const db = temporal(t);
  dePlacsp(db, 'A', 'EXP/1');
  dePlacsp(db, 'B', 'EXP / 3');
  anuncio(db, 1, { letra: 'A' });
  anuncio(db, 2, { letra: 'C' });
  // La PLACSP la tiene con otro enlace: se dice, pero no se da por la misma.
  anuncio(db, 3, { letra: 'D', expediente: 'exp/3' });
  anuncio(db, 4, { estado: 'pendiente' });
  anuncio(db, 5, { letra: 'E', fecha: '2026-11-01' });

  const { por_revisar: _, ...c } = cruceBoe(db, HOY);
  assert.deepEqual(c, { desde: '2026-11-22', anuncios: 4, en_placsp: 1, parecidas: 1, solo_boe: 1, sin_leer: 1 });
});

test('should_not_count_its_own_tender_as_one_from_placsp', (t) => {
  const db = temporal(t);
  const l = licitacion({ titulo: 'Servicio de datos', publicada: '2026-12-21', organo: ORGANO });
  guardarDeFuente(db, { ...l, id: 'b-2026-1', atom_id: `boe:${evl('A')}`, fuente: 'boe', url: url('A') });
  anuncio(db, 1, { estado: 'guardado', letra: 'A', expediente: l.expediente });
  assert.equal(cruceBoe(db, HOY).solo_boe, 1);
  dePlacsp(db, 'A', l.expediente);
  assert.deepEqual([cruceBoe(db, HOY).solo_boe, cruceBoe(db, HOY).en_placsp], [0, 1]);
});

test('should_list_for_review_what_nobody_has_looked_at_and_placsp_lacks', (t) => {
  const db = temporal(t);
  dePlacsp(db, 'A', 'EXP/1');
  anuncio(db, 1, { estado: 'revisar', motivo: 'Sin enlace.' });
  const viejo = anuncio(db, 2, { estado: 'revisar', motivo: 'Sin enlace.', fecha: '2026-10-01' });
  const nuevo = anuncio(db, 3, { estado: 'revisar', motivo: 'Sin plazo.' });
  const c = cruceBoe(db, HOY).por_revisar;
  assert.deepEqual([c.total, c.items.map((a) => a.id)], [2, [nuevo, viejo]], 'los antiguos no se esconden');
  assert.deepEqual(c.items[0], {
    id: nuevo,
    fecha: '2026-12-21',
    titulo: 'Anuncio 3',
    motivo: 'Sin plazo.',
    expediente: 'EXP/3',
    fecha_limite: null,
    url: 'https://www.boe.es/diario_boe/txt.php?id=BOE-B-2026-3',
  });

  assert.equal(darPorRevisado(db, nuevo).error, null);
  assert.deepEqual(
    cruceBoe(db, HOY).por_revisar.items.map((a) => a.id),
    [viejo],
  );
  assert.equal(darPorRevisado(db, nuevo).error?.code, 'not_found');
});

test('should_tell_which_sources_bring_a_tender_and_where_to_see_it', (t) => {
  const db = temporal(t);
  const sola = dePlacsp(db, 'A', 'EXP/1');
  assert.deepEqual(
    procedencia(db, sola).map((p) => [p.fuente, p.url]),
    [['perfiles', url('A')]],
  );
  const l = licitacion({ titulo: 'Servicio de datos', publicada: '2026-12-21', organo: ORGANO });
  guardarDeFuente(db, { ...l, id: 'b-2026-7', atom_id: `boe:${evl('A')}`, fuente: 'boe', url: url('A') });
  assert.deepEqual(
    procedencia(db, sola).map((p) => [p.fuente, p.url]),
    [
      ['perfiles', url('A')],
      ['boe', 'https://www.boe.es/diario_boe/txt.php?id=BOE-B-2026-7'],
    ],
  );
  assert.deepEqual(procedencia(db, 'no-existe'), []);
});

test('should_serve_the_report_and_mark_a_notice_as_reviewed_over_http', async () => {
  const db = dbLicitaciones();
  const id = anuncio(db, 8, { estado: 'revisar', motivo: 'Sin enlace.' });
  const l = dePlacsp(db, 'A', 'EXP/1');
  const leer = async (ruta: string, metodo = 'GET') => {
    const r = await fetch(`${base}${ruta}`, { method: metodo });
    return { estado: r.status, cuerpo: (await r.json()) as Record<string, any> };
  };
  const informe = await leer('/boe');
  assert.deepEqual(
    [informe.estado, informe.cuerpo.modo, informe.cuerpo.por_revisar.total],
    [200, 'comparar', 1],
    'dice si solo compara',
  );
  assert.equal((await leer(`/boe/anuncios/${id}/revisado`, 'POST')).estado, 200);
  assert.equal((await leer(`/boe/anuncios/${id}/revisado`, 'POST')).estado, 404);
  assert.equal((await leer('/boe/anuncios/otro/revisado', 'POST')).estado, 400);
  assert.equal((await leer('/boe')).cuerpo.por_revisar.total, 0);
  for (const fuente of ['madrid', 'cataluna', 'euskadi']) {
    const { estado, cuerpo } = await leer(`/originales/${fuente}`);
    assert.deepEqual([estado, cuerpo.modo, cuerpo.licitaciones], [200, 'apagada', 0], fuente);
  }
  assert.equal((await leer('/originales/otra')).estado, 400);
  assert.deepEqual(
    (await leer(`/licitaciones/${l}`)).cuerpo.procedencia.map((p: { fuente: string }) => p.fuente),
    ['perfiles'],
  );
});
