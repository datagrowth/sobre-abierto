import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { on } from 'node:events';
import { test, type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { abrirNucleo } from '../../src/nucleo/db.js';
import { agrupar, leerExpediente } from '../../src/dominios/licitaciones/cataluna/filas.js';
import { sincronizarCataluna, type DescargarCataluna } from '../../src/dominios/licitaciones/cataluna/sincronizar.js';
import { errorPublicoIngesta } from '../../src/dominios/licitaciones/erroresIngesta.js';
import { guardarDeFuente } from '../../src/dominios/licitaciones/observaciones.js';
import { descartarSinPliegos } from '../../src/dominios/licitaciones/pliegos.js';
import { abrirLicitaciones, obtenerLicitacion, syncEstado, type Db } from '../../src/dominios/licitaciones/store.js';
import type { DesdeIngesta } from '../../src/dominios/licitaciones/protocolo.js';
import { datosDeIngesta } from '../helpers/ingesta.js';
import { licitacion } from '../helpers/sinteticas.js';

// Filas inventadas con la forma de las del conjunto de datos abiertos.
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const FICHA = 'https://contractaciopublica.cat/ca/detall-publicacio';
const AHORA = Date.parse('2026-12-22T12:00:00Z');
const CARGA = 'Tue, 22 Dec 2026 09:00:08 GMT';
type Fila = Record<string, unknown> & { id_intern: string };

const fila = (n: number, mas: Record<string, unknown> = {}, lote?: number): Fila => ({
  id_intern: lote === undefined ? uuid(n) : `${uuid(n)}_${lote - 1}`,
  enllac_publicacio: { url: `${FICHA}/${uuid(n)}/300000001` },
  codi_expedient: `SER-${n}/2026`,
  denominacio: `Servei ${n}`,
  objecte_contracte: `Servei de dades per a l'Ajuntament d'Exemple ${n}`,
  nom_organ: "Ajuntament d'Exemple",
  nom_ambit: "Entitats de l'administració local",
  codi_dir3: 'L01080001',
  tipus_contracte: 'Serveis',
  procediment: 'Obert',
  fase_publicacio: 'Anunci de licitació',
  termini_presentacio_ofertes: '2027-01-15T14:00:00.000',
  data_publicacio_anunci: '2026-12-10T10:00:00.000',
  codi_cpv: '72310000-1||72320000-4',
  codi_nuts: 'ES511',
  lloc_execucio: 'Exemple',
  durada_contracte: '2 anys',
  pressupost_licitacio_sense_1: '100000.00',
  pressupost_licitacio_amb_1: '121000.00',
  valor_estimat_expedient: '150000.00',
  ...(lote !== undefined && { numero_lot: String(lote), descripcio_lot: `Lot ${lote}` }),
  ...mas,
});

function leer(...filas: Fila[]) {
  const { expedientes, ilegibles } = agrupar(filas);
  assert.deepEqual([expedientes.size, ilegibles], [1, 0]);
  const [[id, suyas]] = [...expedientes] as [[string, never[]]];
  const r = leerExpediente(id, suyas, AHORA, '2026-12-22T09:00:08.000Z');
  assert.ok(r.data, r.error?.message);
  return r.data;
}

test('should_read_a_tender_and_its_lots_as_the_platform_codes_them', () => {
  const l = leer(
    fila(1, { pressupost_licitacio_sense: '60000', valor_estimat_contracte: '90000', codi_cpv: '72310000-1' }, 1),
    fila(1, { pressupost_licitacio_sense: '40000', codi_nuts: 'ES513', lloc_execucio: 'Lleida' }, 2),
  );
  assert.ok(l.id.length <= 30 && /^c-[0-9a-z]+$/.test(l.id));
  assert.deepEqual(
    [l.titulo, l.expediente, l.estado, l.tipo_contrato, l.procedimiento, l.fecha_limite, l.publicada_en],
    [
      "Servei de dades per a l'Ajuntament d'Exemple 1",
      'SER-1/2026',
      'PUB',
      '2',
      '1',
      '2027-01-15T14:00:00',
      '2026-12-10',
    ],
  );
  assert.equal(l.actualizada_en, '2026-12-10T10:00:00+01:00');
  assert.deepEqual([l.presupuesto_sin_iva, l.presupuesto_con_iva, l.valor_estimado], [100_000, 121_000, 150_000]);
  assert.deepEqual(l.cpvs, ['72310000', '72320000']);
  assert.deepEqual([l.nuts, l.lugar], ['ES51', null], 'solo lo que comparten los dos lotes');
  assert.deepEqual(
    l.lotes.map((x) => [x.id, x.nombre, x.presupuesto_sin_iva, x.valor_estimado, x.cpvs.length]),
    [
      ['1', 'Lot 1', 60_000, 90_000, 1],
      ['2', 'Lot 2', 40_000, null, 2],
    ],
  );
  assert.equal(l.organo.dir3, 'L01080001');
  assert.equal(leer(fila(1, { codi_dir3: 'A99999999' })).organo.dir3, null, 'un número de relleno');
});

test('should_translate_phases_procedures_and_durations', () => {
  const fase = (fase_publicacio: string, resultat?: string) => leer(fila(1, { fase_publicacio, resultat })).estado;
  assert.deepEqual(
    [
      fase('Alerta futura'),
      fase('Expedient en avaluació'),
      fase('Adjudicació', 'Adjudicació'),
      fase('Execució'),
      fase('Anul·lació'),
      fase('Anul·lació', 'Desert'),
    ],
    ['PRE', 'EV', 'ADJ', 'RES', 'ANUL', 'RES'],
  );
  const procedimiento = (mas: Record<string, unknown>) => leer(fila(1, mas)).procedimiento;
  assert.equal(procedimiento({ procediment: 'Obert simplificat abreujat' }), '9');
  assert.equal(procedimiento({ procediment: 'Un de nou' }), '999');
  assert.equal(procedimiento({ racionalitzacio_contractacio: 'Contracte basat en acord marc' }), '7');
  assert.equal(procedimiento({ procediment: undefined }), null);
  const cuanto = (durada_contracte: string) => {
    const { duracion, periodo } = leer(fila(1, { durada_contracte }));
    return duracion ?? periodo;
  };
  assert.deepEqual(cuanto('1 any 6 mesos'), { valor: 18, unidad: 'MON' });
  assert.deepEqual(cuanto('2 mesos 24 dies'), { valor: 84, unidad: 'DAY' });
  assert.deepEqual(cuanto('01/02/2027 a 15/12/2027'), { inicio: '2027-02-01', fin: '2027-12-15' });
  assert.equal(cuanto('Segons plecs'), null);
});

test('should_stay_open_while_one_lot_admits_offers', () => {
  const adjudicado = fila(1, { fase_publicacio: 'Adjudicació', resultat: 'Adjudicació' }, 1);
  const desierto = fila(1, { resultat: 'Desert', data_publicacio_anul: '2026-12-18T10:00:00.000' }, 3);
  assert.equal(leer(adjudicado, fila(1, {}, 2), desierto).estado, 'PUB');
  const cerrado = fila(1, { termini_presentacio_ofertes: '2026-12-20T14:00:00.000' }, 2);
  assert.equal(leer(adjudicado, cerrado, desierto).estado, 'ADJ', 'sin lotes en plazo, el que va más adelantado');
  assert.equal(leer(desierto).estado, 'RES');
  const anulado = fila(1, { fase_publicacio: 'Anul·lació' }, 1);
  assert.deepEqual([leer(anulado, fila(1, {}, 2)).estado, leer(anulado, cerrado).estado], ['PUB', 'PUB']);
  assert.deepEqual([leer(anulado, desierto).estado, leer(anulado).estado], ['RES', 'ANUL']);
  const previo = fila(1, { fase_publicacio: 'Anunci previ', termini_presentacio_ofertes: undefined });
  assert.deepEqual([leer(previo).estado, leer(previo, adjudicado).estado], ['PRE', 'ADJ'], 'el anuncio previo ya pasó');
});

test('should_read_who_wins_each_lot_without_guessing_amounts', () => {
  const adjudicacion = {
    fase_publicacio: 'Adjudicació',
    resultat: 'Adjudicació',
    data_adjudicacio_contracte: '2026-12-17T08:51:00.000',
    ofertes_rebudes: '3',
  };
  const dos = fila(
    1,
    {
      ...adjudicacion,
      identificacio_adjudicatari: 'B00000018||*** 0001 **',
      denominacio_adjudicatari: 'Empresa Ejemplo, SL||Persona A',
      import_adjudicacio_sense: '1000.50||2000',
      import_adjudicacio_amb_iva: '3630.61',
      tipus_empresa: 'PIME||No PIME',
    },
    1,
  );
  const desierto = {
    fase_publicacio: 'Adjudicació',
    resultat: 'Desert',
    data_publicacio_anul: '2026-12-18T10:00:00.000',
  };
  const r = leer(dos, fila(1, desierto, 2), fila(1, {}, 3)).resultados;
  assert.deepEqual(
    r.map((x) => [
      x.lote,
      x.codigo,
      x.adjudicatario_nif,
      x.importe_sin_iva,
      x.importe_con_iva,
      x.pyme,
      x.fecha,
      x.ofertas,
    ]),
    [
      ['1', '8', 'B00000018', 1000.5, null, true, '2026-12-17', 3],
      ['1', '8', '***0001**', 2000, null, false, '2026-12-17', 3],
      ['2', '3', null, null, null, null, '2026-12-18', null],
    ],
  );
});

test('should_count_apart_the_rows_it_does_not_understand', () => {
  const otra = { ...fila(2), enllac_publicacio: { url: `${FICHA}/${uuid(3)}/1` } };
  const r = agrupar([fila(1), fila(4, { fase_publicacio: 'Fase nova' }), otra, { id_intern: 'x' }, null]);
  assert.deepEqual([[...r.expedientes.keys()], r.ilegibles], [[uuid(1)], 4]);
});

function abrir(t: TestContext): { db: Db; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cataluna-'));
  abrirNucleo(dir).close();
  const db = abrirLicitaciones(dir);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { db, dir };
}

type Pedida = { where: string; offset: number; desde: string | null };
/** El servicio con esas filas. `todas`: lo que responde al pedir expedientes enteros, si es más que lo que ha cambiado. */
function servir(filas: unknown[], { todas = filas, carga = CARGA }: { todas?: unknown[]; carga?: string } = {}) {
  const pedidas: Pedida[] = [];
  const descargar: DescargarCataluna = async (url, desde) => {
    const q = new URL(url).searchParams;
    const where = q.get('$where')!;
    const offset = Number(q.get('$offset'));
    pedidas.push({ where, offset, desde });
    if (desde === carga) return { data: { texto: null, modificado: carga }, error: null };
    const uuids = [...where.matchAll(/starts_with\(id_intern, '([^']+)'\)/g)].map((m) => m[1]!);
    const casan = uuids.length ? todas.filter((f) => uuids.some((u) => (f as Fila).id_intern.startsWith(u))) : filas;
    const texto = JSON.stringify(casan.slice(offset, offset + Number(q.get('$limit'))));
    return { data: { texto, modificado: carga }, error: null };
  };
  return { descargar, pedidas };
}
const opciones = (descargar: DescargarCataluna, mas: { comparar?: boolean; ahora?: number } = {}) => ({
  comparar: mas.comparar ?? false,
  descargar,
  ahora: () => mas.ahora ?? AHORA,
  pausaMs: 0,
});
const filasDe = (db: Db) =>
  db.prepare('SELECT id, estado, fecha_limite, actualizada_en FROM licitaciones ORDER BY id').all() as {
    id: string;
    estado: string;
    fecha_limite: string;
    actualizada_en: string;
  }[];

test('should_ask_for_what_changed_and_for_all_that_is_still_open', async (t) => {
  const { db } = abrir(t);
  const primera = servir([fila(1), fila(2)]);
  const r = await sincronizarCataluna(db, opciones(primera.descargar));
  assert.deepEqual([r.error, r.entradas, r.cambiadas.length], [null, 2, 2]);
  assert.match(primera.pedidas[0]!.where, /termini_presentacio_ofertes > '2026-12-22T13:00:00'/);
  assert.match(primera.pedidas[0]!.where, /data_publicacio_adjudicacio >= '2026-11-07T13:00:00'/);
  const s = syncEstado(db, 'cataluna');
  assert.deepEqual(
    [s.hasta, s.last_modified, s.cobertura_desde],
    ['2026-12-22T09:00:08.000Z', CARGA, '2026-11-07T12:00:00.000Z'],
  );

  const igual = servir([fila(1)]);
  assert.equal((await sincronizarCataluna(db, opciones(igual.descargar))).entradas, 0);
  assert.deepEqual(
    igual.pedidas.map((p) => p.desde),
    [CARGA],
    'sin carga nueva no se vuelve a leer',
  );

  const otra = servir([fila(3)], { carga: 'Wed, 23 Dec 2026 09:00:08 GMT' });
  await sincronizarCataluna(db, opciones(otra.descargar, { ahora: AHORA + 86_400_000 }));
  assert.match(otra.pedidas[0]!.where, /data_publicacio_anunci >= '2026-12-20T10:00:08'/, 'con dos días de margen');
  assert.equal(syncEstado(db, 'cataluna').cobertura_desde, '2026-11-07T12:00:00.000Z');
});

test('should_only_answer_for_what_it_asked_after_a_long_stop', async (t) => {
  const { db } = abrir(t);
  await sincronizarCataluna(db, opciones(servir([fila(1)]).descargar));
  const ahora = Date.parse('2027-03-01T12:00:00Z');
  await sincronizarCataluna(db, opciones(servir([], { carga: 'Mon, 01 Mar 2027 09:00:08 GMT' }).descargar, { ahora }));
  assert.equal(syncEstado(db, 'cataluna').cobertura_desde, '2027-01-15T12:00:00.000Z');
});

test('should_complete_the_lots_that_did_not_change', async (t) => {
  const { db } = abrir(t);
  const adjudicado = fila(1, { fase_publicacio: 'Adjudicació', resultat: 'Adjudicació' }, 1);
  const todas = [adjudicado, fila(1, {}, 2), fila(1, {}, 3)];
  const { descargar, pedidas } = servir([adjudicado, fila(2)], { todas });
  await sincronizarCataluna(db, opciones(descargar));
  assert.equal(pedidas.length, 2, 'lo que no tiene lotes ya está entero');
  const [conLotes] = filasDe(db);
  assert.equal(conLotes!.estado, 'PUB');
  assert.equal((JSON.parse(obtenerLicitacion(db, conLotes!.id)!.datos) as { lotes: unknown[] }).lotes.length, 3);
});

test('should_date_with_the_load_what_changes_without_a_new_publication', async (t) => {
  const { db } = abrir(t);
  await sincronizarCataluna(db, opciones(servir([fila(1)]).descargar));
  assert.equal(filasDe(db)[0]!.actualizada_en, '2026-12-10T10:00:00+01:00');

  const carga = 'Wed, 23 Dec 2026 09:00:08 GMT';
  const ampliada = fila(1, { termini_presentacio_ofertes: '2027-01-29T14:00:00.000' });
  const r = await sincronizarCataluna(db, opciones(servir([ampliada], { carga }).descargar));
  const [f] = filasDe(db);
  assert.deepEqual([r.cambiadas, f!.fecha_limite], [[f!.id], '2027-01-29T14:00:00']);
  assert.equal(f!.actualizada_en, '2026-12-23T09:00:08.000Z');

  const despues = servir([ampliada], { carga: 'Thu, 24 Dec 2026 09:00:08 GMT' });
  assert.deepEqual(
    (await sincronizarCataluna(db, opciones(despues.descargar))).cambiadas,
    [],
    'no ha cambiado nada más',
  );
});

test('should_keep_the_first_announcement_date_after_a_correction', async (t) => {
  const { db } = abrir(t);
  await sincronizarCataluna(db, opciones(servir([fila(1)]).descargar));
  const corregida = fila(1, { data_publicacio_anunci: '2026-12-21T10:00:00.000', durada_contracte: '3 anys' });
  await sincronizarCataluna(db, opciones(servir([corregida], { carga: 'Wed, 23 Dec 2026 09:00:08 GMT' }).descargar));
  const [f] = filasDe(db);
  assert.deepEqual(
    [obtenerLicitacion(db, f!.id)!.publicada_en, f!.actualizada_en],
    ['2026-12-10', '2026-12-21T10:00:00+01:00'],
  );
});

test('should_not_move_the_mark_if_the_reading_is_not_whole', async (t) => {
  const { db } = abrir(t);
  const { descargar } = servir([fila(1, {}, 1)]);
  let n = 0;
  const cambia: DescargarCataluna = async (url, desde) => {
    n += 1;
    const r = await descargar(url, desde);
    return n > 1 && r.data ? { ...r, data: { ...r.data, modificado: 'Wed, 23 Dec 2026 09:00:08 GMT' } } : r;
  };
  assert.match((await sincronizarCataluna(db, opciones(cambia))).error!, /^carga_cambiada/);

  const espera: DescargarCataluna = async () => ({
    data: null,
    error: { code: 'cataluna_http_429', message: 'x', reintentarDespuesMs: 9_000 },
  });
  const r = await sincronizarCataluna(db, opciones(espera));
  assert.deepEqual([r.error, r.reintentarDespuesMs], ['cataluna_http_429: x', 9_000]);

  const roto: DescargarCataluna = async () => ({ data: { texto: '<html>', modificado: CARGA }, error: null });
  assert.match((await sincronizarCataluna(db, opciones(roto))).error!, /^respuesta_invalida/);

  const raras = [fila(1), fila(2, { fase_publicacio: 'Fase nova' })];
  assert.match(
    (await sincronizarCataluna(db, opciones(servir(raras).descargar))).error!,
    /^entradas_ilegibles: 1 de 2/,
  );
  assert.deepEqual([syncEstado(db, 'cataluna').hasta, filasDe(db).length], [null, 1], 'lo que se entiende se guarda');
});

test('should_read_every_page_and_store_nothing_while_comparing', async (t) => {
  const { db } = abrir(t);
  const muchas = Array.from({ length: 5001 }, (_, i) => fila(i + 1));
  const { descargar, pedidas } = servir(muchas);
  const r = await sincronizarCataluna(db, opciones(descargar, { comparar: true }));
  assert.deepEqual([r.error, r.entradas, r.paginas], [null, 5001, 2]);
  assert.deepEqual(
    pedidas.map((p) => p.offset),
    [0, 5000],
  );
  const apuntadas = () => db.prepare('SELECT COUNT(*) FROM fuentes_comparadas').pluck().get();
  assert.deepEqual([filasDe(db).length, apuntadas()], [0, 5001]);

  const activa = servir([fila(1)]);
  await sincronizarCataluna(db, opciones(activa.descargar));
  assert.equal(activa.pedidas[0]!.desde, null, 'al activarla se lee otra vez, aunque la carga sea la misma');
  assert.deepEqual([filasDe(db).length, apuntadas()], [1, 0]);
});

test('should_join_the_copy_and_keep_its_title_in_spanish', async (t) => {
  const { db } = abrir(t);
  const copia = licitacion({ titulo: 'Servicio de datos para el Ayuntamiento', publicada: '2026-12-02' });
  const doc = { clase: 'pcap' as const, nombre: 'PCAP.pdf', url: `${FICHA}/pcap`, hash: null };
  const url = `${FICHA}/${uuid(1)}/300000000`;
  guardarDeFuente(db, { ...copia, id: 'a-7', atom_id: 'atom:a-7', fuente: 'agregadas', url, documentos: [doc] });
  await sincronizarCataluna(db, opciones(servir([fila(1)]).descargar));
  assert.deepEqual(
    filasDe(db).map((f) => [f.id, f.fecha_limite]),
    [['a-7', '2027-01-15T14:00:00']],
  );
  const f = obtenerLicitacion(db, 'a-7')!;
  assert.deepEqual([f.titulo, f.publicada_en], ['Servicio de datos para el Ayuntamiento', '2026-12-02']);
  assert.deepEqual((JSON.parse(f.datos) as { documentos: unknown }).documentos, [doc]);
});

test('should_not_discard_a_tender_whose_source_does_not_publish_documents', async (t) => {
  const { db } = abrir(t);
  await sincronizarCataluna(db, opciones(servir([fila(1)]).descargar));
  const { id } = filasDe(db)[0]!;
  db.prepare(
    "INSERT INTO oportunidades (licitacion_id, estado, creada_en, actualizada_en) VALUES (?, 'nueva', '', '')",
  ).run(id);
  assert.equal(descartarSinPliegos(db), 0);
  // Con la copia de la PLACSP ya se sabe si publica pliegos.
  const url = `${FICHA}/${uuid(1)}/300000000`;
  guardarDeFuente(db, {
    ...licitacion({ titulo: 'Servicio de datos', publicada: '2026-12-10' }),
    fuente: 'agregadas',
    url,
  });
  assert.deepEqual([filasDe(db).length, descartarSinPliegos(db)], [1, 1]);
});

test('should_say_what_went_wrong_without_the_detail_of_the_answer', () => {
  assert.equal(errorPublicoIngesta('cataluna_http_429: x'), 'HTTP 429');
  assert.equal(errorPublicoIngesta('respuesta_invalida: <html>'), 'La respuesta no tiene la forma esperada.');
  assert.match(errorPublicoIngesta('carga_cambiada: x')!, /^La fuente se actualizó durante la lectura/);
});

test('should_read_the_open_data_in_the_real_worker', async (t) => {
  const { dir } = abrir(t);
  const red = path.join(dir, 'red.mjs');
  const abierta = fila(1, { termini_presentacio_ofertes: '2099-01-12T14:00:00.000' });
  fs.writeFileSync(
    red,
    `globalThis.fetch = async (url) => url.startsWith('https://analisi.transparenciacatalunya.cat/resource/ybgg-dgi6.json?')
      ? new Response(${JSON.stringify(JSON.stringify([abierta]))}, { headers: { 'Last-Modified': '${CARGA}' } })
      : new Response('', { status: 404 });`,
  );
  const hilo = new Worker(new URL('../../src/dominios/licitaciones/worker.ts', import.meta.url), {
    execArgv: ['--import', 'tsx', '--import', pathToFileURL(red).href],
    workerData: datosDeIngesta(dir, ['cataluna']),
  });
  try {
    for await (const [msg] of on(hilo, 'message', { signal: AbortSignal.timeout(30_000) })) {
      const m = msg as DesdeIngesta;
      if (m.type === 'fatal') assert.fail(m.error);
      if (m.type !== 'estado' || !m.estado.fuentes['cataluna']?.ultima) continue;
      assert.equal(m.estado.fuentes['cataluna'].ultima.error, null);
      assert.equal(m.estado.contadores.total, 1);
      break;
    }
  } finally {
    await hilo.terminate();
  }
});
