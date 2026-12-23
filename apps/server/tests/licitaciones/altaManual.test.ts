// Añadir a mano lo que ninguna fuente trae: primero se busca si ya está, entra en Por revisar y, cuando llega por una fuente
// oficial, queda una sola con lo oficial por delante y con el trabajo hecho.
import { test, after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { LicitacionData } from '../../src/dominios/licitaciones/placsp/mapper.js';
import type { ItemRevision } from '../../src/dominios/licitaciones/revision.js';
import { licitacion } from '../helpers/sinteticas.js';
import { escucharLocal } from '../helpers/servidorLocal.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alta-manual-'));
const conocimiento = path.join(tmp, 'conocimiento');
fs.mkdirSync(conocimiento);
process.env.PLATAFORMA_DATA_DIR = path.join(tmp, 'datos');
process.env.VAULT_PATH = conocimiento;
process.env.SALIDAS_DIR = path.join(tmp, 'salidas');
process.env.HERMES_VAULT_CONFIG_PATH = path.join(tmp, '__no_config__.json');
process.env.LICITACIONES_ACTIVO = '0';
process.env.NODE_ENV = 'test';
process.env.HOME = tmp;

const express = (await import('express')).default;
const { iniciarNucleo, cerrarNucleo } = await import('../../src/nucleo/contexto.js');
const { dbLicitaciones, cerrarDbLicitaciones } = await import('../../src/dominios/licitaciones/db.js');
const { obtenerLicitacion } = await import('../../src/dominios/licitaciones/store.js');
const { guardarDeFuente, procedencia } = await import('../../src/dominios/licitaciones/observaciones.js');
const { rutasLicitaciones } = await import('../../src/dominios/licitaciones/rutas.js');
const { subirPliego } = await import('../../src/dominios/licitaciones/pliegosSubida.js');
const { avisoSinComprobar, completitudPliegos } = await import('../../src/dominios/licitaciones/pliegosCompletitud.js');
const { hoyLicitaciones } = await import('../../src/dominios/licitaciones/hoy.js');
const { carpetaSalidas } = await import('../../src/dominios/licitaciones/propuestas/borrador.js');
const { raicesActuales } = await import('../../src/nucleo/salidas.js');

iniciarNucleo();
const db = dbLicitaciones();
let server: http.Server;
let base = '';

before(() => {
  const app = express();
  app.use(express.json());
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
beforeEach(() =>
  db.exec(
    'DELETE FROM pliegos; DELETE FROM oportunidades; DELETE FROM licitacion_fuentes; DELETE FROM licitacion_claves; DELETE FROM licitaciones',
  ),
);

const EVL = 'Ab+/cdEFghIJklMNopQRst==';
const ficha = (idEvl: string) =>
  `https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&idEvl=${encodeURIComponent(idEvl)}`;
const FORMULARIO = {
  expediente: 'EJ 12/2027',
  titulo: 'Panel de datos turísticos de Isla Ejemplo',
  organo: 'Patronato de Turismo de Isla Ejemplo',
  enlace: ficha(EVL),
  fecha_limite: '2099-02-15T14:00',
  importe: 45_000.5,
  cpvs: ['72300000-8', '79310000'],
};

type Coincidencia = { id: string; expediente: string; titulo: string; organo: string };
type Alta = { nueva: boolean; id?: string; por?: string; coincidencias?: Coincidencia[]; message?: string };
async function anadir(cambios: Record<string, unknown> = {}): Promise<{ status: number; body: Alta }> {
  const r = await fetch(`${base}/alta-manual`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...FORMULARIO, ...cambios }),
  });
  return { status: r.status, body: (await r.json()) as Alta };
}
async function leer<T>(ruta: string, params: Record<string, string> = {}): Promise<{ status: number; body: T }> {
  const r = await fetch(`${base}${ruta}?${new URLSearchParams(params)}`);
  return { status: r.status, body: (await r.json()) as T };
}
type Busqueda = { por: string; coincidencias: Coincidencia[]; total: number };
const buscar = (params: Record<string, string>) => leer<Busqueda>('/alta-manual', params);
const cuantas = () => db.prepare('SELECT COUNT(*) FROM licitaciones').pluck().get();

function oficial(cambios: Partial<LicitacionData> = {}): LicitacionData {
  const l = licitacion({
    titulo: 'Servicio de panel de datos turísticos',
    publicada: '2026-12-01',
    limite: '2099-02-20T14:00:00',
    organo: { nombre: 'Patronato de Turismo de Isla Ejemplo', nif: 'Q0000001H' },
  });
  return { ...l, url: ficha(EVL), expediente: 'EJ-12/2027', ...cambios };
}

