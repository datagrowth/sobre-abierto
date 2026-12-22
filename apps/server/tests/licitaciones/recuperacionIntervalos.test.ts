import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { zipSync, strToU8 } from 'fflate';
import { abrirNucleo } from '../../src/nucleo/db.js';
import { fail, ok } from '../../src/nucleo/result.js';
import { FUENTES } from '../../src/dominios/licitaciones/placsp/fuentes.js';
import { abrirLicitaciones, guardarSyncEstado, syncEstado } from '../../src/dominios/licitaciones/store.js';
import {
  PedidoRecuperacion,
  pedirRecuperacion,
  listarRecuperaciones,
  registrarBloqueo,
  hayRecuperacionPendiente,
} from '../../src/dominios/licitaciones/recuperacionIntervalos.js';
import {
  cargarIntervaloPendiente,
  limpiarTemporalesRecuperacion,
} from '../../src/dominios/licitaciones/recuperacionCarga.js';
import type { DescargarZip } from '../../src/dominios/licitaciones/historicoCarga.js';
import { procesarPagina } from '../../src/dominios/licitaciones/sincronizar.js';

const HOY = new Date('2026-10-10T12:00:00Z');
const fuente = FUENTES.perfiles;
const id = (n: number) => `https://contrataciondelestado.es/sindicacion/licitacionesPerfilContratante/${n}`;
const alta = (n: number, fecha: string, estado = 'PUB') =>
  `<entry><id>${id(n)}</id><updated>${fecha}</updated><title>Ejemplo</title><ContractFolderStatus>
    <ContractFolderStatusCode>${estado}</ContractFolderStatusCode></ContractFolderStatus></entry>`;
const baja = (n: number, fecha: string) => `<at:deleted-entry ref="${id(n)}" when="${fecha}"/>`;
const atom = (...c: string[]) =>
  `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:at="http://purl.org/atompub/tombstones/1.0">${c.join('')}</feed>`;
const zip = (...paginas: string[]) =>
  zipSync(Object.fromEntries(paginas.map((p, i) => [`pagina-${i}.atom`, strToU8(p)])));

function base(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'intervalos-'));
  abrirNucleo(dir).close();
  let db = abrirLicitaciones(dir);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return {
    dir,
    get db() {
      return db;
    },
    reiniciar() {
      db.close();
      db = abrirLicitaciones(dir);
    },
    pedir(desde: string, hasta: string, hoy = HOY, repetir = false) {
      return pedirRecuperacion(db, PedidoRecuperacion.parse({ fuente: fuente.id, desde, hasta, repetir }), hoy);
    },
    lista() {
      return listarRecuperaciones(db);
    },
    cargar(descargar: DescargarZip, hoy = HOY, maxAtoms = 16) {
      return cargarIntervaloPendiente(db, { dataDir: dir, descargar, hoy, maxAtoms });
    },
    ids() {
      return db.prepare('SELECT id FROM licitaciones ORDER BY id').pluck().all();
    },
    cola() {
      return db.prepare('SELECT licitacion_id FROM ingesta_efectos_pendientes ORDER BY licitacion_id').pluck().all();
    },
  };
}

function descarga(contenido: Uint8Array, pedidas: string[] = []): DescargarZip {
  return async (url, destino) => {
    pedidas.push(url);
    fs.writeFileSync(destino, contenido);
    return ok({ bytes: contenido.length });
  };
}

test('should_split_a_valid_range_at_month_boundaries_and_prevent_duplicate_requests', (t) => {
  const b = base(t);
  assert.equal(
    PedidoRecuperacion.safeParse({ fuente: 'perfiles', desde: '2026-02-30', hasta: '2026-03-01' }).success,
    false,
  );
  assert.ok(b.pedir('2026-10-10', '2026-10-11').error);
  const r = b.pedir('2026-09-25', '2026-10-08');
  assert.equal(r.data?.pedidos, 1);
  assert.equal(b.pedir('2026-09-25', '2026-10-08').data?.pedidos, 0);
  assert.deepEqual(
    b.lista()[0]?.piezas.map((p) => [p.mes, p.desde, p.hasta]),
    [
      ['2026-09', '2026-09-25', '2026-09-30'],
      ['2026-10', '2026-10-01', '2026-10-08'],
    ],
  );
});

