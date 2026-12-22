import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { on } from 'node:events';
import { test, type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { abrirNucleo } from '../../src/nucleo/db.js';
import { leerPaginaMadrid } from '../../src/dominios/licitaciones/madrid/pagina.js';
import { sincronizarMadrid, type DescargarMadrid } from '../../src/dominios/licitaciones/madrid/sincronizar.js';
import { guardarDeFuente } from '../../src/dominios/licitaciones/observaciones.js';
import {
  abrirLicitaciones,
  guardarSyncEstado,
  obtenerLicitacion,
  syncEstado,
  type Db,
} from '../../src/dominios/licitaciones/store.js';
import type { DesdeIngesta } from '../../src/dominios/licitaciones/protocolo.js';
import { datosDeIngesta } from '../helpers/ingesta.js';
import { licitacion } from '../helpers/sinteticas.js';

// Entradas inventadas con la forma de las del feed de la Comunidad de Madrid.
const FEED = 'https://contratos-publicos.comunidad.madrid/feed/licitaciones2';
const FICHA = 'https://contratos-publicos.comunidad.madrid/contrato-publico';
const ATOM = 'https://agregacion.contrataciondelsectorpublico.gob.es/coleccion/licitaciones/121/entry';
type Entrada = { n: number; hora: string; estado?: string; plazo?: string; url?: string; id?: string };

const entrada = ({ n, hora, estado = 'PUB', plazo = '2027-01-12', url = `${FICHA}/servicio-${n}`, id }: Entrada) => `
  <entry>
    <id>${id ?? `${ATOM}/${n}`}</id>
    <link href="${url}"></link>
    <title>Servicio ${n}</title>
    <updated>${hora}+02:00</updated>
    <cac-place-ext:ContractFolderStatus xmlns:cac="urn:dgpe:names:draft:codice:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:dgpe:names:draft:codice:schema:xsd:CommonBasicComponents-2" xmlns:cbc-place-ext="urn:dgpe:names:draft:codice-place-ext:schema:xsd:CommonBasicComponents-2" xmlns:cac-place-ext="urn:dgpe:names:draft:codice-place-ext:schema:xsd:CommonAggregateComponents-2">
      <cbc:ContractFolderID>A/SER-${n}/2026</cbc:ContractFolderID>
      <cbc-place-ext:ContractFolderStatusCode>${estado}</cbc-place-ext:ContractFolderStatusCode>
      <cac-place-ext:LocatedContractingParty><cac:Party><cac:PartyName><cbc:Name>
        <![CDATA[Consejería de Ejemplo]]>
      </cbc:Name></cac:PartyName></cac:Party></cac-place-ext:LocatedContractingParty>
      <cac:ProcurementProject><cbc:Name><![CDATA[Servicio de datos ${n}
]]></cbc:Name><cbc:TypeCode>2</cbc:TypeCode>
        <cac:RequiredCommodityClassification><cbc:ItemClassificationCode>72310000</cbc:ItemClassificationCode></cac:RequiredCommodityClassification>
        <cac:RealizedLocation><cbc:CountrySubentityCode>ES300</cbc:CountrySubentityCode></cac:RealizedLocation>
      </cac:ProcurementProject>
      <cac:TenderingProcess><cbc:ProcedureCode>1</cbc:ProcedureCode>
        <cac:TenderSubmissionDeadlinePeriod><cbc:EndDate>${plazo}</cbc:EndDate><cbc:EndTime>14:00:00</cbc:EndTime></cac:TenderSubmissionDeadlinePeriod>
      </cac:TenderingProcess>
    </cac-place-ext:ContractFolderStatus>
  </entry>`;

const pagina = (
  entradas: (Entrada | string)[],
  siguiente: string | null = null,
) => `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:at="http://purl.org/atompub/tombstones/1.0">
  <id>${FEED}</id>
  ${siguiente ? `<link rel="next" href='${siguiente}' />` : ''}
  <updated>2026-12-20T10:00:00+02:00</updated>${entradas.map((e) => (typeof e === 'string' ? e : entrada(e))).join('')}
</feed>`;

function abrir(t: TestContext): { db: Db; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'madrid-'));
  abrirNucleo(dir).close();
  const db = abrirLicitaciones(dir);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { db, dir };
}
const base = (t: TestContext) => abrir(t).db;

