// El encaje que tendríamos en un contrato que quedó desierto: cada criterio con un caso pequeño calculado a mano, y lo que
// sale de la base en la lista de Desiertas.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ContextoEncaje } from '../../src/dominios/licitaciones/encaje.js';
import type { Evaluacion } from '../../src/dominios/licitaciones/evaluador.js';
import type { LicitacionData } from '../../src/dominios/licitaciones/placsp/mapper.js';
import { encajeDesierta, type EntradaDesierta } from '../../src/dominios/licitaciones/desiertas/encaje.js';
import { FiltroDesiertas, listaDesiertas } from '../../src/dominios/licitaciones/desiertas/lista.js';
import { abrirLicitaciones, guardarLicitacion, type Db } from '../../src/dominios/licitaciones/store.js';
import { abrirNucleo } from '../../src/nucleo/db.js';
import { guardarPerfilEmpresa } from '../../src/nucleo/empresa.js';
import { EMPRESA_EJEMPLO } from '../fixtures/empresaEjemplo.js';
import { licitacionSintetica, resultadoSintetico } from '../helpers/licitacion.js';

process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'desiertas-encaje-'));
const abiertas: { close: () => void }[] = [];
after(() => {
  abiertas.forEach((d) => d.close());
  fs.rmSync(tmp, { recursive: true, force: true });
});

const AHORA = Date.parse('2026-10-22T08:00:00Z');

// ─── Cada criterio ───────────────────────────────────────────────────────────

const requisito = (resultado: Evaluacion['resultado']): Evaluacion => ({
  origen: 'placsp',
  clase: 'experiencia',
  etiqueta: 'Experiencia',
  descripcion: 'x',
  lote: null,
  exigido: null,
  resultado,
  excluyente: false,
  motivo: '',
});
const ctx = (x: Partial<ContextoEncaje> = {}): ContextoEncaje => ({
  perfilCpvs: [],
  nuestras: [],
  resueltas: 0,
  ganadas: [],
  enPreparacion: [],
  nifPropio: null,
  ofertasEsperadas: () => null,
  concentracion: () => null,
  ahoraMs: AHORA,
  ...x,
});
const entrada = (x: Partial<EntradaDesierta> = {}): EntradaDesierta => ({
  afinidad: { valor: null, detalle: 'Sin datos: x.' },
  ofertas: null,
  otrasDesiertas: null,
  importe: null,
  organo_nif: null,
  requisitos: [],
  semaforo: { color: 'verde', motivo: 'Cumplimos.', bloqueos: [] },
  ...x,
});
const criterio = (e: ReturnType<typeof encajeDesierta>, clave: string) => e.componentes.find((c) => c.clave === clave)!;

test('should_weigh_subject_solvency_gap_economy_and_history_and_nothing_else', () => {
  const e = encajeDesierta(ctx(), entrada());

  assert.deepEqual(
    e.componentes.map((c) => [c.etiqueta, Math.round(c.peso * 100)]),
    [
      ['Temática', 35],
      ['Solvencia y medios', 20],
      ['Hueco', 15],
      ['Economía', 15],
      ['Historial', 15],
    ],
  );
  assert.equal(e.valor, null, 'sin ningún dato no hay encaje');
  assert.equal(
    e.componentes.some((c) => c.de_hermes),
    false,
    'ninguno lleva la opinión de Hermes',
  );
});

test('should_take_the_subject_from_the_affinity_with_its_reason', () => {
  const afinidad = { valor: 64, detalle: 'Título: 40 de 60, lo más parecido es «Curso» · CPV: 24 de 40' };

  const e = encajeDesierta(ctx(), entrada({ afinidad }));

  assert.equal(criterio(e, 'tematica').valor, 64);
  assert.equal(criterio(e, 'tematica').detalle, afinidad.detalle);
  assert.equal(e.valor, 64, 'los demás no tienen datos y no cuentan');
});