test('should_enqueue_a_blocked_live_interval_without_erasing_the_watermark_or_creating_duplicates', (t) => {
  const b = base(t);
  const s = syncEstado(b.db, fuente.id);
  guardarSyncEstado(b.db, {
    ...s,
    hasta: '2026-09-20T12:00:00Z',
    recuperacion: {
      desde: '2026-09-20T11:00:00Z',
      objetivo: '2026-10-05T00:00:00Z',
      siguiente: null,
      ultimo_avance: null,
      estado: 'bloqueada',
      motivo: 'Corte',
      paginas: 1,
      intentos: 3,
      rechazadas: 0,
    },
  });
  const previo = syncEstado(b.db, fuente.id);
  assert.equal(registrarBloqueo(b.db, fuente.id, HOY).data?.pedidos, 1);
  assert.equal(registrarBloqueo(b.db, fuente.id, HOY).data?.pedidos, 0);
  assert.deepEqual(syncEstado(b.db, fuente.id), previo);
  b.pedir('2026-10-08', '2026-10-09');
  guardarSyncEstado(b.db, { ...previo, hasta_observado: '2026-10-10T00:00:00Z' });
  const nuevo = syncEstado(b.db, fuente.id);
  assert.equal(registrarBloqueo(b.db, fuente.id, HOY).data?.pedidos, 2);
  assert.equal(registrarBloqueo(b.db, fuente.id, HOY).data?.pedidos, 0);
  assert.deepEqual(
    b
      .lista()
      .map((p) => [p.desde, p.hasta])
      .sort(),
    [
      ['2026-09-20', '2026-10-05'],
      ['2026-10-06', '2026-10-07'],
      ['2026-10-08', '2026-10-09'],
      ['2026-10-10', '2026-10-10'],
    ],
  );
  assert.deepEqual(syncEstado(b.db, fuente.id), nuevo);
});

test('should_recover_only_entries_and_removals_in_range_and_replay_through_checkpoints_without_advancing_coverage', async (t) => {
  const b = base(t);
  const pedidas: string[] = [];
  b.pedir('2026-09-20', '2026-09-21');
  const previa = syncEstado(b.db, fuente.id);
  const d = descarga(
    zip(
      atom(alta(101, '2026-09-19T23:59:59Z'), alta(102, '2026-09-20T00:00:00Z')),
      atom(alta(103, '2026-09-22T01:00:00+02:00'), baja(104, '2026-09-21T00:00:00Z')),
      atom(baja(102, '2026-09-21T01:00:00Z')),
    ),
    pedidas,
  );
  assert.equal((await b.cargar(d, HOY, 1)).error, null);
  assert.deepEqual(b.ids(), ['p-102']);
  assert.deepEqual(b.cola(), ['p-102']);
  assert.equal(b.lista()[0]?.piezas[0]?.atoms_hechos, 1);
  b.reiniciar();
  assert.equal((await b.cargar(d, HOY, 1)).error, null);
  assert.deepEqual(b.ids(), ['p-102', 'p-103']);
  assert.equal((await b.cargar(d, HOY, 1)).error, null);
  assert.deepEqual(b.cola(), ['p-102', 'p-103']);
  assert.equal(b.db.prepare('SELECT COUNT(*) FROM licitaciones_bajas').pluck().get(), 2);
  assert.equal(b.lista()[0]?.estado, 'parcial');
  assert.equal(b.lista()[0]?.piezas[0]?.guardadas, 2);
  assert.equal(b.lista()[0]?.piezas[0]?.bajas, 2);
  assert.equal(hayRecuperacionPendiente(b.db, HOY), false);
  assert.deepEqual(pedidas, [fuente.zipMensual(2026, 9)]);
  assert.deepEqual(syncEstado(b.db, fuente.id), previa);
});

test('should_keep_current_month_waiting_and_fetch_it_again_after_month_end', async (t) => {
  const b = base(t);
  b.pedir('2026-10-01', '2026-10-03');
  const pedidas: string[] = [];
  const d = descarga(zip(atom(alta(105, '2026-10-02T00:00:00Z'))), pedidas);
  assert.equal((await b.cargar(d)).error, null);
  assert.equal(b.lista()[0]?.estado, 'esperando');
  assert.equal(hayRecuperacionPendiente(b.db, HOY), false);
  assert.equal((await b.cargar(d, new Date('2026-11-02T12:00:00Z'))).error, null);
  assert.equal(b.lista()[0]?.estado, 'parcial');
  assert.equal(pedidas.length, 2);
  assert.equal(b.pedir('2026-10-01', '2026-10-03', new Date('2026-11-02T12:00:00Z'), true).data?.pedidos, 1);
  assert.equal(hayRecuperacionPendiente(b.db, new Date('2026-11-02T12:00:00Z')), true);
});

