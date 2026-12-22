import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { on } from 'node:events';
import { test, type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { abrirNucleo } from '../../src/nucleo/db.js';
import { errorPublicoIngesta } from '../../src/dominios/licitaciones/erroresIngesta.js';
import { fichasSinLeer, type DescargarFicha } from '../../src/dominios/licitaciones/euskadi/fichas.js';
import { sincronizarEuskadi, type DescargarLista } from '../../src/dominios/licitaciones/euskadi/sincronizar.js';
import { guardarDeFuente } from '../../src/dominios/licitaciones/observaciones.js';
import type { LicitacionData } from '../../src/dominios/licitaciones/placsp/mapper.js';
import type { DesdeIngesta } from '../../src/dominios/licitaciones/protocolo.js';
import { abrirLicitaciones, obtenerLicitacion, syncEstado, type Db } from '../../src/dominios/licitaciones/store.js';
import { datosDeIngesta } from '../helpers/ingesta.js';
import { anuncio, enlace, ficha, fila, titulo, type Anuncio } from '../helpers/euskadi.js';
import { licitacion } from '../helpers/sinteticas.js';

const AHORA = Date.parse('2026-12-22T12:00:00Z');

function abrir(t: TestContext): { db: Db; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'euskadi-'));
  abrirNucleo(dir).close();
  const db = abrirLicitaciones(dir);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { db, dir };
}

/** La API y la web de fichas, con lo que se les ponga. `pedidas`: el número de cada ficha que se ha leído. */
function plataforma(lista: Anuncio[], fichas: Record<number, string | { code: string }> = {}) {
  const pedidas: number[] = [];
  const consultas: URLSearchParams[] = [];
  const descargar: DescargarLista = async (url) => {
    const q = new URL(url).searchParams;
    consultas.push(q);
    const fases = q.getAll('contract-procedure-status-id').map(Number);
    const desde = q.get('publication-date.gt');
    const suyos = lista.filter((a) =>
      desde ? (a.lastPublicationDate ?? '') >= desde : fases.includes(a.contractProcedureStatus?.id ?? 0),
    );
    const n = Number(q.get('currentPage'));
    const items = suyos.slice((n - 1) * 50, n * 50);
    const pagina = { totalItems: suyos.length, totalPages: Math.ceil(suyos.length / 50), currentPage: n };
    // Sin resultados la API no manda la lista.
    return { data: JSON.stringify(suyos.length ? { ...pagina, items } : pagina), error: null };
  };
  const descargarFicha: DescargarFicha = async (url) => {
    const n = Number(/expjaso(\d+)/.exec(url)![1]);
    pedidas.push(n);
    const f = fichas[n] ?? ficha();
    return typeof f === 'string' ? { data: f, error: null } : { data: null, error: { ...f, message: 'x' } };
  };
  const pasar = (db: Db, mas: { comparar?: boolean; ahora?: number } = {}) =>
    sincronizarEuskadi(db, {
      comparar: mas.comparar ?? false,
      ahora: () => mas.ahora ?? AHORA,
      descargar,
      descargarFicha,
      pausaMs: 0,
    });
  return { lista, fichas, pedidas, consultas, pasar };
}

const datosDe = (db: Db, id: string) => JSON.parse(obtenerLicitacion(db, id)!.datos) as LicitacionData;
const ids = (db: Db) => db.prepare('SELECT id FROM licitaciones ORDER BY id').pluck().all();

test('should_store_an_open_tender_with_what_the_list_and_its_page_say', async (t) => {
  const { db } = abrir(t);
  const r = await plataforma([anuncio(1)]).pasar(db);
  assert.deepEqual([r.error, r.entradas, r.errores, r.cambiadas], [null, 1, 0, ['k-jaso1']]);
  const l = obtenerLicitacion(db, 'k-jaso1')!;
  assert.deepEqual(
    [l.titulo, l.expediente, l.estado, l.tipo_contrato, l.procedimiento, l.fecha_limite, l.publicada_en],
    ['Servicio de datos 1', 'SER-1/2026', 'PUB', '2', '9', '2027-01-15T13:00:00', '2026-12-10'],
  );
  assert.deepEqual([l.organo_nombre, l.organo_nif, l.url], ['Ayuntamiento de Ejemplo-Alcaldía', null, enlace(1)]);
  assert.deepEqual([l.nuts, l.lugar, l.presupuesto_sin_iva, l.valor_estimado], ['ES213', 'Bizkaia', 38_235.96, 90_000]);
});

test('should_leave_out_what_is_not_published_or_no_longer_admits_offers', async (t) => {
  const { db } = abrir(t);
  const sinPublicar = anuncio(2);
  delete sinPublicar.mainEntityOfPage;
  const p = plataforma([anuncio(1), sinPublicar, anuncio(3, { deadlineDate: '2026-12-21' })]);
  const r = await p.pasar(db);
  assert.deepEqual([r.error, r.entradas, r.errores], [null, 2, 0]);
  assert.deepEqual([ids(db), p.pedidas], [['k-jaso1'], [1]]);
});

