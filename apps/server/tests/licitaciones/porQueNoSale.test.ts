// Oportunidades sin resultados: dónde está lo que se buscaba, o qué filtro lo dejó fuera.
import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { abrirNucleo } from '../../src/nucleo/db.js';
import { porQueNoSale } from '../../src/dominios/licitaciones/porQueNoSale.js';
import {
  evaluarConLotes,
  FILTROS_INICIALES,
  guardarFiltros,
  motivosFuera,
  type FiltrosData,
} from '../../src/dominios/licitaciones/prefiltro.js';
import { FiltroRevision, listaRevision } from '../../src/dominios/licitaciones/revision.js';
import {
  abrirLicitaciones,
  guardarLicitacion,
  marcarBorrada,
  type Db,
  type FilaLicitacion,
} from '../../src/dominios/licitaciones/store.js';
import { licitacionSintetica, resultadoSintetico } from '../helpers/licitacion.js';
import { escucharLocal } from '../helpers/servidorLocal.js';

process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lic-por-que-'));
const abiertas: Db[] = [];
after(() => {
  abiertas.forEach((d) => d.close());
  fs.rmSync(tmp, { recursive: true, force: true });
});

const AHORA = Date.parse('2026-10-22T08:00:00Z');
const FILTROS: FiltrosData = { ...FILTROS_INICIALES, cpv_prefijos: ['72'], palabras: ['datos'] };
type Cambios = Parameters<typeof licitacionSintetica>[0];

function base(filtros: Partial<FiltrosData> = {}): Db {
  const dir = path.join(tmp, String(abiertas.length + 1));
  abrirNucleo(dir).close();
  const db = abrirLicitaciones(dir);
  abiertas.push(db);
  guardarFiltros(db, { ...FILTROS, ...filtros });
  return db;
}

// Una licitación de servicios en plazo, de Madrid y con CPV 72: lo que cambia en cada test es lo que la deja fuera.
function guardar(db: Db, id: string, cambios: Cambios = {}): void {
  const l = licitacionSintetica({
    id,
    atom_id: `atom-${id}`,
    expediente: `EXP-${id}`,
    titulo: 'Plataforma de seguimiento de faros',
    estado: 'PUB',
    tipo_contrato: '2',
    cpvs: ['72000000'],
    nuts: 'ES300',
    presupuesto_sin_iva: 50_000,
    fecha_limite: '2026-11-10T14:00:00',
    fecha_solicitud: null,
    lotes: [],
    resultados: [],
    ...cambios,
  });
  guardarLicitacion(db, l);
}

function oportunidad(db: Db, id: string, estado: string, cambios: { veredicto?: string } = {}): void {
  db.prepare(
    `INSERT INTO oportunidades (licitacion_id, estado, motivo_prefiltro, veredicto_ia, creada_en, actualizada_en)
    VALUES (?, ?, 'CPV 72', ?, '2026-10-01T10:00:00Z', 'x')`,
  ).run(id, estado, cambios.veredicto ?? null);
}

const explicar = (db: Db, q: Record<string, string> = {}) =>
  porQueNoSale(db, FiltroRevision.parse({ texto: 'faros', ...q }), null, AHORA);
const motivos = (db: Db, q?: Record<string, string>) => explicar(db, q).items[0]!.motivos;

test('should_say_nothing_is_stored_when_the_tender_never_arrived', () => {
  const db = base();
  guardar(db, 'p-1', { titulo: 'Limpieza de playas' });

  assert.deepEqual(explicar(db), { total: 0, items: [] });
});

test('should_point_to_the_tab_or_the_pipeline_where_it_is', () => {
  // Arrange
  const db = base();
  guardar(db, 'p-1');
  guardar(db, 'p-2');
  guardar(db, 'p-3');
  oportunidad(db, 'p-1', 'descartada');
  oportunidad(db, 'p-2', 'en_preparacion');
  oportunidad(db, 'p-3', 'candidata');

  // Act
  const { total, items } = explicar(db);

  // Assert
  assert.equal(total, 3);
  assert.deepEqual(
    items
      .map(({ id, lugar, pestana, motivos: m }) => ({ id, lugar, pestana, motivos: m }))
      .sort((a, b) => (a.id < b.id ? -1 : 1)),
    [
      { id: 'p-1', lugar: 'pestana', pestana: 'descartadas', motivos: [] },
      { id: 'p-2', lugar: 'pipeline', pestana: null, motivos: [] },
      { id: 'p-3', lugar: 'pestana', pestana: 'sin_cribar', motivos: [] },
    ],
  );
  assert.equal(items[0]!.titulo, 'Plataforma de seguimiento de faros');
  assert.match(items[0]!.expediente, /^EXP-p-/);
});