test('should_add_a_tender_by_hand_and_keep_it_in_por_revisar_whatever_the_filters', async () => {
  // Act
  const r = await anadir();

  // Assert
  assert.equal(r.status, 201);
  assert.equal(r.body.nueva, true);
  const id = r.body.id!;
  assert.match(id, /^x-[0-9a-f]{12}$/);
  const l = obtenerLicitacion(db, id)!;
  assert.deepEqual(
    [l.expediente, l.titulo, l.organo_nombre, l.fecha_limite, l.presupuesto_sin_iva, l.cpvs, l.estado, l.fuente],
    [
      FORMULARIO.expediente,
      FORMULARIO.titulo,
      FORMULARIO.organo,
      '2099-02-15T14:00:00',
      45_000.5,
      ',72300000,79310000,',
      'PUB',
      'manual',
    ],
  );
  const lista = await leer<{ items: ItemRevision[] }>('/revision', { cpv: '45', importe_min: '900000', tipos: '3' });
  assert.deepEqual(
    lista.body.items.map((x) => [x.id, x.a_mano]),
    [[id, true]],
  );
});

test('should_add_it_with_only_what_identifies_it', async () => {
  const r = await anadir({ enlace: '', fecha_limite: null, importe: null, cpvs: [] });

  assert.equal(r.status, 201);
  const l = obtenerLicitacion(db, r.body.id!)!;
  assert.deepEqual([l.url, l.fecha_limite, l.presupuesto_sin_iva, l.cpvs], [null, null, null, '']);
  const lista = await leer<{ items: ItemRevision[] }>('/revision', { cpv: '45' });
  assert.equal(lista.body.items.length, 1, 'sin plazo también está en Por revisar');
});

test('should_find_the_tender_by_its_link_and_never_add_it_twice', async () => {
  // Arrange
  const l = oficial();
  guardarDeFuente(db, l);

  // Act
  const busqueda = await buscar({ enlace: `${ficha(EVL)}&otro=1` });
  const alta = await anadir({ expediente: 'OTRO/1', organo: 'Otro órgano', vistas: [l.id] });

  // Assert
  assert.deepEqual(
    [busqueda.body.por, busqueda.body.total, busqueda.body.coincidencias.map((x) => x.id)],
    ['enlace', 1, [l.id]],
  );
  assert.equal(alta.status, 200);
  assert.deepEqual([alta.body.nueva, alta.body.por, alta.body.coincidencias?.[0]?.id], [false, 'enlace', l.id]);
  assert.equal(cuantas(), 1);
});

test('should_find_the_same_file_number_and_let_a_person_decide_if_it_is_another', async () => {
  // Arrange: el mismo número en dos órganos
  const suya = oficial({ url: null, expediente: 'ej12 / 2027' });
  const ajena = oficial({
    url: null,
    organo: { nombre: 'Ayuntamiento de Villaejemplo', nif: null, dir3: null, ciudad: null },
  });
  guardarDeFuente(db, suya);
  guardarDeFuente(db, { ...ajena, expediente: 'EJ12/2027' });

  // Act
  const busqueda = await buscar({ expediente: ' EJ 12/2027 ' });
  const repetida = await anadir({ enlace: null });
  const otroOrgano = await anadir({ enlace: null, organo: 'Consorcio de Ejemplo' });
  const distinta = await anadir({ enlace: null, vistas: [suya.id] });

  // Assert
  assert.equal(busqueda.body.por, 'expediente');
  assert.deepEqual(busqueda.body.coincidencias.map((x) => x.id).sort(), [suya.id, ajena.id].sort());
  assert.deepEqual(
    [repetida.status, repetida.body.nueva, repetida.body.por, repetida.body.coincidencias?.map((x) => x.id)],
    [200, false, 'expediente', [suya.id]],
  );
  assert.equal(otroOrgano.status, 201, 'varios órganos usan el mismo número');
  assert.equal(distinta.status, 201);
  assert.equal(cuantas(), 4);
});

test('should_say_that_nothing_matches', async () => {
  assert.deepEqual((await buscar({ enlace: ficha(EVL) })).body, { por: 'enlace', coincidencias: [], total: 0 });
  assert.equal((await buscar({})).status, 400);
});

test('should_only_accept_a_link_that_identifies_the_tender', async () => {
  // Con otro no se reconocería cuando llegara por una fuente oficial.
  const enlace = 'https://contrataciondelestado.es/wps/portal/plataforma';
  for (const r of [await buscar({ enlace }), await anadir({ enlace })]) {
    assert.equal(r.status, 400);
    assert.match((r.body as { message?: string }).message!, /idEvl/);
  }
  assert.equal(cuantas(), 0);
});