test('should_read_each_page_once_and_again_only_when_the_list_says_it_changed', async (t) => {
  const { db } = abrir(t);
  const p = plataforma([anuncio(1), anuncio(2)]);
  await p.pasar(db);
  assert.deepEqual((await p.pasar(db)).cambiadas, []);
  assert.deepEqual(p.pedidas, [1, 2]);

  p.lista[0] = anuncio(1, { deadlineDate: '2027-01-29' });
  p.fichas[1] = ficha({ limite: '29/01/2027 13:00' });
  assert.deepEqual((await p.pasar(db)).cambiadas, ['k-jaso1']);
  assert.deepEqual(p.pedidas, [1, 2, 1]);
  const l = obtenerLicitacion(db, 'k-jaso1')!;
  // Se publicó el mismo día que lo que ya se tenía: lleva la hora en que se supo.
  assert.deepEqual([l.fecha_limite, l.actualizada_en], ['2027-01-29T13:00:00', '2026-12-22T12:00:00.000Z']);
});

test('should_follow_to_the_end_only_what_it_already_had', async (t) => {
  const { db } = abrir(t);
  const p = plataforma([anuncio(1), anuncio(3)]);
  await p.pasar(db);
  const adjudicado = { contractProcedureStatus: { id: 5, name: 'Adjudicación' }, lastPublicationDate: '2026-12-21' };
  p.lista.splice(0, 1, anuncio(1, adjudicado), anuncio(2, adjudicado));
  p.fichas[1] = ficha({
    estado: 'Adjudicación',
    resolucion: [
      fila('Nº de licitadores presentados', '3'),
      titulo('Adjudicación'),
      fila('Precio sin IVA', '30.000'),
      fila('Fecha adjudicación', '21/12/2026'),
      fila('Razón social', 'Empresa de Ejemplo, S.L.'),
      fila('CIF', 'B00000018'),
    ],
  });
  await p.pasar(db);
  assert.deepEqual(
    [ids(db), p.pedidas],
    [
      ['k-jaso1', 'k-jaso3'],
      [1, 3, 1],
    ],
  );
  const cambios = p.consultas.find((q) => q.has('publication-date.gt'))!;
  assert.ok(!cambios.getAll('contract-procedure-type-id').includes('10'), 'sin los contratos menores');
  // Con margen: a un día ya publicado se le pueden sumar anuncios después.
  assert.equal(cambios.get('publication-date.gt'), '2026-12-17');
  const l = datosDe(db, 'k-jaso1');
  assert.equal(obtenerLicitacion(db, 'k-jaso1')!.estado, 'ADJ');
  assert.deepEqual(
    l.resultados.map((r) => [r.lote, r.codigo, r.fecha, r.ofertas, r.adjudicatario_nif, r.importe_sin_iva]),
    [[null, '8', '2026-12-21', 3, 'B00000018', 30_000]],
  );
});

test('should_not_answer_for_what_it_has_not_been_able_to_see', async (t) => {
  const { db } = abrir(t);
  const p = plataforma([anuncio(1, { lastPublicationDate: '2026-12-22' })]);
  await p.pasar(db);
  const estado = () => [syncEstado(db, 'euskadi').hasta, syncEstado(db, 'euskadi').cobertura_desde];
  assert.deepEqual(estado(), ['2026-12-22T12:00:00.000Z', '2026-12-22T12:00:00.000Z'], 'el día de hoy no ha acabado');

  const manana = AHORA + 24 * 60 * 60_000;
  await p.pasar(db, { ahora: manana });
  assert.deepEqual(estado(), ['2026-12-22T22:59:59.000Z', '2026-12-22T12:00:00.000Z']);

  const meses = Date.parse('2027-03-22T12:00:00Z');
  p.lista[0] = anuncio(1, { deadlineDate: '2027-04-15' });
  await p.pasar(db, { ahora: meses });
  assert.deepEqual(estado(), ['2026-12-22T22:59:59.000Z', '2027-03-22T12:00:00.000Z'], 'tras meses parada');
});