test('should_send_what_is_already_resolved_to_the_presented_view', () => {
  // Arrange: el tablero del Pipeline solo guarda un año de lo resuelto
  const db = base();
  guardar(db, 'p-1', { estado: 'RES', fecha_limite: '2025-03-01T14:00:00' });
  guardar(db, 'p-2', { estado: 'RES', fecha_limite: '2025-03-01T14:00:00' });
  oportunidad(db, 'p-1', 'ganada');
  oportunidad(db, 'p-2', 'perdida');

  // Act y Assert
  assert.deepEqual(
    explicar(db).items.map((i) => i.lugar),
    ['presentadas', 'presentadas'],
  );
});

test('should_say_the_opinion_hides_it_whatever_the_open_tab_is', () => {
  // Arrange: con solo «Interesa» marcada, «Por revisar» no la enseña; buscarla desde otra pestaña no cambia eso
  const db = base();
  guardar(db, 'p-1');
  guardar(db, 'p-2');
  oportunidad(db, 'p-1', 'nueva', { veredicto: 'revisar' });
  oportunidad(db, 'p-2', 'descartada', { veredicto: 'revisar' });

  // Act
  const { items } = explicar(db, { pestana: 'errores', opinion: 'interesa' });

  // Assert: la opinión solo se elige en «Por revisar», y no esconde lo descartado
  assert.deepEqual(items.map((i) => [i.id, i.lugar, i.motivos.map((m) => m.codigo)]).sort(), [
    ['p-1', 'oculta', ['opinion']],
    ['p-2', 'pestana', []],
  ]);
});

test('should_name_the_screen_filter_that_hides_an_opportunity', () => {
  // Arrange
  const db = base();
  guardar(db, 'p-1');
  oportunidad(db, 'p-1', 'nueva', { veredicto: 'descartar' });
  const caso = (q: Record<string, string>) => {
    const { lugar, pestana, motivos: m } = explicar(db, { pestana: 'descartadas', ...q }).items[0]!;
    return { lugar, pestana, codigos: m.map((x) => x.codigo) };
  };

  // Act y Assert: la pestaña es la suya, y el filtro, el de la pantalla y no el de Ajustes
  const oculta = (...codigos: string[]) => ({ lugar: 'oculta', pestana: 'por_revisar', codigos });
  assert.deepEqual(caso({ importe_min: '60000' }), oculta('importe'));
  assert.deepEqual(caso({ comunidad: 'ES70' }), oculta('comunidad'));
  assert.deepEqual(caso({ cpv: '45', excluir: 'faros' }), oculta('tema', 'palabras'));
  assert.deepEqual(caso({ valoracion: 'solo_precio' }), oculta('valoracion'));
  assert.deepEqual(caso({ pestana: 'por_revisar', opinion: 'interesa' }), oculta('opinion'));
  assert.deepEqual(caso({}), { lugar: 'pestana', pestana: 'por_revisar', codigos: [] });
});

test('should_agree_with_the_list_on_what_each_screen_filter_hides', () => {
  // Arrange: lo mismo visto por la lista y por la explicación, con cada filtro
  const db = base();
  guardar(db, 'p-1');
  guardar(db, 'p-2', { fecha_limite: null, titulo: 'Faros sin plazo' });
  guardar(db, 'p-3', { nuts: 'ES705', presupuesto_sin_iva: 90_000, titulo: 'Subministrament per als fars i faros' });
  for (const id of ['p-1', 'p-2', 'p-3']) oportunidad(db, id, 'nueva', { veredicto: 'interesa' });
  db.prepare("UPDATE oportunidades SET renovacion_de = 'p-0' WHERE licitacion_id = 'p-2'").run();

  for (const q of [
    {},
    { comunidad: 'ES70' },
    { importe_max: '60000' },
    { idiomas: 'ca' },
    { cpv: '45' },
    { tipos: '3' },
  ]) {
    // Act
    const f = FiltroRevision.parse({ texto: 'faros', ...q });
    const enLista = listaRevision(db, f, AHORA)
      .items.map((i) => i.id)
      .sort();
    const segunExplica = porQueNoSale(db, f, null, AHORA)
      .items.filter((i) => i.lugar === 'pestana')
      .map((i) => i.id)
      .sort();

    // Assert
    assert.deepEqual(segunExplica, enLista, JSON.stringify(q));
  }
});