test('should_ask_about_the_same_buyer_even_if_the_search_did_not_show_it_or_the_name_varies', async () => {
  // Arrange: un número muy repetido, y la que importa es la más antigua
  const organo = { nombre: 'Patronato Insular de Turismo de Isla Ejemplo', nif: null, dir3: null, ciudad: null };
  const suya = oficial({ url: null, organo, actualizada_en: '2020-01-01T10:00:00Z' });
  guardarDeFuente(db, suya);
  for (let i = 0; i < 25; i++) {
    const otro = { ...organo, nombre: `Ayuntamiento de Ejemplo ${i}` };
    guardarDeFuente(db, oficial({ url: null, organo: otro }));
  }

  // Act
  const { body } = await buscar({ expediente: 'EJ-12/2027' });
  const vistas = body.coincidencias.map((x) => x.id);
  const alta = await anadir({ enlace: null, expediente: 'EJ-12/2027', vistas });
  const segura = await anadir({ enlace: null, expediente: 'EJ-12/2027', vistas: [...vistas, suya.id] });

  // Assert
  assert.deepEqual([body.total, vistas.length, vistas.includes(suya.id)], [26, 20, false]);
  assert.deepEqual([alta.status, alta.body.coincidencias?.map((x) => x.id)], [200, [suya.id]]);
  assert.equal(segura.status, 201);
});

test('should_reject_links_outside_the_known_platforms_and_impossible_data', async () => {
  const malos: Record<string, unknown>[] = [
    { enlace: 'https://ejemplo.invalid/licitacion/1' },
    { enlace: 'http://contrataciondelestado.es/wps/poc' },
    { enlace: 'javascript:alert(1)' },
    { enlace: 'https://contrataciondelestado.es@ejemplo.invalid/' },
    { fecha_limite: '2027-02-30T10:00' },
    { fecha_limite: '15/02/2027' },
    { importe: -1 },
    { importe: '45000' },
    { cpvs: ['723'] },
    { expediente: '  ' },
    { titulo: '' },
    { organo: undefined },
  ];
  for (const cambios of malos) {
    const r = await anadir(cambios);
    assert.equal(r.status, 400, JSON.stringify(cambios));
    assert.ok(r.body.message, 'dice qué falla');
  }
  assert.equal((await buscar({ enlace: 'https://ejemplo.invalid/licitacion/1' })).status, 400);
  assert.equal(cuantas(), 0);
});

test('should_merge_into_one_when_an_official_source_brings_it', async () => {
  // Arrange: añadida a mano, con trabajo hecho
  const { id } = (await anadir()).body;
  db.prepare("UPDATE oportunidades SET estado = 'en_preparacion', notas = 'Va muy bien' WHERE licitacion_id = ?").run(
    id,
  );
  const subido = await subirPliego(
    db,
    conocimiento,
    id!,
    { nombre: 'PCAP.pdf', datos: Buffer.from('%PDF-1.7\n1 0 obj\nendobj\n%%EOF', 'latin1'), campos: {} },
    'Persona A',
  );
  assert.equal(subido.error, null);

  // Act: llega con fecha anterior al alta, como lo que se recupera de un mes ya cerrado
  const l = oficial({ presupuesto_sin_iva: null, cpvs: ['79340000'] });
  const r = guardarDeFuente(db, l);

  // Assert: una sola, con lo oficial por delante y lo escrito a mano donde no dice nada
  assert.deepEqual(r, { id, guardado: 'actualizada' });
  assert.equal(cuantas(), 1);
  const fila = obtenerLicitacion(db, id!)!;
  assert.deepEqual(
    [fila.expediente, fila.titulo, fila.organo_nif, fila.fecha_limite, fila.cpvs, fila.presupuesto_sin_iva],
    [l.expediente, l.titulo, l.organo.nif, l.fecha_limite, ',79340000,', FORMULARIO.importe],
  );
  assert.deepEqual(db.prepare('SELECT estado, notas FROM oportunidades WHERE licitacion_id = ?').get(id), {
    estado: 'en_preparacion',
    notas: 'Va muy bien',
  });
  assert.equal(db.prepare('SELECT COUNT(*) FROM pliegos WHERE licitacion_id = ?').pluck().get(id), 1);
  assert.deepEqual(
    procedencia(db, id!)
      .map((p) => p.fuente)
      .sort(),
    ['manual', 'perfiles'],
  );
  const adjudicada = guardarDeFuente(db, { ...l, estado: 'ADJ', actualizada_en: '2026-12-05T10:00:00Z' });
  assert.equal(adjudicada.id, id);
  assert.equal(obtenerLicitacion(db, id!)!.estado, 'ADJ');
});