test('should_see_more_gap_when_nobody_bid_and_when_the_organ_keeps_failing', () => {
  const hueco = (ofertas: number | null, otrasDesiertas: number | null) =>
    criterio(encajeDesierta(ctx(), entrada({ ofertas, otrasDesiertas })), 'hueco');

  assert.equal(hueco(0, 0).valor, 80);
  assert.equal(hueco(3, 0).valor, 50);
  assert.equal(hueco(0, 1).valor, 80, 'otra desierta no es una racha');
  assert.equal(hueco(0, 2).valor, 100);
  assert.equal(hueco(3, 5).valor, 70);
  assert.equal(hueco(3, null).valor, 50, 'sin saber qué órgano es no se suma nada');
  assert.equal(hueco(null, 5).valor, null, 'sin saber si hubo ofertas no hay dato');
  assert.equal(hueco(0, 1).detalle, 'No se presentó nadie');
  assert.equal(
    hueco(1, 2).detalle,
    'Hubo ofertas y ninguna valió · el órgano tiene otros 2 contratos desiertos en 12 meses',
  );
  assert.equal(hueco(null, 5).detalle, 'No consta cuántas ofertas hubo.');
});

test('should_share_solvency_economy_and_history_with_the_fit_of_an_opportunity', () => {
  const nuestras = ['ganada', 'ganada', 'ganada', 'perdida', 'perdida'].map((resultado, i) => ({
    licitacion_id: `p-${i}`,
    resultado,
    organo_nif: 'Q1',
    cpvs: '',
    presupuesto: 50_000,
  }));

  const e = encajeDesierta(
    ctx({ nuestras, resueltas: 5, ganadas: [50_000, 50_000, 50_000] }),
    entrada({ requisitos: [requisito('cumple'), requisito('desconocido')], importe: 25_000, organo_nif: 'Q1' }),
  );
  const conPocas = encajeDesierta(ctx({ nuestras: nuestras.slice(0, 4), resueltas: 4 }), entrada());

  assert.equal(criterio(e, 'solvencia').valor, 75);
  assert.equal(criterio(e, 'economia').valor, 50);
  assert.equal(criterio(e, 'historial').valor, 60);
  assert.equal(criterio(conPocas, 'historial').valor, null, 'hacen falta 5 resueltas');
});

test('should_add_up_the_criteria_by_weight', () => {
  // 35 × 0,6 + 20 × 1 + 15 × 0,8 = 53 de 70
  const e = encajeDesierta(
    ctx(),
    entrada({
      afinidad: { valor: 60, detalle: 'x' },
      requisitos: [requisito('cumple')],
      ofertas: 0,
      otrasDesiertas: 0,
    }),
  );

  assert.equal(e.valor, 76);
  assert.equal(e.elegible, true);
});

test('should_not_go_over_20_when_we_could_not_bid', () => {
  const semaforo = { color: 'rojo' as const, motivo: 'No cumplimos un requisito excluyente.', bloqueos: ['x'] };

  const e = encajeDesierta(ctx(), entrada({ afinidad: { valor: 90, detalle: 'x' }, semaforo }));

  assert.equal(e.valor, 20);
  assert.equal(e.tope, 20);
  assert.equal(e.etiqueta, 'no elegible');
});

test('should_not_give_a_fit_when_nothing_says_if_the_subject_is_ours', () => {
  // Arrange: sin perfil ni nada presentado, el hueco y los requisitos por confirmar hablan del contrato y no de nosotros
  const sinTema = entrada({
    afinidad: { valor: null, detalle: 'Sin datos' },
    requisitos: [requisito('desconocido')],
    ofertas: 0,
    otrasDesiertas: 2,
  });

  // Act
  const e = encajeDesierta(ctx(), sinTema);

  // Assert
  assert.equal(e.valor, null);
  assert.equal(criterio(e, 'hueco').valor, 100, 'los criterios se siguen viendo');
});

// ─── En la lista ─────────────────────────────────────────────────────────────

function base() {
  const dir = path.join(tmp, String(abiertas.length));
  const nucleo = abrirNucleo(dir);
  const db = abrirLicitaciones(dir);
  abiertas.push(db, nucleo);
  return { db, nucleo };
}
const ORGANO = { nombre: 'Cabildo de Isla Ejemplo', nif: 'P0000002F', dir3: null, ciudad: null };
/** Un contrato desierto; `lotes`: los que quedaron desiertos. */
function desierta(db: Db, id: string, dia: string, l: Partial<LicitacionData> = {}, ofertas: number | null = 0): void {
  const lotes = l.lotes?.length ? l.lotes.map((x) => x.id) : [null];
  const resultados = lotes.map((lote) =>
    resultadoSintetico({
      codigo: '3',
      fecha: dia,
      ofertas,
      lote,
      adjudicatario_nif: null,
      adjudicatario_nombre: null,
      importe_sin_iva: null,
    }),
  );
  guardarLicitacion(db, licitacionSintetica({ id, organo: ORGANO, resultados, ...l }));
}
const lista = (db: Db, q: Record<string, string> = {}) => listaDesiertas(db, FiltroDesiertas.parse(q), AHORA);
const hueco = (db: Db, id: string) =>
  lista(db)
    .items.find((x) => x.id === id)!
    .encaje!.componentes.find((c) => c.clave === 'hueco')!;