test('should_name_each_settings_filter_that_left_it_out', () => {
  // Arrange
  const caso = (filtros: Partial<FiltrosData>, cambios: Cambios) => {
    const db = base(filtros);
    guardar(db, 'p-1', cambios);
    const { lugar, motivos: m } = explicar(db).items[0]!;
    return { lugar, motivos: m };
  };
  const fuera = (codigo: string, valor: string | number | null) => ({ lugar: 'fuera', motivos: [{ codigo, valor }] });

  // Act y Assert
  assert.deepEqual(caso({}, { cpvs: ['45000000'] }), fuera('tema', '45000000'));
  assert.deepEqual(caso({ importe_min: 60_000 }, {}), fuera('importe', 50_000));
  assert.deepEqual(caso({ importe_max: 20_000 }, {}), fuera('importe', 50_000));
  assert.deepEqual(caso({ nuts_prefijos: ['ES70'] }, {}), fuera('comunidad', 'ES300'));
  assert.deepEqual(caso({}, { tipo_contrato: '3' }), fuera('tipo', 'Obras'));
  assert.deepEqual(caso({ excluir_palabras: ['Fáros'] }, {}), fuera('palabras', 'Fáros'));
  assert.deepEqual(
    caso({ excluir_idiomas: ['ca'] }, { titulo: 'Servei de manteniment dels fars i faros de la ciutat' }),
    fuera('idioma', 'ca'),
  );
});

test('should_name_all_the_filters_and_not_only_the_first', () => {
  const db = base({ importe_min: 60_000, nuts_prefijos: ['ES70'] });
  guardar(db, 'p-1', { cpvs: ['45000000'], tipo_contrato: '3' });

  assert.deepEqual(
    motivos(db).map((m) => m.codigo),
    ['tema', 'importe', 'tipo', 'comunidad'],
  );
});

test('should_blame_the_amount_when_no_lot_of_the_right_theme_fits_it', () => {
  // Arrange: el lote de datos se queda corto y el que llega al mínimo no es del tema
  const db = base({ importe_min: 40_000, palabras: ['datos'], cpv_prefijos: ['72'] });
  guardar(db, 'p-1', {
    cpvs: ['45000000'],
    presupuesto_sin_iva: 60_000,
    presentacion: { codigo: '1', maximo_lotes: null, maximo_adjudicables: null, combinacion: null },
    lotes: [
      { id: '1', nombre: 'Datos', presupuesto_sin_iva: 10_000, cpvs: ['72000000'] },
      { id: '2', nombre: 'Obra', presupuesto_sin_iva: 50_000, cpvs: ['45000000'] },
    ],
  });

  // Act y Assert: el total entra en el rango, así que no se enseña como culpable
  assert.deepEqual(motivos(db), [{ codigo: 'importe', valor: null }]);
});

test('should_blame_the_lots_when_the_cpv_of_the_contract_is_one_of_the_chosen', () => {
  // Arrange: solo se puede ir a un lote, y los dos son de obra
  const db = base();
  guardar(db, 'p-1', {
    presentacion: { codigo: '1', maximo_lotes: null, maximo_adjudicables: null, combinacion: null },
    lotes: [
      { id: '1', nombre: 'Muelle', presupuesto_sin_iva: 25_000, cpvs: ['45000000'] },
      { id: '2', nombre: 'Dique', presupuesto_sin_iva: 25_000, cpvs: ['45000000'] },
    ],
  });

  // Act y Assert
  assert.deepEqual(motivos(db), [{ codigo: 'tema_lotes', valor: null }]);
});