test('should_not_claim_a_missing_or_truncated_archive_and_retry_without_hiding_the_interval', async (t) => {
  const b = base(t);
  b.pedir('2026-09-20', '2026-09-21');
  const missing: DescargarZip = async () => fail('placsp_sin_zip', 'No disponible');
  assert.equal((await b.cargar(missing)).error, null);
  assert.equal(b.lista()[0]?.estado, 'error');
  assert.equal(hayRecuperacionPendiente(b.db, HOY), false);
  const completo = zip(atom(alta(101, '2026-09-20T00:00:00Z')));
  const corto = completo.slice(0, -22);
  assert.equal((await b.cargar(descarga(corto), new Date('2026-10-12T12:00:00Z'))).error, null);
  assert.equal(b.lista()[0]?.estado, 'error');
  assert.deepEqual(b.ids(), []);
  assert.equal((await b.cargar(descarga(completo), new Date('2026-10-15T12:00:00Z'))).error, null);
  assert.equal(b.lista()[0]?.estado, 'parcial');
  assert.deepEqual(b.ids(), ['p-101']);
});

test('should_reject_a_zip_with_an_atom_whose_crc_does_not_match_even_if_the_directory_is_complete', async (t) => {
  const b = base(t);
  b.pedir('2026-09-20', '2026-09-21');
  // Sin compresión, cambiamos un carácter del XML sin tocar el CRC del directorio.
  const buffer = Buffer.from(
    zipSync({ 'pagina.atom': strToU8(atom(alta(101, '2026-09-20T00:00:00Z'))) }, { level: 0 }),
  );
  buffer[buffer.indexOf('Ejemplo')] = 0x41;
  assert.equal((await b.cargar(descarga(buffer))).error, null);
  assert.equal(b.lista()[0]?.estado, 'error');
  assert.deepEqual(b.ids(), []);
});

test('should_rollback_effects_and_data_if_the_atom_checkpoint_fails_and_resume_the_same_zip', async (t) => {
  const b = base(t);
  b.pedir('2026-09-20', '2026-09-21');
  const pedidas: string[] = [];
  const d = descarga(zip(atom(alta(101, '2026-09-20T00:00:00Z')), atom(alta(102, '2026-09-21T00:00:00Z'))), pedidas);
  await b.cargar(d, HOY, 1);
  b.db.exec(`CREATE TRIGGER simular_fallo BEFORE UPDATE OF atoms_hechos ON recuperacion_piezas
    WHEN NEW.atoms_hechos=2 BEGIN SELECT RAISE(ABORT,'fallo'); END`);
  assert.equal((await b.cargar(d, HOY, 1)).error, null);
  assert.equal(b.lista()[0]?.estado, 'error');
  assert.equal(b.lista()[0]?.piezas[0]?.atoms_hechos, 1);
  assert.deepEqual(b.ids(), ['p-101']);
  assert.deepEqual(b.cola(), ['p-101']);
  b.reiniciar();
  b.db.exec('DROP TRIGGER simular_fallo');
  await b.cargar(d, new Date('2026-10-11T12:00:00Z'), 1);
  assert.equal(b.lista()[0]?.estado, 'parcial');
  assert.deepEqual(b.ids(), ['p-101', 'p-102']);
  assert.equal(pedidas.length, 1);
});

test('should_schedule_recount_of_both_old_and_corrected_publication_weeks', async (t) => {
  const b = base(t);
  const publicada = (n: number, updated: string, dia: string) =>
    alta(n, updated).replace(
      '</ContractFolderStatus>',
      `<ValidNoticeInfo><NoticeTypeCode>DOC_CN</NoticeTypeCode><AdditionalPublicationStatus>
      <AdditionalPublicationDocumentReference><IssueDate>${dia}</IssueDate></AdditionalPublicationDocumentReference>
      </AdditionalPublicationStatus></ValidNoticeInfo></ContractFolderStatus>`,
    );
  procesarPagina(b.db, fuente, atom(publicada(101, '2026-09-15T00:00:00Z', '2026-08-03')));
  b.pedir('2026-09-20', '2026-09-21');
  await b.cargar(descarga(zip(atom(publicada(101, '2026-09-20T00:00:00Z', '2026-08-18')))));
  assert.deepEqual(b.db.prepare('SELECT semana FROM cobertura_semanas_pendientes ORDER BY semana').pluck().all(), [
    '2026-08-03',
    '2026-08-17',
  ]);
});

