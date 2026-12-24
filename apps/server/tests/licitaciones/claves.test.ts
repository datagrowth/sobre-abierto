import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import type { Request, Response } from 'express';
import { abrirNucleo } from '../../src/nucleo/db.js';
import { claveOrigen, clavesRepetidas, rellenarClaves } from '../../src/dominios/licitaciones/claves.js';
import { conId } from '../../src/dominios/licitaciones/http.js';
import { ID_EN_CARPETA } from '../../src/dominios/licitaciones/idLicitacion.js';
import { abrirLicitaciones, guardarLicitacion, type Db } from '../../src/dominios/licitaciones/store.js';
import { licitacion } from '../helpers/sinteticas.js';

const FICHA = 'https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&idEvl=';
const UUID = '0f0f0f0f-1111-4222-8333-abcdefabcdef';

function base(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claves-'));
  abrirNucleo(dir).close();
  let db = abrirLicitaciones(dir);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return {
    get db() {
      return db;
    },
    reiniciar() {
      db.close();
      db = abrirLicitaciones(dir);
    },
  };
}

function ejemplo(url: string | null) {
  return { ...licitacion({ titulo: 'Servicio de datos de ejemplo', publicada: '2026-10-01' }), url };
}

const claves = (db: Db) =>
  db.prepare('SELECT clave, licitacion_id FROM licitacion_claves ORDER BY clave, licitacion_id').all();

test('should_give_the_same_key_to_every_spelling_of_a_placsp_file_link', () => {
  const clave = 'placsp:Ab+/cdEFghIJklMNopQRst==';
  for (const url of [
    `${FICHA}Ab%2B%2FcdEFghIJklMNopQRst%3D%3D`,
    `${FICHA}Ab%2b%2fcdEFghIJklMNopQRst%3d%3d`,
    `${FICHA}Ab+/cdEFghIJklMNopQRst==`,
    'https://contrataciondelsectorpublico.gob.es/wps/poc?idEvl=Ab%2B%2FcdEFghIJklMNopQRst%3D%3D&uri=deeplink:detalle_licitacion',
  ])
    assert.equal(claveOrigen(url), clave, url);
  assert.notEqual(claveOrigen(`${FICHA}ab%2B%2FcdEFghIJklMNopQRst%3D%3D`), clave, 'las mayúsculas distinguen');
});

test('should_take_the_key_of_each_regional_platform_from_its_file_link', () => {
  const madrid = 'https://contratos-publicos.comunidad.madrid/contrato-publico/servicio-ejemplo-0';
  assert.equal(claveOrigen(madrid), 'madrid:servicio-ejemplo-0');
  assert.equal(claveOrigen(`${madrid}/`), 'madrid:servicio-ejemplo-0');
  const cataluna = `https://contractaciopublica.cat/ca/detall-publicacio/${UUID}/300000001`;
  assert.equal(claveOrigen(cataluna), `cataluna:${UUID}`);
  const euskadi = (lengua: string, pagina: string) =>
    `https://www.contratacion.euskadi.eus/webkpe00-kpeperfi/${lengua}/contenidos/anuncio_contratacion/expek_guk24920/${pagina}`;
  assert.equal(claveOrigen(euskadi('es', 'es_doc/index.html')), 'euskadi:expek_guk24920');
  assert.equal(claveOrigen(euskadi('eu', 'eu_doc/index.html')), 'euskadi:expek_guk24920');
  assert.equal(
    claveOrigen(`https://contractaciopublica.cat/es/detall-publicacio/${UUID.toUpperCase()}/300000099`),
    `cataluna:${UUID}`,
    'el número final cambia con cada fase',
  );
});

test('should_not_invent_a_key_for_links_that_do_not_identify_a_file', () => {
  for (const url of [
    null,
    '',
    'no es una url',
    FICHA,
    `${FICHA}x`,
    `${FICHA}Ab%2B%2FcdEFghIJklMNopQRst%3D%3D&idEvl=Otro%2FcdEFghIJklMNopQRstu%3D%3D`,
    'https://contrataciondelestado.es/wps/poc?uri=deeplink:perfilContratante&idBp=Ab%2BcdEFghIJklMNopQRstu%3D%3D',
    `${FICHA.replace('https:', 'http:')}Ab%2B%2FcdEFghIJklMNopQRst%3D%3D`,
    `${FICHA.replace('contrataciondelestado.es', 'contrataciondelestado.es.ejemplo.com')}Ab%2B%2FcdEFghIJklMNopQRst%3D%3D`,
    'https://contratos-publicos.comunidad.madrid/contrato-publico/',
    'https://contratos-publicos.comunidad.madrid/medias/pliego/download',
    'https://contractaciopublica.cat/ca/detall-publicacio/no-es-un-uuid/300000001',
    'https://www.contratacion.euskadi.eus/es_doc/index.html',
  ])
    assert.equal(claveOrigen(url), null, String(url));
});