/** Las páginas en orden; como el feed real, tras la última sigue dando páginas vacías que enlazan a otra. */
function servir(paginas: (Entrada | string)[][]): { descargar: DescargarMadrid; pedidas: string[] } {
  const pedidas: string[] = [];
  const url = (i: number) => (i ? `${FEED}/${i}` : FEED);
  return {
    pedidas,
    descargar: async (u) => {
      pedidas.push(u);
      const i = u === FEED ? 0 : Number(u.slice(FEED.length + 1));
      return { data: pagina(paginas[i] ?? [], url(i + 1)), error: null };
    },
  };
}
const AHORA = Date.parse('2026-12-20T12:00:00Z');
const opciones = (descargar: DescargarMadrid, comparar = false) => ({
  comparar,
  descargar,
  ahora: () => AHORA,
  pausaMs: 0,
});
const ids = (db: Db) => db.prepare('SELECT id FROM licitaciones ORDER BY id').pluck().all();

test('should_read_the_feed_times_as_peninsular_whatever_offset_they_declare', () => {
  const r = leerPaginaMadrid(
    pagina([
      { n: 1, hora: '2026-12-18T09:30:00' },
      { n: 2, hora: '2026-07-01T09:30:00' },
    ]),
  );
  assert.ok(r.data);
  assert.deepEqual(
    r.data.altas.map((l) => [l.id, l.fuente, new Date(l.actualizada_en).toISOString()]),
    [
      ['m-1', 'madrid', '2026-12-18T08:30:00.000Z'],
      ['m-2', 'madrid', '2026-07-01T07:30:00.000Z'],
    ],
  );
  const [l] = r.data.altas;
  assert.deepEqual(
    [l!.titulo, l!.organo.nombre, l!.fecha_limite, l!.url],
    ['Servicio de datos 1', 'Consejería de Ejemplo', '2027-01-12T14:00:00', `${FICHA}/servicio-1`],
  );
});

test('should_count_apart_the_entries_it_cannot_identify', () => {
  const r = leerPaginaMadrid(
    pagina([
      { n: 1, hora: '2026-12-18T09:30:00' },
      { n: 2, hora: '2026-12-18T09:20:00', id: 'https://otra.example/entry/2' },
      { n: 3, hora: 'ayer' },
      { n: 4, hora: '2026-12-18T09:10:00', url: 'https://otra.example/servicio-4' },
    ]),
  );
  assert.deepEqual([r.data?.altas.map((l) => l.id), r.data?.errores], [['m-1'], 3]);
});

test('should_load_the_whole_window_the_first_time_and_stop_at_its_empty_end', async (t) => {
  const db = base(t);
  const { descargar, pedidas } = servir([
    [{ n: 3, hora: '2026-12-18T09:00:00' }],
    [{ n: 2, hora: '2026-12-15T09:00:00' }],
    [{ n: 1, hora: '2026-12-10T09:00:00' }],
  ]);
  const r = await sincronizarMadrid(db, opciones(descargar));
  assert.deepEqual([r.error, r.paginas, r.entradas, r.cambiadas], [null, 3, 3, ['m-3', 'm-2', 'm-1']]);
  assert.equal(pedidas.length, 4);
  const s = syncEstado(db, 'madrid');
  assert.deepEqual(
    [s.hasta, s.cobertura_desde].map((x) => new Date(x!).toISOString()),
    ['2026-12-18T08:00:00.000Z', '2026-12-10T08:00:00.000Z'],
  );
  assert.ok(s.ultima_consulta_exitosa);
});

