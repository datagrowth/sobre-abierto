import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { abrirNucleo } from '../../src/nucleo/db.js';
import { ok } from '../../src/nucleo/result.js';
import { FUENTES } from '../../src/dominios/licitaciones/placsp/fuentes.js';
import { reprocesarLotes } from '../../src/dominios/licitaciones/prefiltro.js';
import { sincronizarFuente, type Descargar } from '../../src/dominios/licitaciones/sincronizar.js';
import { abrirLicitaciones, syncEstado, type Db } from '../../src/dominios/licitaciones/store.js';

const fuente = FUENTES.perfiles;
const ahora = Date.parse('2026-10-02T10:00:00Z');
const fecha = (hora: number) => `2026-10-01T${hora}:00:00Z`;
const validador = (hora: number) => new Date(fecha(hora)).toUTCString();
const urls = [fuente.feed, ...[2, 3, 4, 5].map((n) => new URL(`pagina${n}.atom`, fuente.feed).href)];

function baseTemporal(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recuperacion-'));
  abrirNucleo(dir).close();
  let db = abrirLicitaciones(dir);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return {
    db,
    reiniciar() {
      db.close();
      db = abrirLicitaciones(dir);
      return db;
    },
  };
}

function entrada(id: number, hora: number) {
  return `<entry>
    <id>https://contrataciondelestado.es/sindicacion/licitacionesPerfilContratante/${id}</id>
    <title>Servicio de datos ${id}</title><updated>${fecha(hora)}</updated>
    <ContractFolderStatus>
      <ContractFolderID>EXP-${id}</ContractFolderID><ContractFolderStatusCode>PUB</ContractFolderStatusCode>
      <ProcurementProject><TypeCode>2</TypeCode></ProcurementProject>
      <TenderingProcess><TenderSubmissionDeadlinePeriod><EndDate>2026-10-30</EndDate></TenderSubmissionDeadlinePeriod></TenderingProcess>
    </ContractFolderStatus>
  </entry>`;
}

function pagina(hora: number, contenido: string, siguiente?: string) {
  return {
    lastModified: validador(hora),
    xml: `<feed xmlns="http://www.w3.org/2005/Atom">
      <id>${fuente.feed}</id><title>Perfiles</title><updated>${fecha(hora)}</updated>
      ${siguiente ? `<link rel="next" href="${siguiente}"/>` : ''}
      ${contenido}
    </feed>`,
  };
}

// La marca previa es de las 13 h. Solo la quinta página alcanza el solape de una hora.
const anterior: Descargar = async () => ok(pagina(13, entrada(6, 13) + entrada(7, 11)));
const cincoPaginas: Descargar = async (url, desde) => {
  const i = urls.indexOf(url);
  assert.ok(i >= 0, `URL inesperada: ${url}`);
  if (i === 0 && desde === validador(18)) return ok(null);
  const solape = i === 4 ? entrada(6, 13) + entrada(7, 11) : '';
  return ok(pagina(18 - i, entrada(i + 1, 18 - i) + solape, urls[i + 1]));
};

function marca(db: Db) {
  const { hasta, last_modified } = syncEstado(db, fuente.id);
  return { hasta, last_modified };
}

test('should_keep_the_confirmed_watermark_and_validator_when_the_page_budget_runs_out', async (t) => {
  const { db } = baseTemporal(t);
  await sincronizarFuente(db, fuente, 2, anterior);
  assert.deepEqual(marca(db), { hasta: fecha(13), last_modified: validador(13) });
  const r = await sincronizarFuente(db, fuente, 2, cincoPaginas);
  assert.equal(r.error, null);
  assert.equal(r.paginas, 2);
  assert.deepEqual(r.cambiadas, ['p-1', 'p-2']);
  assert.deepEqual(marca(db), { hasta: fecha(13), last_modified: validador(13) });
});

test('should_resume_five_pages_across_restarts_even_when_the_head_would_return_304', async (t) => {
  const base = baseTemporal(t);
  const completa = baseTemporal(t).db;
  for (const db of [completa, base.db]) await sincronizarFuente(db, fuente, 2, anterior);
  const referencia = await sincronizarFuente(completa, fuente, 5, cincoPaginas);
  assert.equal(referencia.paginas, 5);
  assert.deepEqual(referencia.cambiadas, ['p-1', 'p-2', 'p-3', 'p-4', 'p-5']);
  let db = base.db;
  const cambiadas: string[] = [];
  for (let turno = 0; turno < 5; turno++) {
    if (turno) db = base.reiniciar();
    const r = await sincronizarFuente(db, fuente, 2, cincoPaginas);
    assert.equal(r.error, null);
    assert.ok(r.paginas <= 2);
    cambiadas.push(...r.cambiadas);
  }
  assert.deepEqual(cambiadas, referencia.cambiadas);
  const datos = (db: Db) => db.prepare('SELECT id, datos FROM licitaciones ORDER BY id').all();
  assert.deepEqual(datos(db), datos(completa));
  assert.deepEqual(marca(db), { hasta: fecha(18), last_modified: validador(18) });
});

const abierta: Descargar = async () => ok(pagina(18, entrada(1, 18)));

async function interrumpirAntesDelPrefiltro(t: TestContext) {
  const base = baseTemporal(t);
  const r = await sincronizarFuente(base.db, fuente, 2, abierta);
  assert.deepEqual(r.cambiadas, ['p-1']);
  // El proceso cae tras confirmar la página y antes de pasar el prefiltro.
  const db = base.reiniciar();
  assert.deepEqual(db.prepare('SELECT id FROM licitaciones').all(), [{ id: 'p-1' }]);
  return db;
}

function comprobarCandidata(db: Db) {
  assert.deepEqual(db.prepare('SELECT licitacion_id, estado FROM oportunidades').all(), [
    { licitacion_id: 'p-1', estado: 'candidata' },
  ]);
}

test('should_recover_an_open_candidate_on_normal_startup_after_a_crash_before_prefiltering', async (t) => {
  const db = await interrumpirAntesDelPrefiltro(t);
  reprocesarLotes(db, ahora);
  comprobarCandidata(db);
  assert.equal(reprocesarLotes(db, ahora), 0);
});

test('should_retry_pending_prefiltering_on_an_unchanged_feed_after_startup_reprocessing_fails', async (t) => {
  const db = await interrumpirAntesDelPrefiltro(t);
  // El worker registra el fallo de arranque y sigue con las vueltas incrementales.
  db.pragma('query_only = ON');
  assert.throws(() => reprocesarLotes(db, ahora), { code: 'SQLITE_READONLY' });
  db.pragma('query_only = OFF');
  const r = await sincronizarFuente(db, fuente, 2, abierta);
  assert.equal(r.error, null);
  assert.deepEqual(r.cambiadas, []);
  const { aplicarEfectosIngesta } = await import('../../src/dominios/licitaciones/efectosIngesta.js');
  assert.equal(aplicarEfectosIngesta(db, ahora).data?.candidatas, 1);
  assert.equal(aplicarEfectosIngesta(db, ahora).data?.candidatas, 0);
  comprobarCandidata(db);
});