test('should_count_the_other_deserted_contracts_of_the_same_organ', () => {
  // Arrange: tres contratos del mismo órgano; en otro, uno solo con tres lotes desiertos
  const { db } = base();
  for (const n of [1, 2, 3]) desierta(db, `p-${n}`, '2026-09-01');
  const lotes = ['1', '2', '3'].map((id) => ({ id, nombre: `Lote ${id}`, presupuesto_sin_iva: 10_000, cpvs: [] }));
  desierta(db, 'p-9', '2026-09-01', { organo: { ...ORGANO, nif: 'P0000003D' }, lotes });

  // Act y Assert
  assert.equal(hueco(db, 'p-1|').valor, 100);
  assert.match(hueco(db, 'p-1|').detalle, /otros 2 contratos desiertos/);
  assert.equal(hueco(db, 'p-9|1').valor, 80, 'los lotes de un mismo contrato no son otras desiertas');
});

test('should_count_them_even_if_the_filters_leave_them_out', () => {
  const { db } = base();
  desierta(db, 'p-1', '2026-09-01', { titulo: 'Encuestas' });
  for (const n of [2, 3]) desierta(db, `p-${n}`, '2026-09-01', { titulo: 'Poda' });

  const [fila] = lista(db, { palabras: 'encuestas' }).items;

  assert.equal(fila!.id, 'p-1|');
  assert.equal(fila!.encaje!.componentes.find((c) => c.clave === 'hueco')!.valor, 100);
});

test('should_tell_organs_without_nif_apart_by_the_council_they_depend_on', () => {
  // Arrange: tres áreas de cultura de un ayuntamiento, otra de otro y tres «Alcaldía» que no dicen de cuál son
  const { db } = base();
  const sinNif = (nombre: string, superior?: string) => ({ nombre, nif: null, dir3: null, ciudad: null, superior });
  const area = (pueblo: string) => sinNif('Área de Cultura', `Ayuntamiento de ${pueblo}`);
  for (const n of [1, 2, 3]) desierta(db, `p-${n}`, '2026-09-01', { organo: area('Villaverde') });
  desierta(db, 'p-4', '2026-09-01', { organo: area('Villanorte') });
  for (const n of [5, 6, 7]) desierta(db, `p-${n}`, '2026-09-01', { organo: sinNif('Alcaldía') });

  // Act y Assert
  assert.equal(hueco(db, 'p-1|').valor, 100);
  assert.equal(hueco(db, 'p-4|').valor, 80);
  assert.equal(hueco(db, 'p-5|').valor, 80);
});

test('should_measure_the_published_requirements_of_the_deserted_lot', () => {
  // Arrange: el lote 2 exige un volumen de negocio que no tenemos; al lote 1 no le afecta
  const { db, nucleo } = base();
  guardarPerfilEmpresa(nucleo, EMPRESA_EJEMPLO);
  const lote = (id: string) => ({ id, nombre: `Lote ${id}`, presupuesto_sin_iva: 10_000, cpvs: [] });
  desierta(db, 'p-1', '2026-09-01', {
    lotes: [lote('1'), lote('2')],
    requisitos: [{ clase: 'financiera', codigo: '5', descripcion: 'Volumen anual', umbral: 900_000, lote: '2' }],
  });

  // Act
  const [uno, dos] = ['p-1|1', 'p-1|2'].map((id) => lista(db).items.find((x) => x.id === id)!.encaje!);

  // Assert
  const solvencia = (e: typeof uno) => e!.componentes.find((c) => c.clave === 'solvencia')!.valor;
  assert.deepEqual([solvencia(uno), uno!.elegible, uno!.tope], [null, true, null]);
  assert.deepEqual([solvencia(dos), dos!.elegible, dos!.tope], [0, false, 20]);
});

