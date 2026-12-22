import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { on, once } from 'node:events';
import { test, type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { horaLocalEspana } from '../../src/nucleo/fechas.js';
import { abrirNucleo } from '../../src/nucleo/db.js';
import { leerAnuncio, leerSumario } from '../../src/dominios/licitaciones/boe/anuncio.js';
import { sincronizarBoe, type DescargarBoe } from '../../src/dominios/licitaciones/boe/sincronizar.js';
import { informeCobertura, vueltaCobertura } from '../../src/dominios/licitaciones/cobertura.js';
import { guardarDeFuente } from '../../src/dominios/licitaciones/observaciones.js';
import { descartarSinPliegos } from '../../src/dominios/licitaciones/pliegos.js';
import type { DesdeIngesta } from '../../src/dominios/licitaciones/protocolo.js';
import {
  abrirLicitaciones,
  guardarSyncEstado,
  obtenerLicitacion,
  syncEstado,
  type Db,
} from '../../src/dominios/licitaciones/store.js';
import { licitacion } from '../helpers/sinteticas.js';

// Anuncios inventados con la forma de los del BOE.
const EVL = 'Ab%2B%2FcdEFghIJklMNopQRst%3D%3D';
const ficha = (evl = EVL) =>
  `https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&amp;idEvl=${evl}`;
const PLAZO = 'Hasta las 14:00 horas del 15 de enero de 2027.';
type Partes = {
  id?: string;
  fecha?: string;
  titulo?: string;
  enlace?: string | null;
  plazo?: string;
  procedimiento?: string;
};

function anuncio(p: Partes = {}): string {
  const id = p.id ?? 'BOE-B-2026-90001';
  const titulo =
    p.titulo ??
    'Anuncio de licitación de: Junta de Contratación de Ejemplo . Objeto: Servicio de datos. Fase 2. Expediente: EJ/2026/7.';
  const enlace = p.enlace === undefined ? ficha() : p.enlace;
  return `<?xml version="1.0" encoding="UTF-8"?>
<documento fecha_actualizacion="20261214071612">
  <metadatos><identificador>${id}</identificador><titulo>${titulo}</titulo>
    <fecha_publicacion>${p.fecha ?? '20261214'}</fecha_publicacion></metadatos>
  <analisis><modalidad codigo="L">Licitación</modalidad><tipo codigo="2">Servicios</tipo>
    <procedimiento codigo="${p.procedimiento ?? '1'}">Abierto</procedimiento></analisis>
  <texto><dl>
    <dt>1. Poder adjudicador: </dt><dd><dl>
      <dt>1.1) Nombre: </dt><dd>Junta de Contratación de Ejemplo.</dd>
      <dt>1.2) Número de identificación fiscal: </dt><dd>S0000000A.</dd>
      <dt>1.4) Localidad: </dt><dd>Villaejemplo.</dd>
      <dt>1.5) Provincia: </dt><dd>Madrid.</dd>
      <dt>1.9) Teléfono: </dt><dd>+34 000000000.</dd>
      <dt>1.11) Correo electrónico: </dt><dd>contacto@ejemplo.es</dd></dl></dd>
    ${enlace ? `<dt>2. Acceso a los pliegos de contratación: </dt><dd>Acceso libre, en ${enlace}</dd>` : ''}
    <dt>5. Códigos CPV:</dt><dd>72310000 (Servicios de datos) y 72000000 (Servicios TI).</dd>
    <dt>6. Lugar principal de prestación de los servicios:</dt><dd>ES300.</dd>
    <dt>8. Valor estimado:</dt><dd>1.243.000,50 euros.</dd>
    <dt>10. Duración del contrato, acuerdo marco o sistema dinámico de adquisición:</dt><dd>36 meses.</dd>
    <dt>19. Plazo para la recepción de ofertas o solicitudes de participación: </dt><dd>${p.plazo ?? PLAZO}</dd>
  </dl><p class="parrafo_2">Villaejemplo, 9 de diciembre de 2026.- La Presidenta, Persona A.</p></texto>
</documento>`;
}
const item = (n: number, titulo = 'Anuncio de licitación de: X. Objeto: Y. Expediente: Z.') => ({
  identificador: `BOE-B-2026-${n}`,
  titulo,
});
const sumario = (fecha: string, departamento: unknown) => ({
  status: { code: '200' },
  data: {
    sumario: {
      metadatos: { fecha_publicacion: fecha },
      diario: [{ seccion: [{ codigo: '1' }, ...(departamento ? [{ codigo: '5A', departamento }] : [])] }],
    },
  },
});

function leido(xml: string) {
  const r = leerAnuncio(xml);
  assert.equal(r.error, null);
  return r.data!;
}

test('should_read_the_notices_of_a_summary_whether_single_or_listed', () => {
  const ids = (d: unknown) => leerSumario(sumario('20261214', d), '2026-12-14').data?.map((a) => a.id);
  assert.deepEqual(ids([{ item: item(1) }, { item: [item(2), item(3)] }]), [
    'BOE-B-2026-1',
    'BOE-B-2026-2',
    'BOE-B-2026-3',
  ]);
  assert.deepEqual(ids({ epigrafe: { item: item(4) } }), ['BOE-B-2026-4']);
  assert.deepEqual(ids(null), [], 'hay días sin contratación');
  assert.equal(leerSumario(sumario('20261213', null), '2026-12-14').error?.code, 'sumario_invalido');
  assert.equal(leerSumario({ data: {} }, '2026-12-14').error?.code, 'sumario_invalido');
});

test('should_skip_award_notices_and_keep_any_other_kind', () => {
  const r = leerSumario(
    sumario('20261214', {
      item: [
        item(1, 'Anuncio de formalización de contratos de: X. Objeto: Y.'),
        item(2, 'Anuncio de corrección de errores de: X. Objeto: Y.'),
        item(3, 'Anuncio de otra cosa'),
      ],
    }),
    '2026-12-14',
  );
  assert.deepEqual(
    r.data?.map((a) => a.id),
    ['BOE-B-2026-2', 'BOE-B-2026-3'],
  );
});

test('should_read_a_tender_notice_without_contacts_or_names', () => {
  const a = leido(anuncio());
  assert.equal(a.motivo, null);
  const l = a.licitacion!;
  assert.deepEqual(
    [l.id, l.atom_id, l.fuente, l.estado, l.expediente, l.titulo],
    ['b-2026-90001', 'boe:Ab+/cdEFghIJklMNopQRst==', 'boe', 'PUB', 'EJ/2026/7', 'Servicio de datos. Fase 2'],
  );
  assert.equal(l.url, ficha().replace('&amp;', '&'));
  assert.deepEqual(
    [l.organo.nombre, l.organo.nif, l.organo.ciudad],
    ['Junta de Contratación de Ejemplo', 'S0000000A', 'Villaejemplo'],
  );
  assert.deepEqual([l.cpvs, l.nuts, l.valor_estimado], [['72310000', '72000000'], 'ES300', 1243000.5]);
  assert.equal(l.presupuesto_sin_iva, null, 'el valor estimado no es el presupuesto');
  assert.deepEqual(l.duracion, { valor: 36, unidad: 'MON' });
  assert.deepEqual([l.publicada_en, l.fecha_limite], ['2026-12-14', '2027-01-15T14:00:00']);
  assert.equal(l.actualizada_en, '2026-12-09T00:00:00+01:00');
  assert.doesNotMatch(JSON.stringify(a), /Persona A|contacto@|000000000/);
});

test('should_read_a_file_link_broken_by_spaces', () => {
  const roto =
    'https://contrataciondelestado.es/wps/ poc?uri=deeplink:detalle_licitacion&amp;idEvl=Ab%2B%2FcdEFghIJklMNopQRst% 3D%3D';
  assert.equal(leido(anuncio({ enlace: roto })).licitacion?.atom_id, 'boe:Ab+/cdEFghIJklMNopQRst==');
});

test('should_ask_for_review_when_the_notice_does_not_identify_the_tender', () => {
  const sin = leido(anuncio({ enlace: null }));
  assert.equal(sin.licitacion, null);
  assert.match(sin.motivo!, /ficha/);
  assert.deepEqual(
    [sin.organo_nif, sin.expediente, sin.fecha_limite],
    ['S0000000A', 'EJ/2026/7', '2027-01-15T14:00:00'],
  );
  const dos = leido(anuncio({ enlace: `${ficha()} y ${ficha(`B${EVL.slice(1)}`)}` }));
  assert.match(dos.motivo!, /ficha/);
  const correccion = leido(anuncio({ titulo: 'Anuncio de corrección de errores de: X. Objeto: Y. Expediente: Z.' }));
  assert.match(correccion.motivo!, /otro anuncio/);
});

test('should_date_the_notice_when_it_was_signed_not_when_it_was_published', () => {
  // Entre la firma y el boletín pasan días: lo que la PLACSP diga entretanto es más nuevo.
  const l = leido(anuncio()).licitacion!;
  assert.deepEqual([l.actualizada_en, l.publicada_en], ['2026-12-09T00:00:00+01:00', '2026-12-14']);
  const sinFirma = leido(anuncio().replace(/<p class="parrafo_2">.*?<\/p>/, '')).licitacion!;
  assert.equal(sinFirma.actualizada_en, '2026-12-14T00:00:00+01:00');
  const futura = leido(anuncio().replace('9 de diciembre de 2026', '9 de diciembre de 2027')).licitacion!;
  assert.equal(futura.actualizada_en, '2026-12-14T00:00:00+01:00');
});

test('should_read_the_file_link_in_the_new_domain_and_with_its_parts_swapped', () => {
  const clave = leido(anuncio()).clave;
  for (const enlace of [
    `https://contrataciondelsectorpublico.gob.es/wps/poc?uri=deeplink:detalle_licitacion&amp;idEvl=${EVL}`,
    `https://contrataciondelestado.es/wps/poc?idEvl=${EVL}&amp;uri=deeplink:detalle_licitacion`,
  ])
    assert.equal(leido(anuncio({ enlace })).clave, clave, enlace);
});

test('should_only_take_codes_and_places_from_their_own_section', () => {
  const xml = anuncio()
    .replace('ES300.', 'En ESTE edificio.')
    .replace('<dt>10. Duración', '<dt>9. Otros:</dt><dd>Referencia 20260012 (lote 1).</dd><dt>10. Duración');
  const l = leido(xml).licitacion!;
  assert.deepEqual([l.cpvs, l.nuts], [['72310000', '72000000'], null]);
  // Con lotes, cada apartado lleva subapartados.
  const conLotes = anuncio()
    .replace('72310000 (Servicios de datos)', '5.1) Código CPV principal: 72310000 (Servicios de datos)')
    .replace('ES300.', '6.1) Código NUTS principal: ES30. 6.2) Código NUTS Lote 1: ES300.');
  const m = leido(conLotes).licitacion!;
  assert.deepEqual([m.cpvs, m.nuts], [['72310000', '72000000'], 'ES30']);
});

test('should_ask_for_review_when_the_deadline_is_missing_or_impossible', () => {
  for (const plazo of [
    'Ver pliegos.',
    'Hasta las 14:00 horas del 31 de febrero de 2027.',
    'Hasta las 14:00 horas del 15 de enero de 2026.',
  ])
    assert.match(leido(anuncio({ plazo })).motivo!, /plazo/, plazo);
});

test('should_treat_the_deadline_of_a_restricted_procedure_as_the_request_to_participate', () => {
  const l = leido(anuncio({ procedimiento: '2' })).licitacion!;
  assert.deepEqual([l.fecha_limite, l.fecha_solicitud], [null, '2027-01-15T14:00:00']);
});

// ── Sincronización ──

function base(t: TestContext): Db {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boe-'));
  abrirNucleo(dir).close();
  const db = abrirLicitaciones(dir);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return db;
}
// Lunes 14 de diciembre de 2026, 10:00 en la península.
const LUNES = Date.parse('2026-12-14T10:00:00+01:00');
type Boe = { dias: Record<string, unknown>; anuncios: Record<string, string | number> };

function servidor(boe: Boe) {
  const pedidas: string[] = [];
  const descargar: DescargarBoe = (url) => {
    pedidas.push(url);
    const dia = /sumario\/(\d{8})$/.exec(url)?.[1];
    const dato = dia ? boe.dias[dia] : boe.anuncios[url.split('id=')[1]!];
    if (dato === undefined)
      return Promise.resolve({ data: null, error: { code: 'boe_http_404', message: 'No está.' } });
    if (typeof dato === 'number')
      return Promise.resolve({ data: null, error: { code: `boe_http_${dato}`, message: 'Fallo.' } });
    return Promise.resolve({ data: typeof dato === 'string' ? dato : JSON.stringify(dato), error: null });
  };
  return { pedidas, descargar };
}
const conUno = (): Boe => ({
  dias: { 20261214: sumario('20261214', { item: item(90001) }) },
  anuncios: { 'BOE-B-2026-90001': anuncio() },
});
const correr = (db: Db, s: ReturnType<typeof servidor>, ahora = LUNES, comparar = false) =>
  sincronizarBoe(db, { comparar, descargar: s.descargar, ahora: () => ahora, pausaMs: 0 });
const estados = (db: Db) =>
  Object.fromEntries(
    (db.prepare('SELECT id, estado FROM anuncios_boe').all() as { id: string; estado: string }[]).map((f) => [
      f.id,
      f.estado,
    ]),
  );

test('should_bring_a_tender_that_only_the_gazette_announces', async (t) => {
  const db = base(t);
  const s = servidor(conUno());
  const r = await correr(db, s);
  assert.deepEqual([r.error, r.cambiadas, r.entradas], [null, ['b-2026-90001'], 1]);
  assert.equal(obtenerLicitacion(db, 'b-2026-90001')?.titulo, 'Servicio de datos. Fase 2');
  assert.equal(db.prepare('SELECT COUNT(*) FROM ingesta_efectos_pendientes').pluck().get(), 1, 'pasa el prefiltro');
  const e = syncEstado(db, 'boe');
  assert.equal(e.hasta, new Date(LUNES).toISOString(), 'los días sin boletín no son un fallo');
  assert.equal(e.hasta_observado, '2026-12-14T00:00:00+01:00');
  assert.ok(e.cobertura_desde! < '2026-11-15');

  const antes = s.pedidas.length;
  const otra = await correr(db, s, LUNES + 3 * 3_600_000);
  assert.deepEqual(otra.cambiadas, []);
  assert.equal(s.pedidas.length - antes, 4, 'solo repasa los últimos días y no vuelve a leer el anuncio');
});

test('should_complete_the_tender_when_placsp_publishes_it', async (t) => {
  const db = base(t);
  await correr(db, servidor(conUno()));
  const url = ficha().replace('&amp;', '&');
  const l = licitacion({ titulo: 'Servicio de datos', publicada: '2026-12-15', limite: '2027-01-15T14:00:00' });
  assert.equal(guardarDeFuente(db, { ...l, url }).id, 'b-2026-90001');
  assert.equal(obtenerLicitacion(db, 'b-2026-90001')?.presupuesto_sin_iva, 120_000);
});

test('should_only_compare_until_the_source_is_turned_on', async (t) => {
  const db = base(t);
  const s = servidor(conUno());
  const r = await correr(db, s, LUNES, true);
  assert.deepEqual([r.cambiadas, estados(db)], [[], { 'BOE-B-2026-90001': 'comparado' }]);
  assert.equal(db.prepare('SELECT COUNT(*) FROM licitaciones').pluck().get(), 0);
  await correr(db, s);
  assert.deepEqual(estados(db), { 'BOE-B-2026-90001': 'guardado' });
  assert.equal(db.prepare('SELECT COUNT(*) FROM licitaciones').pluck().get(), 1);
});

test('should_not_confirm_a_day_that_could_not_be_read_and_resume_it', async (t) => {
  const db = base(t);
  const boe = conUno();
  const s = servidor({ ...boe, dias: { ...boe.dias, 20261212: 503 } });
  const r = await correr(db, s);
  assert.match(r.error!, /503/);
  assert.equal(syncEstado(db, 'boe').hasta, '2026-12-12T00:00:00+01:00');
  assert.equal((await correr(db, servidor(boe))).error, null);
  assert.equal(estados(db)['BOE-B-2026-90001'], 'guardado');
});

test('should_keep_reading_other_days_and_notices_when_a_summary_is_unreadable', async (t) => {
  const db = base(t);
  const boe = conUno();
  boe.dias['20261211'] = sumario('20261211', { item: { identificador: 'RARO-1', titulo: 'X' } });
  const s = servidor(boe);
  const r = await correr(db, s);
  assert.match(r.error ?? '', /sumario_invalido/, 'el hueco se ve');
  assert.deepEqual(r.cambiadas, ['b-2026-90001']);
  assert.equal(syncEstado(db, 'boe').hasta, '2026-12-11T00:00:00+01:00');
});

test('should_stop_asking_when_the_gazette_is_down', async (t) => {
  const db = base(t);
  const boe: Boe = { dias: {}, anuncios: {} };
  for (let d = 1; d <= 14; d += 1) boe.dias[`202612${String(d).padStart(2, '0')}`] = 503;
  const s = servidor(boe);
  await correr(db, s);
  assert.equal(s.pedidas.filter((u) => u.includes('/202612')).length, 2, 'dos fallos seguidos bastan');
  assert.equal(syncEstado(db, 'boe').hasta, '2026-12-01T00:00:00+01:00');
});

test('should_ask_again_for_a_notice_that_came_back_as_something_else', async (t) => {
  const db = base(t);
  const boe = conUno();
  boe.anuncios['BOE-B-2026-90001'] = '<html><body>Página en mantenimiento</body></html>';
  const r = await correr(db, servidor(boe));
  assert.match(r.error ?? '', /anuncio_invalido/);
  assert.deepEqual(estados(db), { 'BOE-B-2026-90001': 'pendiente' });
  assert.equal(syncEstado(db, 'boe').hasta, '2026-12-14T00:00:00+01:00', 'el día no se da por leído');
  assert.deepEqual((await correr(db, servidor(conUno()))).cambiadas, ['b-2026-90001']);
});

test('should_wait_for_another_writer_instead_of_failing', async (t) => {
  const db = base(t);
  const ruta = db.name;
  const otro = new Worker(
    `const { workerData, parentPort } = require('node:worker_threads');
    const db = new (require('better-sqlite3'))(workerData.ruta);
    parentPort.once('message', () => {
      db.exec("BEGIN IMMEDIATE; UPDATE anuncios_boe SET titulo = titulo || '.'");
      parentPort.postMessage('escribiendo');
      setTimeout(() => { db.exec('COMMIT'); db.close(); }, 400);
    });
    parentPort.postMessage('listo');`,
    { eval: true, workerData: { ruta } },
  );
  t.after(() => otro.terminate());
  await once(otro, 'message');
  const { descargar } = servidor(conUno());
  // El servidor empieza a escribir justo cuando toca guardar el anuncio.
  const aLaVez: DescargarBoe = async (url, accept) => {
    if (url.includes('xml.php')) {
      otro.postMessage('escribe');
      await once(otro, 'message');
    }
    return descargar(url, accept);
  };
  const r = await sincronizarBoe(db, { comparar: false, descargar: aLaVez, ahora: () => LUNES, pausaMs: 0 });
  assert.deepEqual([r.error, r.cambiadas], [null, ['b-2026-90001']]);
});

test('should_not_let_one_broken_notice_stop_the_rest_nor_lose_it', async (t) => {
  const db = base(t);
  const boe: Boe = {
    dias: { 20261214: sumario('20261214', { item: [item(90000), item(90001), item(90002)] }) },
    anuncios: { ...conUno().anuncios, 'BOE-B-2026-90002': '<documento/>' },
  };
  const s = servidor(boe);
  const r = await correr(db, s);
  assert.match(r.error!, /404/);
  assert.deepEqual(estados(db), {
    'BOE-B-2026-90000': 'pendiente',
    'BOE-B-2026-90001': 'guardado',
    'BOE-B-2026-90002': 'pendiente',
  });
  assert.equal(syncEstado(db, 'boe').hasta, '2026-12-14T00:00:00+01:00', 'ese día sigue sin confirmar');
  for (let i = 0; i < 4; i += 1) await correr(db, s);
  assert.deepEqual(
    [estados(db)['BOE-B-2026-90000'], estados(db)['BOE-B-2026-90002']],
    ['revisar', 'revisar'],
    'tras varios intentos los mira una persona',
  );
  assert.equal(syncEstado(db, 'boe').ultimo_error, null);
});

test('should_not_discard_a_gazette_tender_for_lacking_documents', async (t) => {
  const db = base(t);
  await correr(db, servidor(conUno()));
  const nueva = db.prepare(
    "INSERT INTO oportunidades (licitacion_id, estado, creada_en, actualizada_en) VALUES (?, 'nueva', '', '')",
  );
  nueva.run('b-2026-90001');
  assert.equal(descartarSinPliegos(db), 0);
  // Con los datos de la PLACSP ya se sabe si publica pliegos.
  guardarDeFuente(db, {
    ...licitacion({ titulo: 'Servicio de datos', publicada: '2026-12-15' }),
    url: ficha().replace('&amp;', '&'),
  });
  assert.equal(descartarSinPliegos(db), 1);
});

test('should_not_count_as_placsp_what_only_the_gazette_announced', async (t) => {
  const db = base(t);
  await correr(db, servidor(conUno()));
  const ENERO = Date.parse('2027-01-07T10:00:00Z');
  vueltaCobertura(db, ENERO);
  assert.deepEqual(informeCobertura(db).comunidades, []);
  guardarDeFuente(db, {
    ...licitacion({ titulo: 'Servicio de datos', publicada: '2026-12-14' }),
    url: ficha().replace('&amp;', '&'),
  });
  db.prepare('DELETE FROM cobertura_semanal').run();
  vueltaCobertura(db, ENERO);
  assert.deepEqual(
    informeCobertura(db).comunidades.map((c) => [c.comunidad, c.perfiles, c.agregadas]),
    [['ES30', 1, 0]],
  );
});

test('should_read_the_gazette_in_the_real_worker', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boe-hilo-'));
  abrirNucleo(dir).close();
  const db = abrirLicitaciones(dir);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  // Como si ya se hubiera leído ayer: solo quedan los últimos días.
  guardarSyncEstado(db, { ...syncEstado(db, 'boe'), hasta: new Date(Date.now() - 86_400_000).toISOString() });
  const hoy = horaLocalEspana().slice(0, 10).replaceAll('-', '');
  const plazo = `Hasta las 14:00 horas del 15 de enero de ${Number(hoy.slice(0, 4)) + 2}.`;
  const red = path.join(dir, 'red.mjs');
  fs.writeFileSync(
    red,
    `globalThis.fetch = async (url) => {
      if (String(url) === 'https://www.boe.es/datosabiertos/api/boe/sumario/${hoy}')
        return new Response(${JSON.stringify(JSON.stringify(sumario(hoy, { item: item(90001) })))});
      if (String(url) === 'https://www.boe.es/diario_boe/xml.php?id=BOE-B-2026-90001')
        return new Response(${JSON.stringify(anuncio({ fecha: hoy, plazo }))});
      return new Response('', { status: 404 });
    };`,
  );
  const hilo = new Worker(new URL('../../src/dominios/licitaciones/worker.ts', import.meta.url), {
    execArgv: ['--import', 'tsx', '--import', pathToFileURL(red).href],
    workerData: { dataDir: dir, fuentes: ['boe'], maxPaginas: 1, syncMinutos: 30, historicoTodo: false },
  });
  try {
    for await (const [msg] of on(hilo, 'message', { signal: AbortSignal.timeout(30_000) })) {
      const m = msg as DesdeIngesta;
      if (m.type === 'fatal') assert.fail(m.error);
      if (m.type !== 'estado' || !m.estado.fuentes['boe']?.ultima) continue;
      assert.equal(m.estado.fuentes['boe'].ultima.error, null);
      assert.equal(m.estado.contadores.total, 1);
      break;
    }
  } finally {
    await hilo.terminate();
  }
});
