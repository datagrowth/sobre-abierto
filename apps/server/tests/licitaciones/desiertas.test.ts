// Mercado › Desiertas: lo que quedó desierto en los últimos 12 meses, por lote y con los filtros de Oportunidades.
import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { abrirLicitaciones, guardarLicitacion } from '../../src/dominios/licitaciones/store.js';
import { abrirNucleo } from '../../src/nucleo/db.js';
import { desiertasQuePasan, FiltroDesiertas, listaDesiertas } from '../../src/dominios/licitaciones/desiertas/lista.js';
import { FILTROS_INICIALES, pasaResuelto } from '../../src/dominios/licitaciones/prefiltro.js';
import { licitacionSintetica, resultadoSintetico, type Resultado } from '../helpers/licitacion.js';
import { escucharLocal } from '../helpers/servidorLocal.js';

const AHORA = Date.now();
const DIA = 86_400_000;
const hace = (dias: number) => new Date(AHORA - dias * DIA).toISOString().slice(0, 10);
const ORGANO = { nombre: 'Cabildo de Isla Ejemplo', nif: 'P0000002F', dir3: null, ciudad: null };

function base() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desiertas-'));
  const dbNucleo = abrirNucleo(dir);
  return { db: abrirLicitaciones(dir), dbNucleo, dir };
}

// Un resultado con su código, hace cuántos días y cuántas ofertas (null: sin dato); sin adjudicatario ni importe.
const r = (codigo: string, dias: number, ofertas: number | null, lote: string | null = null): Resultado =>
  resultadoSintetico({
    codigo,
    fecha: hace(dias),
    ofertas,
    lote,
    adjudicatario_nif: null,
    adjudicatario_nombre: null,
    importe_sin_iva: null,
  });

type Db = ReturnType<typeof base>['db'];
const contrato = (
  db: Db,
  id: string,
  resultados: Resultado[],
  cambios: Parameters<typeof licitacionSintetica>[0] = {},
) => guardarLicitacion(db, licitacionSintetica({ id, organo: ORGANO, resultados, ...cambios }));

const resumen = (db: Db, consulta = '') =>
  listaDesiertas(db, FiltroDesiertas.parse(Object.fromEntries(new URLSearchParams(consulta))), AHORA);

test('should_list_what_was_deserted_in_the_last_twelve_months_by_lot', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('3', 10, 0)]);
  contrato(db, 'p-2', [r('7', 20, 2, '1'), r('8', 20, 3, '2')], {
    lotes: [
      { id: '1', nombre: 'Lote 1: Hojas de datos', presupuesto_sin_iva: 30_000, cpvs: [] },
      { id: '2', nombre: 'Lote 2: Portátiles', presupuesto_sin_iva: 70_000, cpvs: [] },
    ],
  });
  contrato(db, 'p-3', [r('6', 30, 1)]);
  contrato(db, 'p-4', [r('3', 40, null)]);
  contrato(db, 'p-5', [r('3', 60, 0), r('8', 50, 2)]);
  contrato(db, 'p-6', [r('3', 400, 0)]);
  contrato(db, 'p-7', [r('4', 10, 0)]);
  contrato(db, 'p-8', [r('3', 10, 0)]);
  db.prepare("UPDATE licitaciones SET borrada_en = '2026-01-01T00:00:00Z' WHERE id = 'p-8'").run();

  const lista = resumen(db);

  assert.equal(lista.total, 4);
  assert.deepEqual(
    lista.items.map((i) => [i.id, i.que_paso, i.importe]),
    [
      ['p-1|', 'No se presentó nadie', 100_000],
      ['p-2|1', 'Se presentaron 2 y ninguna valió', 30_000],
      ['p-3|', 'Se presentó 1 y no valió', 100_000],
      ['p-4|', 'Sin dato de ofertas', 100_000],
    ],
  );
  const [primera, segunda] = lista.items;
  assert.equal(primera?.licitacion_id, 'p-1');
  assert.equal(primera?.lote, '');
  assert.equal(primera?.fecha, hace(10));
  assert.equal(primera?.organo, 'Cabildo de Isla Ejemplo');
  assert.equal(primera?.ofertas, 0);
  assert.equal(primera?.nombre_lote, null);
  assert.equal(segunda?.nombre_lote, 'Lote 1: Hojas de datos');
  assert.equal(segunda?.lote, '1');
  assert.equal(primera?.avisar, false);
  assert.equal(primera?.encontrada_id, null);
  assert.equal('vista_en' in (primera ?? {}), false, 'la hora en que se conoció es interna');
});