test('should_name_every_cpv_that_does_not_match', () => {
  const db = base();
  guardar(db, 'p-1', { cpvs: ['45000000', '71000000'] });

  assert.deepEqual(motivos(db), [{ codigo: 'tema', valor: '45000000,71000000' }]);
});

test('should_say_when_it_already_closed_was_withdrawn_or_has_no_deadline', () => {
  // Arrange
  const db = base();
  guardar(db, 'p-1', { titulo: 'Faros cerrada', fecha_limite: '2026-10-21T14:00:00' });
  guardar(db, 'p-2', { titulo: 'Faros anulada', estado: 'ANUL' });
  guardar(db, 'p-3', { titulo: 'Faros sin plazo', fecha_limite: null });
  guardar(db, 'p-4', { titulo: 'Faros retirada' });
  marcarBorrada(db, 'atom-p-4', '2026-10-20T09:00:00Z', null);
  const de = (texto: string) => explicar(db, { texto }).items.map((i) => ({ lugar: i.lugar, motivos: i.motivos }));

  // Act y Assert
  const fuera = (codigo: string, valor: string | null) => [{ lugar: 'fuera', motivos: [{ codigo, valor }] }];
  assert.deepEqual(de('cerrada'), fuera('cerrada', '2026-10-21T14:00:00'));
  assert.deepEqual(de('anulada'), fuera('cerrada', null));
  assert.deepEqual(de('plazo'), fuera('sin_plazo', null));
  assert.deepEqual(de('retirada'), fuera('retirada', '2026-10-20T09:00:00Z'));
});

test('should_say_an_opportunity_closed_instead_of_blaming_a_filter', () => {
  const db = base();
  guardar(db, 'p-1', { fecha_limite: '2026-10-21T14:00:00' });
  oportunidad(db, 'p-1', 'nueva');

  const { lugar, pestana, motivos: m } = explicar(db).items[0]!;

  assert.deepEqual(
    { lugar, pestana, m },
    {
      ...{ lugar: 'oculta', pestana: 'por_revisar' },
      m: [{ codigo: 'cerrada', valor: '2026-10-21T14:00:00' }],
    },
  );
});

test('should_point_to_the_deserted_tab_only_when_it_is_listed_there', () => {
  // Arrange
  const db = base();
  const desierta = resultadoSintetico({ codigo: '3', fecha: '2026-10-01', ofertas: 0, lote: null });
  guardar(db, 'p-1', { estado: 'RES', fecha_limite: '2026-09-01T14:00:00', resultados: [desierta] });

  // Act y Assert
  const { lugar, pestana } = explicar(db).items[0]!;
  assert.deepEqual({ lugar, pestana }, { lugar: 'pestana', pestana: 'desiertas' });
  assert.equal(explicar(db, { tipos: '3' }).items[0]!.lugar, 'fuera', 'con ese filtro tampoco sale en Desiertas');
});

test('should_say_it_is_about_to_enter_when_it_passes_every_filter', () => {
  const db = base();
  guardar(db, 'p-1');

  const { lugar, motivos: m } = explicar(db).items[0]!;

  assert.deepEqual({ lugar, m }, { lugar: 'fuera', m: [] });
});

test('should_show_first_what_can_still_be_acted_on_and_count_the_rest', () => {
  // Arrange: siete cerradas, una abierta fuera de filtros y una en el Pipeline
  const db = base();
  for (let i = 1; i <= 7; i += 1) guardar(db, `p-${i}`, { fecha_limite: '2025-01-10T14:00:00' });
  guardar(db, 'p-8', { tipo_contrato: '3' });
  guardar(db, 'p-9', { fecha_limite: '2026-10-01T14:00:00' });
  oportunidad(db, 'p-9', 'presentada');

  // Act
  const { total, items } = explicar(db);

  // Assert
  assert.equal(total, 9);
  assert.equal(items.length, 5);
  assert.deepEqual(
    items
      .slice(0, 2)
      .map((i) => i.id)
      .sort(),
    ['p-8', 'p-9'],
  );
});