test('should_record_the_key_when_saving_and_keep_the_previous_one_if_the_link_changes', (t) => {
  const { db } = base(t);
  const l = ejemplo(`${FICHA}AAAAAAAAAAAAAAAAAAAAAA%3D%3D`);
  guardarLicitacion(db, l);
  guardarLicitacion(db, l);
  guardarLicitacion(db, {
    ...l,
    url: `${FICHA}BBBBBBBBBBBBBBBBBBBBBB%3D%3D`,
    actualizada_en: '2026-10-02T10:00:00Z',
  });
  guardarLicitacion(db, ejemplo(null));
  assert.deepEqual(claves(db), [
    { clave: 'placsp:AAAAAAAAAAAAAAAAAAAAAA==', licitacion_id: l.id },
    { clave: 'placsp:BBBBBBBBBBBBBBBBBBBBBB==', licitacion_id: l.id },
  ]);
  assert.deepEqual(clavesRepetidas(db), []);
});

test('should_fill_the_keys_of_a_previous_database_on_start', (t) => {
  const b = base(t);
  const l = ejemplo(`${FICHA}AAAAAAAAAAAAAAAAAAAAAA%3D%3D`);
  guardarLicitacion(b.db, l);
  guardarLicitacion(b.db, ejemplo('https://www.contratacion.euskadi.eus/es_doc/index.html'));
  b.db.exec('DROP TABLE licitacion_claves; PRAGMA user_version = 23;');
  b.reiniciar();
  assert.deepEqual(claves(b.db), [{ clave: 'placsp:AAAAAAAAAAAAAAAAAAAAAA==', licitacion_id: l.id }]);
});

test('should_fill_the_keys_missing_after_going_back_to_a_version_without_them', (t) => {
  const b = base(t);
  const con = ejemplo(`${FICHA}AAAAAAAAAAAAAAAAAAAAAA%3D%3D`);
  const sin = ejemplo(`${FICHA}BBBBBBBBBBBBBBBBBBBBBB%3D%3D`);
  guardarLicitacion(b.db, con);
  guardarLicitacion(b.db, sin);
  b.db.prepare('DELETE FROM licitacion_claves WHERE licitacion_id = ?').run(sin.id);
  rellenarClaves(b.db);
  assert.equal(claves(b.db).length, 2);
});

test('should_keep_both_tenders_and_name_the_conflict_when_they_share_a_key', (t) => {
  const { db } = base(t);
  const url = `${FICHA}AAAAAAAAAAAAAAAAAAAAAA%3D%3D`;
  const [una, otra] = [ejemplo(url), ejemplo(url)];
  guardarLicitacion(db, una);
  guardarLicitacion(db, otra);
  assert.equal(db.prepare('SELECT COUNT(*) FROM licitaciones').pluck().get(), 2);
  assert.deepEqual(clavesRepetidas(db), [
    { clave: 'placsp:AAAAAAAAAAAAAAAAAAAAAA==', licitaciones: [una.id, otra.id].sort().join(',') },
  ]);
});

function pedir(id: string): number {
  let estado = 200;
  const res = {
    status(n: number) {
      estado = n;
      return res;
    },
    json: () => res,
  };
  conId(() => {})({ params: { id } } as unknown as Request, res as unknown as Response);
  return estado;
}

test('should_accept_the_ids_of_every_planned_source_in_routes_and_folders', () => {
  for (const id of [
    'p-1',
    'a-1',
    'm-1',
    'c-1k2j3h4g5f6d7s8a9q0w1e2r3',
    'k-ek_guk24920',
    'b-2026-41918',
    'x-1a2b3c4d5e6f',
  ]) {
    assert.equal(pedir(id), 200, id);
    assert.ok(ID_EN_CARPETA.test(`EXP-1 (${id})`), id);
  }
  for (const id of ['z-1', 'e-learning', 'p1', 'p-', `p-${'1'.repeat(31)}`, 'p-1/..', 'P-1']) {
    assert.equal(pedir(id), 400, id);
    assert.ok(!ID_EN_CARPETA.test(`EXP-1 (${id})`), id);
  }
});