test('should_show_only_the_latest_result_of_a_lot_and_leave_out_future_typos', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('6', 30, 0), r('7', 10, 0)]);
  contrato(db, 'p-2', [r('3', -1, 0)]);
  contrato(db, 'p-3', [r('3', -2, 0)]);
  contrato(db, 'p-4', [r('3', -200, 0)]);

  const lista = resumen(db);

  assert.deepEqual(
    lista.items.map((i) => [i.id, i.fecha]),
    [
      ['p-2|', hace(-1)],
      ['p-1|', hace(10)],
    ],
    'mañana todavía cuenta (huso horario); más tarde, es una errata y no encabeza la lista',
  );
  assert.equal(lista.total, 2);
});

test('should_count_a_lot_as_not_deserted_when_the_same_lot_was_awarded_even_earlier', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('8', 80, 3), r('3', 20, 0)]);
  contrato(db, 'p-2', [r('8', 20, 3, '1'), r('3', 20, 0, '2')]);

  assert.deepEqual(
    resumen(db).items.map((i) => i.id),
    ['p-2|2'],
  );
});

test('should_filter_deserted_ones_like_the_prefilter', () => {
  const { db } = base();
  contrato(db, 'p-f', [r('3', 10, 0)], {
    titulo: 'Formación en hojas de cálculo',
    cpvs: ['80000000'],
    nuts: 'ES705',
    tipo_contrato: '2',
    presupuesto_sin_iva: 20_000,
  });
  contrato(db, 'p-s', [r('3', 20, 1, '1'), r('3', 20, 2, '2')], {
    titulo: 'Suministro de licencias',
    cpvs: ['48000000'],
    nuts: 'ES300',
    tipo_contrato: '1',
    presupuesto_sin_iva: 100_000,
    lotes: [
      { id: '1', nombre: 'Hojas de datos', presupuesto_sin_iva: 30_000, cpvs: ['48000000'] },
      { id: '2', nombre: 'Portátiles', presupuesto_sin_iva: 70_000, cpvs: ['30000000'] },
    ],
  });
  contrato(db, 'p-o', [r('3', 30, 0)], {
    titulo: 'Obra de la sede',
    expediente: 'OBR-2026-14',
    cpvs: ['45000000'],
    nuts: 'ES300',
    tipo_contrato: '3',
    presupuesto_sin_iva: 200_000,
  });

  const consultas: [string, string[]][] = [
    ['', ['p-f|', 'p-s|1', 'p-s|2', 'p-o|']],
    ['cpv=80', ['p-f|']],
    ['cpv=30', ['p-s|2']],
    ['palabras=hojas', ['p-f|', 'p-s|1']],
    ['excluir=obra', ['p-f|', 'p-s|1', 'p-s|2']],
    ['tipos=1', ['p-s|1', 'p-s|2']],
    ['comunidad=ES70', ['p-f|']],
    ['importe_max=50000', ['p-f|', 'p-s|1']],
    ['importe_min=50000', ['p-s|2', 'p-o|']],
    ['texto=isla hojas', ['p-f|', 'p-s|1']],
    ['texto=FORMACION calculo', ['p-f|']],
    ['texto=obr-2026-14', ['p-o|']],
    ['texto=portatiles', ['p-s|2']],
    ['texto=%21%21', ['p-f|', 'p-s|1', 'p-s|2', 'p-o|']],
    ['texto=inexistente', []],
  ];
  for (const [consulta, ids] of consultas)
    assert.deepEqual(
      resumen(db, consulta).items.map((i) => i.id),
      ids,
      consulta || 'sin filtros',
    );

  const pagina = resumen(db, 'limite=1&pagina=2');
  assert.equal(pagina.total, 4);
  assert.deepEqual(
    pagina.items.map((i) => i.id),
    ['p-s|1'],
  );
});

test('should_apply_the_prefilter_rules_to_a_resolved_one_without_asking_for_a_deadline', () => {
  const x = {
    titulo: 'Análisis de datos',
    nombre_lote: null,
    tipo_contrato: '2',
    nuts: 'ES705',
    cpvs: ',72000000,',
    importe: 50_000,
  };
  assert.equal(pasaResuelto(FILTROS_INICIALES, x), true);
  assert.equal(pasaResuelto(FILTROS_INICIALES, { ...x, tipo_contrato: '1' }), false);
  assert.equal(pasaResuelto(FILTROS_INICIALES, { ...x, cpvs: ',45000000,', titulo: 'Obra' }), false);
  assert.equal(pasaResuelto(FILTROS_INICIALES, { ...x, cpvs: ',45000000,', nombre_lote: 'Cuadro de mando' }), true);
  assert.equal(pasaResuelto({ ...FILTROS_INICIALES, excluir_palabras: ['análisis'] }, x), false);
  assert.equal(pasaResuelto({ ...FILTROS_INICIALES, nuts_prefijos: ['ES30'] }, x), false);
  assert.equal(pasaResuelto({ ...FILTROS_INICIALES, importe_max: 10_000 }, x), false);
  assert.equal(pasaResuelto({ ...FILTROS_INICIALES, importe_max: 10_000 }, { ...x, importe: null }), true);
  const catalan = { ...x, titulo: 'Servei de manteniment i suport de la plataforma de dades' };
  assert.equal(pasaResuelto(FILTROS_INICIALES, catalan), true);
  assert.equal(pasaResuelto({ ...FILTROS_INICIALES, excluir_idiomas: ['ca'] }, catalan), false);
});