test('should_only_ask_for_what_is_newer_than_its_mark_with_an_hour_of_margin', async (t) => {
  const db = base(t);
  const paginas: Entrada[][] = [[{ n: 1, hora: '2026-12-18T09:00:00' }], [{ n: 0, hora: '2026-12-10T09:00:00' }]];
  await sincronizarMadrid(db, opciones(servir(paginas).descargar));

  const nuevas = servir([
    [
      { n: 2, hora: '2026-12-18T11:00:00' },
      { n: 1, hora: '2026-12-18T09:00:00' },
    ],
    [{ n: 5, hora: '2026-12-18T07:59:00' }],
    [{ n: 0, hora: '2026-12-10T09:00:00' }],
  ]);
  const r = await sincronizarMadrid(db, opciones(nuevas.descargar));
  assert.deepEqual([r.error, r.cambiadas, nuevas.pedidas.length], [null, ['m-2', 'm-5'], 2]);
  assert.equal(new Date(syncEstado(db, 'madrid').cobertura_desde!).toISOString(), '2026-12-10T08:00:00.000Z');
});

test('should_not_move_the_mark_when_a_page_fails_and_should_keep_what_it_read', async (t) => {
  const db = base(t);
  const { descargar } = servir([[{ n: 2, hora: '2026-12-18T09:00:00' }], [{ n: 1, hora: '2026-12-15T09:00:00' }]]);
  const cortada: DescargarMadrid = async (u) =>
    u === FEED
      ? descargar(u)
      : { data: null, error: { code: 'madrid_http_503', message: 'No disponible.', reintentarDespuesMs: 90_000 } };
  const r = await sincronizarMadrid(db, opciones(cortada));
  assert.deepEqual([r.cambiadas, r.reintentarDespuesMs], [['m-2'], 90_000]);
  assert.match(r.error!, /^madrid_http_503/);
  const s = syncEstado(db, 'madrid');
  assert.deepEqual([s.hasta, s.ultima_consulta_exitosa], [null, null]);

  assert.equal((await sincronizarMadrid(db, opciones(descargar))).error, null);
  assert.deepEqual(ids(db), ['m-1', 'm-2']);
});

test('should_not_take_an_empty_feed_or_another_document_for_no_news', async (t) => {
  const db = base(t);
  const vacio = await sincronizarMadrid(db, opciones(servir([]).descargar));
  assert.match(vacio.error!, /^atom_vacio/);
  const web = await sincronizarMadrid(
    db,
    opciones(async () => ({ data: '<html><body>Mantenimiento</body></html>', error: null })),
  );
  assert.match(web.error!, /^atom_invalido/);
  assert.equal(syncEstado(db, 'madrid').hasta, null);
});

test('should_stop_trusting_the_feed_when_it_cannot_read_more_than_one_in_twenty_entries', async (t) => {
  const db = base(t);
  const rara = { n: 99, hora: '2026-12-18T08:00:00', id: 'https://otra.example/99' };
  const buenas = (n: number) => Array.from({ length: n }, (_, i) => ({ n: i + 1, hora: '2026-12-18T09:00:00' }));

  const muchas = await sincronizarMadrid(db, opciones(servir([[...buenas(10), rara]]).descargar));
  assert.match(muchas.error!, /^entradas_ilegibles/);
  assert.equal(syncEstado(db, 'madrid').hasta, null);
  assert.equal(ids(db).length, 10, 'lo que se entiende se guarda');

  const pocas = await sincronizarMadrid(db, opciones(servir([[...buenas(20), rara]]).descargar));
  assert.deepEqual([pocas.error, pocas.errores], [null, 1]);
  assert.ok(syncEstado(db, 'madrid').hasta);
});