test('should_keep_writing_the_offer_in_the_same_folder_when_the_file_number_changes', async () => {
  // Arrange: ya hay algo escrito con el expediente que se tecleó
  const { id } = (await anadir()).body;
  const carpeta = carpetaSalidas(obtenerLicitacion(db, id!)!);
  const abs = path.join(raicesActuales().salidas!, ...carpeta.split('/').slice(1));
  assert.match(carpeta, /EJ 12-2027/);

  // Act
  const antes = await corregir(id!, { expediente: 'EJ 13/2027' });
  const sinNada = carpetaSalidas(obtenerLicitacion(db, id!)!);
  await corregir(id!, {});
  fs.mkdirSync(abs, { recursive: true });
  await corregir(id!, { expediente: 'EJ 13/2027' });
  const corregida = carpetaSalidas(obtenerLicitacion(db, id!)!);
  guardarDeFuente(db, oficial({ expediente: '2027/0012' }));

  // Assert
  assert.equal(antes.status, 200);
  assert.match(sinNada, /EJ 13-2027/, 'sin nada escrito, vale el corregido');
  assert.equal(corregida, carpeta);
  assert.equal(obtenerLicitacion(db, id!)!.expediente, '2027/0012');
  assert.equal(carpetaSalidas(obtenerLicitacion(db, id!)!), carpeta);
});

test('should_ask_for_the_documents_instead_of_promising_to_look_for_them', async () => {
  // Arrange
  const { id } = (await anadir()).body;
  db.prepare("UPDATE oportunidades SET estado = 'en_preparacion' WHERE licitacion_id = ?").run(id);

  // Act
  const c = completitudPliegos(db, id!)!;
  const hoy = JSON.stringify(hoyLicitaciones(db, '2026-01-01T00:00:00Z'));

  // Assert
  assert.deepEqual([c.completa, c.sin_comprobar, c.a_mano], [null, true, true]);
  assert.match(avisoSinComprobar(c), /añadió a mano.*súbelos/i);
  assert.doesNotMatch(avisoSinComprobar(c), /se revisa sola/);
  assert.match(hoy, /añadida a mano/i);

  const pdf = { nombre: 'PCAP.pdf', datos: Buffer.from('%PDF-1.7\n1 0 obj\nendobj\n%%EOF', 'latin1'), campos: {} };
  assert.equal((await subirPliego(db, conocimiento, id!, pdf, 'Persona A')).error, null);
  assert.doesNotMatch(
    JSON.stringify(hoyLicitaciones(db, '2026-01-01T00:00:00Z')),
    /añadida a mano/i,
    'ya están subidos',
  );

  guardarDeFuente(db, oficial());
  assert.equal(completitudPliegos(db, id!)!.a_mano, false, 'desde que llega de una fuente, se revisa como las demás');
});

async function corregir(id: string, cambios: Record<string, unknown>): Promise<{ status: number; body: Alta }> {
  const r = await fetch(`${base}/alta-manual/${id}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...FORMULARIO, ...cambios }),
  });
  return { status: r.status, body: (await r.json()) as Alta };
}

test('should_correct_what_was_typed_and_forget_the_wrong_link', async () => {
  // Arrange: con el enlace de otra licitación
  const { id } = (await anadir()).body;
  const bueno = ficha('Zz+/cdEFghIJklMNopQRst==');

  // Act
  const r = await corregir(id!, { enlace: bueno, titulo: 'Título bueno', fecha_limite: '2099-03-01T10:00', cpvs: [] });

  // Assert
  assert.deepEqual([r.status, r.body.id], [200, id]);
  const l = obtenerLicitacion(db, id!)!;
  assert.deepEqual(
    [l.titulo, l.fecha_limite, l.url, l.cpvs, l.fuente],
    ['Título bueno', '2099-03-01T10:00:00', bueno, '', 'manual'],
  );
  assert.equal(guardarDeFuente(db, oficial()).guardado, 'nueva', 'la del enlace equivocado es otra licitación');
  assert.equal(guardarDeFuente(db, { ...oficial(), url: bueno }).id, id);
});

test('should_not_correct_what_an_official_source_has_already_brought', async () => {
  // Arrange
  const { id } = (await anadir()).body;
  const otra = oficial({ url: ficha('Zz+/cdEFghIJklMNopQRst==') });
  guardarDeFuente(db, otra);

  // Act
  const conEnlaceDeOtra = await corregir(id!, { enlace: otra.url });
  guardarDeFuente(db, oficial());
  const yaOficial = await corregir(id!, { titulo: 'Tarde' });

  // Assert
  assert.equal(conEnlaceDeOtra.status, 409);
  assert.match(conEnlaceDeOtra.body.message!, /ese enlace/);
  assert.equal(yaOficial.status, 409);
  assert.equal(obtenerLicitacion(db, id!)!.titulo, 'Servicio de panel de datos turísticos');
  assert.equal((await corregir('x-000000000000', {})).status, 404);
  assert.equal((await corregir(otra.id, {})).status, 409, 'la que nunca se añadió a mano, tampoco');
});