test('should_store_what_the_list_says_when_a_page_cannot_be_read_and_try_it_again', async (t) => {
  const { db } = abrir(t);
  // Con más licitaciones para que una sola no parezca un cambio de formato.
  const otras = Array.from({ length: 30 }, (_, i) => anuncio(i + 10));
  const p = plataforma([anuncio(1), ...otras], { 1: { code: 'euskadi_http_404' } });
  const r = await p.pasar(db);
  assert.deepEqual([r.error, r.errores, ids(db).length], [null, 1, 31]);
  const [l, d] = [obtenerLicitacion(db, 'k-jaso1')!, datosDe(db, 'k-jaso1')];
  assert.deepEqual([l.fecha_limite, l.cpvs, d.documentos], ['2027-01-15T23:59:59', '', []]);
  assert.deepEqual(fichasSinLeer(db), { pendientes: 1, fallidos: 0 });

  p.fichas[1] = '<html><body>En mantenimiento</body></html>';
  for (let i = 0; i < 6; i += 1) await p.pasar(db);
  assert.deepEqual(fichasSinLeer(db), { pendientes: 0, fallidos: 1 });
  assert.equal(p.pedidas.filter((n) => n === 1).length, 5, 'no insiste para siempre');

  p.lista[0] = anuncio(1, { lastPublicationDate: '2026-12-21' });
  p.fichas[1] = ficha();
  await p.pasar(db);
  assert.deepEqual([fichasSinLeer(db), datosDe(db, 'k-jaso1').documentos.length], [{ pendientes: 0, fallidos: 0 }, 3]);

  // Si lo que falla es volver a leerla, se queda lo que ya se sabía. Y al cerrarse se le dan otros cinco intentos.
  p.lista[0] = anuncio(1, { lastPublicationDate: '2026-12-22' });
  p.fichas[1] = { code: 'euskadi_http_404' };
  for (let i = 0; i < 5; i += 1) await p.pasar(db);
  assert.deepEqual([fichasSinLeer(db).fallidos, datosDe(db, 'k-jaso1').documentos.length], [1, 3]);
  const cerrado = { id: 4, name: 'Plazo cerrado' };
  p.lista[0] = anuncio(1, { lastPublicationDate: '2026-12-22', contractProcedureStatus: cerrado });
  p.fichas[1] = ficha({ estado: 'Plazo cerrado' });
  await p.pasar(db);
  assert.deepEqual([fichasSinLeer(db).fallidos, obtenerLicitacion(db, 'k-jaso1')!.estado], [0, 'EV']);
});

test('should_stop_when_the_site_fails_and_go_on_from_there_in_the_next_round', async (t) => {
  const { db } = abrir(t);
  const p = plataforma([
    anuncio(1),
    anuncio(2, { deadlineDate: '2027-01-16' }),
    anuncio(3, { deadlineDate: '2027-01-17' }),
  ]);
  p.fichas[2] = { code: 'euskadi_http_503' };
  const r = await p.pasar(db);
  assert.match(r.error!, /^euskadi_http_503/);
  assert.deepEqual([ids(db), p.pedidas], [['k-jaso1'], [1, 2]], 'primero lo que antes vence');
  assert.equal(syncEstado(db, 'euskadi').ultima_consulta_exitosa, null);

  p.fichas[2] = ficha();
  assert.equal((await p.pasar(db)).error, null);
  assert.deepEqual([ids(db).length, p.pedidas], [3, [1, 2, 2, 3]]);
  assert.ok(syncEstado(db, 'euskadi').ultima_consulta_exitosa);
});

test('should_say_so_when_the_format_of_the_list_or_of_the_pages_changes', async (t) => {
  const { db } = abrir(t);
  const rara = { ...anuncio(1), lastPublicationDate: 'ayer' };
  assert.match((await plataforma([rara, anuncio(2)]).pasar(db)).error!, /^entradas_ilegibles: 1 de 2/);
  assert.deepEqual([ids(db), syncEstado(db, 'euskadi').hasta], [[], null]);

  const lista = [1, 2, 3].map((n) => anuncio(n));
  const vacias = Object.fromEntries(lista.map((_, i) => [i + 1, '<html></html>']));
  assert.match((await plataforma(lista, vacias).pasar(db)).error!, /^entradas_ilegibles: 3 de 3/);
  assert.equal(ids(db).length, 3, 'las licitaciones se ven igualmente');

  const invalida = await sincronizarEuskadi(db, {
    comparar: false,
    descargar: async () => ({ data: '{"totalItems": 3, "totalPages": 1}', error: null }),
    pausaMs: 0,
  });
  assert.match(invalida.error!, /^respuesta_invalida/);

  // Si dejara de venir el enlace a la ficha, todo parecería sin publicar.
  const sinEnlace = [1, 2].map((n) => ({ ...anuncio(n), mainEntityOfPage: undefined }));
  const antes = syncEstado(db, 'euskadi').ultima_consulta_exitosa;
  assert.match((await plataforma(sinEnlace).pasar(db)).error!, /^respuesta_invalida: No hay/);
  assert.equal(syncEstado(db, 'euskadi').ultima_consulta_exitosa, antes);
  assert.equal(errorPublicoIngesta('euskadi_http_403: x'), 'HTTP 403');
});