test('should_not_ask_what_other_lots_require_when_the_deserted_one_is_not_among_them', () => {
  // Arrange: el resultado nombra un lote que la licitación no trae, y los que trae exigen lo que no tenemos
  const { db, nucleo } = base();
  guardarPerfilEmpresa(nucleo, EMPRESA_EJEMPLO);
  const volumen = (lote: string) => ({
    clase: 'financiera' as const,
    codigo: '5',
    descripcion: 'Volumen anual',
    umbral: 9e8,
    lote,
  });
  const lote = (id: string) => ({ id, nombre: `Lote ${id}`, presupuesto_sin_iva: 10_000, cpvs: [] });
  desierta(db, 'p-1', '2026-09-01', {
    lotes: [lote('01'), lote('02')],
    resultados: [
      resultadoSintetico({ codigo: '3', fecha: '2026-09-01', ofertas: 0, lote: '3', adjudicatario_nif: null }),
    ],
    requisitos: [volumen('01'), volumen('02')],
  });

  // Act
  const encaje = lista(db).items.find((x) => x.id === 'p-1|3')!.encaje!;

  // Assert
  assert.equal(encaje.elegible, true);
  assert.equal(encaje.componentes.find((c) => c.clave === 'solvencia')!.valor, null);
});

test('should_not_take_as_one_the_organs_the_source_leaves_without_a_name', () => {
  const { db } = base();
  const sinNombre = { nombre: 'Órgano sin nombre', nif: null, dir3: null, ciudad: null };
  for (const n of [1, 2, 3]) desierta(db, `p-${n}`, '2026-09-01', { organo: sinNombre });

  assert.equal(hueco(db, 'p-1|').valor, 80);
});

test('should_not_log_the_stored_data_it_could_not_read', (t) => {
  // Arrange: el error de JSON.parse cita el principio de lo que leía, y ahí puede haber un correo
  const { db } = base();
  desierta(db, 'p-1', '2026-09-01');
  db.prepare("UPDATE licitaciones SET datos = 'alguien@example.com' WHERE id = 'p-1'").run();
  const salida: string[] = [];
  const anotar = (trozo: unknown) => (salida.push(String(trozo)), true);
  t.mock.method(process.stdout, 'write', anotar);
  t.mock.method(process.stderr, 'write', anotar);

  // Act: con los tests en marcha el log no escribe
  process.env.NODE_ENV = 'production';
  lista(db);
  process.env.NODE_ENV = 'test';
  t.mock.restoreAll();

  // Assert
  const log = salida.join('');
  assert.match(log, /encaje de una desierta sin calcular/);
  assert.doesNotMatch(log, /alguien/);
});

test('should_send_to_the_specifications_when_no_requirement_was_published', () => {
  // Arrange: de un contrato ya resuelto no se genera una ficha
  const { db, nucleo } = base();
  guardarPerfilEmpresa(nucleo, EMPRESA_EJEMPLO);
  desierta(db, 'p-1', '2026-09-01', { requisitos: [] });

  // Act
  const { semaforo, componentes } = lista(db).items[0]!.encaje!;

  // Assert
  assert.equal(semaforo!.color, 'ambar');
  assert.equal(semaforo!.motivo, 'No constan los requisitos en lo publicado: habría que mirarlos en el pliego.');
  assert.equal(componentes.find((c) => c.clave === 'solvencia')!.detalle, 'No constan requisitos en lo publicado.');
});

test('should_leave_a_row_without_fit_when_its_stored_data_cannot_be_read', () => {
  const { db } = base();
  desierta(db, 'p-1', '2026-09-01');
  desierta(db, 'p-2', '2026-08-01');
  db.prepare("UPDATE licitaciones SET datos = 'no es json' WHERE id = 'p-1'").run();

  const { items } = lista(db);

  assert.deepEqual(
    items.map((x) => [x.id, x.encaje === null]),
    [
      ['p-1|', true],
      ['p-2|', false],
    ],
  );
});

test('should_not_order_by_fit', () => {
  assert.equal(FiltroDesiertas.safeParse({ orden: 'encaje.desc' }).success, false);
});