test('should_not_let_old_opportunities_hide_the_one_still_open', () => {
  // Arrange: seis descartadas que cerraron hace tiempo y seis adjudicadas sin plazo publicado
  const db = base();
  for (let i = 1; i <= 6; i += 1) {
    guardar(db, `p-${i}`, { titulo: 'Faros', fecha_limite: '2025-03-01T14:00:00' });
    oportunidad(db, `p-${i}`, 'descartada');
    guardar(db, `a-${i}`, { titulo: 'Faros', estado: 'ADJ', fecha_limite: null });
  }
  guardar(db, 'p-9', { tipo_contrato: '3' });

  // Act y Assert
  assert.equal(explicar(db).items[0]!.id, 'p-9');
});

test('should_give_no_reason_exactly_when_the_prefilter_lets_it_in', () => {
  // Arrange: cada licitación con cada juego de filtros
  const licitaciones: Cambios[] = [
    {},
    { cpvs: ['45000000'] },
    { cpvs: ['45000000'], titulo: 'Datos de faros' },
    { estado: 'ANUL' },
    { fecha_limite: null },
    { presupuesto_sin_iva: null },
    {
      presentacion: { codigo: '2', maximo_lotes: null, maximo_adjudicables: null, combinacion: null },
      lotes: [{ id: '1', nombre: 'Datos', presupuesto_sin_iva: 10_000, cpvs: [] }],
    },
    {
      presentacion: { codigo: '3', maximo_lotes: 1, maximo_adjudicables: null, combinacion: null },
      lotes: [
        { id: '1', nombre: 'Uno', presupuesto_sin_iva: 10_000, cpvs: ['45000000'] },
        { id: '2', nombre: 'Dos', presupuesto_sin_iva: 40_000, cpvs: ['72000000'] },
      ],
    },
  ];
  const filtros: Partial<FiltrosData>[] = [
    {},
    { importe_min: 45_000 },
    { importe_max: 20_000 },
    { cpv_prefijos: [], palabras: [] },
    { nuts_prefijos: ['ES70'] },
    { tipos_contrato: [] },
    { excluir_palabras: ['faros'] },
  ];
  const db = base();
  licitaciones.forEach((c, i) => guardar(db, `p-${i + 1}`, c));
  const filas = db.prepare('SELECT * FROM licitaciones').all() as FilaLicitacion[];

  for (const cambio of filtros)
    for (const l of filas) {
      const f = { ...FILTROS, ...cambio };
      // Act y Assert
      assert.equal(
        motivosFuera(f, l, AHORA).length === 0,
        evaluarConLotes(f, l, AHORA) !== null,
        `${l.id} con ${JSON.stringify(cambio)}`,
      );
    }
});

describe('GET /api/licitaciones/revision/por-que-no-sale', () => {
  process.env.PLATAFORMA_DATA_DIR = path.join(tmp, 'ruta');
  process.env.LICITACIONES_ACTIVO = '0';
  let url = '';
  let cerrar: () => void = () => undefined;

  before(async () => {
    const express = (await import('express')).default;
    const { iniciarNucleo, cerrarNucleo } = await import('../../src/nucleo/contexto.js');
    const { dbLicitaciones, cerrarDbLicitaciones } = await import('../../src/dominios/licitaciones/db.js');
    const { rutasLicitaciones } = await import('../../src/dominios/licitaciones/rutas.js');
    iniciarNucleo();
    guardar(dbLicitaciones(), 'p-1');
    const app = express();
    app.use('/api/licitaciones', rutasLicitaciones());
    const server = escucharLocal(http.createServer(app));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/licitaciones/revision/por-que-no-sale`;
    cerrar = () => {
      server.close();
      cerrarDbLicitaciones();
      cerrarNucleo();
    };
  });
  after(() => cerrar());

  test('should_explain_a_search_and_reject_one_with_nothing_to_look_for', async () => {
    const buena = await fetch(`${url}?texto=faros&pestana=descartadas&pliegos=1`);
    const cuerpo = (await buena.json()) as { total: number; items: { id: string }[] };
    assert.equal(buena.status, 200);
    assert.deepEqual([cuerpo.total, cuerpo.items[0]?.id], [1, 'p-1']);
    for (const mala of ['', 'texto=a', 'texto=--', 'texto=faros&pestana=x', 'texto=faros&cpv=abc'])
      assert.equal((await fetch(`${url}?${mala}`)).status, 400, mala);
  });
});