test('should_read_every_page_of_the_list_and_store_nothing_while_comparing', async (t) => {
  const { db } = abrir(t);
  const p = plataforma(Array.from({ length: 51 }, (_, i) => anuncio(i + 1)));
  const r = await p.pasar(db, { comparar: true });
  const apuntadas = () => db.prepare("SELECT COUNT(*) FROM fuentes_comparadas WHERE fuente = 'euskadi'").pluck().get();
  assert.deepEqual([r.error, r.entradas, r.paginas, p.pedidas], [null, 51, 2, []]);
  assert.deepEqual([ids(db).length, apuntadas()], [0, 51]);
  await p.pasar(db, { comparar: true });
  assert.ok(!p.consultas.some((q) => q.has('publication-date.gt')), 'sin seguir nada, no pregunta por lo que cambia');
  await p.pasar(db);
  assert.deepEqual([ids(db).length, apuntadas()], [51, 0]);
});

test('should_join_the_copy_without_repeating_lots_or_documents', async (t) => {
  const { db } = abrir(t);
  const lote = (id: string, nombre: string) => ({ id, nombre, presupuesto_sin_iva: null, cpvs: [] });
  const doc = (nombre: string) => ({
    clase: 'pcap' as const,
    nombre,
    url: `https://example.org/${nombre}`,
    hash: null,
  });
  guardarDeFuente(db, {
    ...licitacion({ titulo: 'Servicio de datos 1', publicada: '2026-12-10' }),
    id: 'a-7',
    atom_id: 'atom:a-7',
    fuente: 'agregadas',
    url: enlace(1),
    // La PLACSP les da códigos suyos y les cambia las mayúsculas, a veces también los espacios.
    lotes: [lote('668888', 'Soporte y formación'), lote('668887', 'Analíticade datos')],
    documentos: [doc('PCAP.pdf'), doc('Corrección.pdf')],
  });
  const p = plataforma([anuncio(1)], {
    1: ficha({
      lotes: [
        [fila('Identificador', 'Lote 1: datos'), fila('Objeto del contrato', 'ANALÍTICA DE DATOS')],
        [fila('Identificador', 'Lote 2: soporte'), fila('Objeto del contrato', 'SOPORTE Y FORMACIÓN')],
      ].map((x, i) => [...x, fila('Presupuesto del contrato sin IVA', `${i + 1}0.000`)]),
    }),
  });
  await p.pasar(db);
  assert.deepEqual(ids(db), ['a-7']);
  const l = datosDe(db, 'a-7');
  assert.deepEqual(
    l.lotes.map((x) => [x.id, x.nombre, x.presupuesto_sin_iva]).sort(),
    [
      ['668887', 'ANALÍTICA DE DATOS', 10_000],
      ['668888', 'SOPORTE Y FORMACIÓN', 20_000],
    ],
    'con el código que ya tenían',
  );
  assert.deepEqual(
    l.documentos.map((d) => d.nombre),
    ['PCAP.pdf', 'PPT.pdf', 'Consulta 1.pdf', 'Corrección.pdf'],
  );
});

test('should_read_the_list_and_the_pages_in_the_real_worker', async (t) => {
  const { dir } = abrir(t);
  const red = path.join(dir, 'red.mjs');
  const abierta = anuncio(1, { deadlineDate: '2099-01-15' });
  const lista = JSON.stringify({ totalItems: 1, totalPages: 1, items: [abierta] });
  // En la codificación de la web: la «ó» de «Tramitación» es un solo byte.
  const pagina = Buffer.from(ficha(), 'latin1').toString('base64');
  fs.writeFileSync(
    red,
    `globalThis.fetch = async (url) => url.startsWith('https://api.euskadi.eus/procurements/contracting-notices?')
      ? new Response(${JSON.stringify(lista)})
      : url === ${JSON.stringify(enlace(1))} ? new Response(Buffer.from('${pagina}', 'base64')) : new Response('', { status: 404 });`,
  );
  const hilo = new Worker(new URL('../../src/dominios/licitaciones/worker.ts', import.meta.url), {
    execArgv: ['--import', 'tsx', '--import', pathToFileURL(red).href],
    workerData: datosDeIngesta(dir, ['euskadi']),
  });
  try {
    for await (const [msg] of on(hilo, 'message', { signal: AbortSignal.timeout(30_000) })) {
      const m = msg as DesdeIngesta;
      if (m.type === 'fatal') assert.fail(m.error);
      if (m.type !== 'estado' || !m.estado.fuentes['euskadi']?.ultima) continue;
      const { error, errores } = m.estado.fuentes['euskadi'].ultima;
      assert.deepEqual([error, errores, m.estado.contadores.total], [null, 0, 1]);
      break;
    }
  } finally {
    await hilo.terminate();
  }
});