test('should_resume_saved_archives_first_and_remove_only_abandoned_owned_files', async (t) => {
  const b = base(t);
  b.pedir('2026-09-20', '2026-09-21');
  b.pedir('2026-08-20', '2026-08-21');
  const pedidas: string[] = [];
  const d = descarga(zip(atom(alta(101, '2026-09-20T00:00:00Z')), atom(alta(102, '2026-09-21T00:00:00Z'))), pedidas);
  const despues = new Date(HOY.getTime() + 60_000);
  await b.cargar(d, despues, 1);
  const tmp = path.join(b.dir, 'recuperacion-tmp');
  for (const nombre of ['999999-2026-09.zip', '999999-2026-09.zip.part', 'no-tocar.txt'])
    fs.writeFileSync(path.join(tmp, nombre), 'x');
  limpiarTemporalesRecuperacion(b.db, b.dir);
  assert.deepEqual(fs.readdirSync(tmp).sort(), ['1-2026-09.zip', 'no-tocar.txt']);
  await b.cargar(d, despues, 1);
  assert.deepEqual(pedidas, [fuente.zipMensual(2026, 9)]);
  assert.deepEqual(fs.readdirSync(tmp), ['no-tocar.txt']);
  assert.equal(b.lista().find((i) => i.desde === '2026-09-20')?.estado, 'parcial');
});

test('should_preserve_retry_after_and_clamp_extreme_dates', async (t) => {
  const b = base(t);
  b.pedir('2026-09-20', '2026-09-21');
  const fetchMock = t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response(null, {
        status: 429,
        headers: { 'Retry-After': '3600' },
      }),
  );
  await cargarIntervaloPendiente(b.db, { dataDir: b.dir, hoy: HOY });
  assert.equal(b.lista()[0]?.piezas[0]?.proximo_intento, new Date(HOY.getTime() + 3_600_000).toISOString());
  fetchMock.mock.mockImplementation(
    async () =>
      new Response(null, {
        status: 429,
        headers: { 'Retry-After': '800000000000' },
      }),
  );
  await cargarIntervaloPendiente(b.db, { dataDir: b.dir, hoy: new Date(HOY.getTime() + 3_600_000) });
  assert.equal(b.lista()[0]?.piezas[0]?.proximo_intento, '9999-12-31T23:59:59.999Z');
});

test('should_recover_the_december_incident_with_effective_events_only_without_certifying_the_open_month', async (t) => {
  const b = base(t);
  const hoy = new Date('2026-12-22T09:00:00Z');
  const fecha = '2026-12-16T08:00:00Z';
  procesarPagina(b.db, fuente, atom(alta(101, fecha)));
  b.db
    .prepare("INSERT INTO oportunidades (licitacion_id,estado,creada_en,actualizada_en) VALUES ('p-101','nueva',?,?)")
    .run(fecha, fecha);
  const antes = syncEstado(b.db, fuente.id);
  const eventos = () => b.db.prepare("SELECT COUNT(*) FROM eventos WHERE tipo='licitacion.estado'").pluck().get();
  b.pedir('2026-12-14', '2026-12-22', hoy);
  const pedidas: string[] = [];
  const d = descarga(
    zip(
      atom(alta(101, '2026-12-15T00:00:00Z', 'ADJ')), // no retrocede una seguida
      atom(alta(101, fecha, 'EV')), // ante datos distintos con mismo instante, prevalece la versión viva
      atom(alta(101, '2026-12-18T00:00:00Z', 'ADJ'), baja(101, '2026-12-17T00:00:00Z')),
      atom(alta(102, '2026-12-19T00:00:00Z'), alta(102, '2026-12-19T00:00:00Z', 'ADJ')),
      atom(alta(102, '2026-12-19T00:00:00Z', 'EV')),
    ),
    pedidas,
  );
  assert.equal((await b.cargar(d, hoy)).error, null);
  assert.equal(b.lista()[0]?.estado, 'esperando');
  assert.deepEqual(pedidas, [fuente.zipMensual(2026, 12)]);
  assert.deepEqual(b.ids(), ['p-101', 'p-102']);
  assert.equal(eventos(), 1);
  assert.equal(b.db.prepare("SELECT estado FROM licitaciones WHERE id='p-102'").pluck().get(), 'PUB');
  assert.deepEqual(syncEstado(b.db, fuente.id), antes);
  b.pedir('2026-12-14', '2026-12-22', hoy, true);
  assert.equal((await b.cargar(d, hoy)).error, null);
  assert.equal(eventos(), 1);
  assert.deepEqual(b.cola(), ['p-101', 'p-102']);
});