test('should_admit_a_gap_when_the_window_no_longer_reaches_the_mark', async (t) => {
  const db = base(t);
  guardarSyncEstado(db, {
    ...syncEstado(db, 'madrid'),
    hasta: '2026-11-01T08:00:00.000Z',
    cobertura_desde: '2026-10-01T08:00:00.000Z',
  });
  const r = await sincronizarMadrid(
    db,
    opciones(servir([[{ n: 2, hora: '2026-12-18T09:00:00' }], [{ n: 1, hora: '2026-12-08T09:00:00' }]]).descargar),
  );
  assert.equal(r.error, null);
  const s = syncEstado(db, 'madrid');
  assert.deepEqual(
    [s.hasta, s.cobertura_desde].map((x) => new Date(x!).toISOString()),
    ['2026-12-18T08:00:00.000Z', '2026-12-08T08:00:00.000Z'],
    'de lo anterior no se puede decir que esté todo',
  );
});

test('should_join_the_tender_that_the_platform_already_aggregated', async (t) => {
  const db = base(t);
  const copia = licitacion({ titulo: 'Copia', publicada: '2026-12-16', limite: '2027-01-12T14:00:00' });
  guardarDeFuente(db, { ...copia, id: 'a-7', atom_id: 'atom:a-7', fuente: 'agregadas', url: `${FICHA}/servicio-1` });
  const { descargar } = servir([[{ n: 1, hora: '2026-12-18T09:00:00', plazo: '2027-01-20' }]]);
  const r = await sincronizarMadrid(db, opciones(descargar));
  assert.deepEqual([r.cambiadas, ids(db)], [['a-7'], ['a-7']]);
  const fila = obtenerLicitacion(db, 'a-7')!;
  assert.deepEqual([fila.titulo, fila.fecha_limite], ['Servicio de datos 1', '2027-01-20T14:00:00']);
});

test('should_only_note_what_it_would_bring_while_comparing_and_store_it_when_activated', async (t) => {
  const db = base(t);
  const paginas: Entrada[][] = [[{ n: 2, hora: '2026-12-18T09:00:00' }], [{ n: 1, hora: '2026-12-10T09:00:00' }]];
  const r = await sincronizarMadrid(db, opciones(servir(paginas).descargar, true));
  assert.deepEqual([r.error, r.entradas, r.cambiadas, ids(db)], [null, 2, [], []]);
  assert.deepEqual(
    db.prepare('SELECT fuente, id, clave, estado FROM fuentes_comparadas ORDER BY id').all(),
    [1, 2].map((n) => ({ fuente: 'madrid', id: `m-${n}`, clave: `madrid:servicio-${n}`, estado: 'PUB' })),
  );

  await sincronizarMadrid(db, opciones(servir(paginas).descargar));
  assert.deepEqual(ids(db), ['m-1', 'm-2'], 'vuelve a leer la ventana entera');
  assert.equal(db.prepare('SELECT COUNT(*) FROM fuentes_comparadas').pluck().get(), 0);
});

test('should_read_the_portal_in_the_real_worker', async (t) => {
  const { dir } = abrir(t);
  const red = path.join(dir, 'red.mjs');
  const paginas = {
    [FEED]: pagina([{ n: 1, hora: '2026-12-18T09:00:00', plazo: '2099-01-12' }], `${FEED}/1`),
    [`${FEED}/1`]: pagina([], `${FEED}/2`),
  };
  fs.writeFileSync(
    red,
    `const paginas = ${JSON.stringify(paginas)};
    globalThis.fetch = async (url) => new Response(paginas[url] ?? '', { status: paginas[url] ? 200 : 404 });`,
  );
  const hilo = new Worker(new URL('../../src/dominios/licitaciones/worker.ts', import.meta.url), {
    execArgv: ['--import', 'tsx', '--import', pathToFileURL(red).href],
    workerData: datosDeIngesta(dir, ['madrid']),
  });
  try {
    for await (const [msg] of on(hilo, 'message', { signal: AbortSignal.timeout(30_000) })) {
      const m = msg as DesdeIngesta;
      if (m.type === 'fatal') assert.fail(m.error);
      if (m.type !== 'estado' || !m.estado.fuentes['madrid']?.ultima) continue;
      assert.equal(m.estado.fuentes['madrid'].ultima.error, null);
      assert.equal(m.estado.contadores.total, 1);
      break;
    }
  } finally {
    await hilo.terminate();
  }
});