// Sin tema ni tipo: pasa cualquier desierta.
const resumenFiltros = () => ({ ...FILTROS_INICIALES, cpv_prefijos: [], palabras: [], tipos_contrato: [] });

test('should_keep_only_what_the_platform_knew_since_a_given_moment', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('3', 10, 0)]);
  contrato(db, 'p-2', [r('3', 12, 0)]);
  contrato(db, 'p-3', [r('3', 12, 0)]);
  const vista = (id: string, cuando: string | null) =>
    db.prepare('UPDATE adjudicaciones SET vista_en = ? WHERE licitacion_id = ?').run(cuando, id);
  vista('p-1', new Date(AHORA - 2 * DIA).toISOString());
  vista('p-2', new Date(AHORA - 11 * DIA).toISOString());
  vista('p-3', null);
  const desde = new Date(AHORA - 5 * DIA).toISOString();

  const nuevas = desiertasQuePasan(db, resumenFiltros(), { ahoraMs: AHORA, conocidaDesde: desde });

  assert.deepEqual(
    nuevas.map((i) => i.id),
    ['p-1|'],
    'p-3 no tiene hora vista y su día oficial es anterior',
  );
  assert.equal(desiertasQuePasan(db, resumenFiltros(), { ahoraMs: AHORA }).length, 3);
});

test('should_mark_the_ones_someone_asked_to_be_told_about', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('3', 10, 0)]);
  contrato(db, 'p-2', [r('3', 20, 0, '1')], {
    lotes: [{ id: '1', nombre: 'Uno', presupuesto_sin_iva: 5_000, cpvs: [] }],
  });
  contrato(db, 'p-3', [r('3', 30, 0)]);
  const seguir = db.prepare(
    `INSERT INTO desiertas_seguidas (licitacion_id, lote, desierta_en, usuario_id, creada_en, encontrada_id)
    VALUES (?, ?, ?, 1, ?, ?)`,
  );
  seguir.run('p-1', '', hace(10), new Date(AHORA).toISOString(), null);
  seguir.run('p-2', '1', hace(20), new Date(AHORA).toISOString(), 'p-nueva');

  assert.deepEqual(
    resumen(db).items.map((i) => [i.id, i.avisar, i.encontrada_id]),
    [
      ['p-1|', true, null],
      ['p-2|1', true, 'p-nueva'],
      ['p-3|', false, null],
    ],
  );
});

describe('GET /api/licitaciones/desiertas', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'desiertas-ruta-'));
  process.env.PLATAFORMA_DATA_DIR = path.join(tmp, 'datos');
  process.env.LICITACIONES_ACTIVO = '0';
  process.env.NODE_ENV = 'test';
  let server: http.Server;
  let url = '';
  let cerrar: () => void = () => undefined;

  before(async () => {
    const express = (await import('express')).default;
    const { iniciarNucleo, cerrarNucleo } = await import('../../src/nucleo/contexto.js');
    const { dbLicitaciones, cerrarDbLicitaciones } = await import('../../src/dominios/licitaciones/db.js');
    const { rutasLicitaciones } = await import('../../src/dominios/licitaciones/rutas.js');
    iniciarNucleo();
    contrato(dbLicitaciones(), 'p-1', [r('3', 10, 0)]);
    const app = express();
    app.use('/api/licitaciones', rutasLicitaciones());
    server = escucharLocal(http.createServer(app));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/licitaciones/desiertas`;
    cerrar = () => {
      server.close();
      cerrarDbLicitaciones();
      cerrarNucleo();
    };
  });
  after(() => {
    cerrar();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  test('should_serve_the_deserted_list_and_reject_a_bad_query_with_400', async () => {
    const buena = await fetch(`${url}?limite=10`);
    const cuerpo = (await buena.json()) as { total: number; items: { id: string }[] };
    assert.equal(buena.status, 200);
    assert.equal(cuerpo.total, 1);
    assert.equal(cuerpo.items[0]?.id, 'p-1|');
    for (const mala of ['limite=0', 'comunidad=Canarias', 'cpv=abc', 'importe_min=-1', 'pagina=x'])
      assert.equal((await fetch(`${url}?${mala}`)).status, 400, mala);
  });
});
