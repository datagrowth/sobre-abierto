// Encaje 0-100: cada componente con un caso pequeño calculado a mano, el cierre de
// la elegibilidad, los componentes sin datos que no cuentan y el contexto que sale de la base.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setImmediate as ceder } from 'node:timers/promises';
import { contarConsultas } from '../helpers/consultas.js';
import { licitacion } from '../helpers/sinteticas.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'encaje-'));
process.env.PLATAFORMA_DATA_DIR = tmp;
process.env.LICITACIONES_ACTIVO = '0';
process.env.NODE_ENV = 'test';

const { iniciarNucleo, cerrarNucleo } = await import('../../src/nucleo/contexto.js');
const { dbLicitaciones, cerrarDbLicitaciones } = await import('../../src/dominios/licitaciones/db.js');
const { guardarLicitacion } = await import('../../src/dominios/licitaciones/store.js');
const enc = await import('../../src/dominios/licitaciones/encaje.js');
type Ctx = import('../../src/dominios/licitaciones/encaje.js').ContextoEncaje;
type Entrada = import('../../src/dominios/licitaciones/encaje.js').EntradaEncaje;
type Evaluacion = import('../../src/dominios/licitaciones/evaluador.js').Evaluacion;

iniciarNucleo();
const db = dbLicitaciones();
after(() => {
  cerrarDbLicitaciones();
  cerrarNucleo();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const AHORA = Date.parse('2026-10-23T10:00:00Z');
const req = (resultado: Evaluacion['resultado']): Evaluacion => ({
  origen: 'ficha',
  clase: 'experiencia',
  etiqueta: 'Experiencia',
  descripcion: 'x',
  lote: null,
  exigido: null,
  resultado,
  excluyente: false,
  motivo: '',
});
const ctx = (x: Partial<Ctx> = {}): Ctx => ({
  perfilCpvs: ['80500000'],
  nuestras: [],
  resueltas: 0,
  ganadas: [],
  enPreparacion: [],
  nifPropio: 'B00000000',
  ofertasEsperadas: () => null,
  concentracion: () => null,
  ahoraMs: AHORA,
  ...x,
});
const entrada = (x: Partial<Entrada> = {}): Entrada => ({
  id: 'p-1',
  cpvs: ['80500000'],
  organo_nif: 'S0000000A',
  importe: 50_000,
  plazo: '2026-11-10T14:00:00',
  opinion: 'interesa',
  semaforo: { color: 'verde', motivo: '', bloqueos: [] },
  requisitos: [],
  ...x,
});
const valorDe = (e: ReturnType<typeof enc.encajeDe>, clave: string) =>
  e.componentes.find((c) => c.clave === clave)!.valor;

test('should_match_cpvs_by_8_4_and_2_digits_and_short_profile_prefixes_up_to_their_digits', () => {
  assert.equal(enc.coincidenciaCpv(['72267000'], ['72267000']), 1);
  assert.equal(enc.coincidenciaCpv(['72267000'], ['72268000']), 0.6);
  assert.equal(enc.coincidenciaCpv(['72267000'], ['72400000']), 0.2);
  assert.equal(
    enc.coincidenciaCpv(['72267000'], ['72']),
    0.2,
    'un prefijo de 2 cifras del perfil solo dice la división',
  );
  assert.equal(enc.coincidenciaCpv(['72267000'], ['79311']), 0);
});

test('should_mix_hermes_opinion_and_cpv_in_the_topic_and_mark_it_as_hermes', () => {
  // 0,6 × 1 (interesa) + 0,4 × 1 (mismo CPV) = 100; revisar: 0,6 × 0,5 + 0,4 × 0,2 = 38.
  const e = enc.encajeDe(ctx(), entrada());
  assert.equal(valorDe(e, 'tematica'), 100);
  const tema = e.componentes.find((c) => c.clave === 'tematica')!;
  assert.equal(tema.de_hermes, true);
  assert.equal(tema.etiqueta, 'Tema y opinión de Hermes', 'la columna «Temática» es otra medida, sin la opinión');
  assert.equal(valorDe(enc.encajeDe(ctx(), entrada({ opinion: 'revisar', cpvs: ['80100000'] })), 'tematica'), 38);
  assert.equal(enc.encajeDe(ctx(), entrada({ opinion: null })).componentes[0]!.de_hermes, false);
});

test('should_average_requirements_green_1_amber_half_red_0', () => {
  const e = enc.encajeDe(
    ctx(),
    entrada({ requisitos: [req('cumple'), req('desconocido'), req('no_cumple'), req('no_aplica')] }),
  );
  assert.equal(valorDe(e, 'solvencia'), 50, '(1 + 0,5 + 0) / 3; lo que no aplica no cuenta');
});

test('should_score_competition_by_expected_offers_minus_a_concentrated_organ', () => {
  const tres = ctx({ ofertasEsperadas: () => ({ mediana: 3, n: 41, nivel: 4 }) });
  assert.equal(valorDe(enc.encajeDe(tres, entrada()), 'competencia'), 70);
  const concentrado = ctx({
    ofertasEsperadas: () => ({ mediana: 3, n: 41, nivel: 4 }),
    concentracion: () => ({ cuota: 0.8, nombre: 'Otra SL', nif: 'B11111111', n: 6 }),
  });
  assert.equal(valorDe(enc.encajeDe(concentrado, entrada()), 'competencia'), 40);
  const nosotros = ctx({
    ofertasEsperadas: () => ({ mediana: 3, n: 41, nivel: 4 }),
    concentracion: () => ({ cuota: 0.8, nombre: 'Nosotros', nif: 'B00000000', n: 6 }),
  });
  assert.equal(
    valorDe(enc.encajeDe(nosotros, entrada()), 'competencia'),
    70,
    'si el que gana somos nosotros no castiga',
  );
});

test('should_score_the_amount_against_what_we_won', () => {
  const c = ctx({ ganadas: [20_000, 40_000, 60_000, 80_000, 100_000] });
  assert.equal(
    valorDe(enc.encajeDe(c, entrada({ importe: 50_000 })), 'economia'),
    100,
    'dentro de P25-P75 (40.000-80.000)',
  );
  assert.equal(valorDe(enc.encajeDe(c, entrada({ importe: 20_000 })), 'economia'), 50, '20.000 / 40.000');
  assert.equal(valorDe(enc.encajeDe(c, entrada({ importe: 160_000 })), 'economia'), 50, '80.000 / 160.000');
  assert.equal(
    valorDe(enc.encajeDe(ctx({ ganadas: [1, 2] }), entrada()), 'economia'),
    null,
    'con menos de 3 ganadas no se compara',
  );
});

test('should_lower_capacity_with_offers_in_preparation_closing_the_same_week', () => {
  const plazo = Date.parse('2026-11-10T13:00:00Z');
  const c = ctx({
    enPreparacion: [
      { id: 'p-2', plazoMs: plazo - 3 * 86_400_000 },
      { id: 'p-3', plazoMs: plazo + 20 * 86_400_000 },
      { id: 'p-1', plazoMs: plazo },
    ],
  });
  assert.equal(
    valorDe(enc.encajeDe(c, entrada()), 'capacidad'),
    67,
    '1 − 1/3: la de dentro de 20 días y ella misma no cuentan',
  );
});

test('should_shrink_the_win_rate_with_an_organ_towards_the_global_one', () => {
  // Global 2 de 5 = 0,4; con el órgano 1 de 1: (1 + 3 × 0,4) / (1 + 3) = 0,55.
  const nuestras = [
    { licitacion_id: 'a', resultado: 'ganada', organo_nif: 'S0000000A', cpvs: '', presupuesto: 1 },
    { licitacion_id: 'b', resultado: 'ganada', organo_nif: 'X', cpvs: '', presupuesto: 1 },
    { licitacion_id: 'c', resultado: 'perdida', organo_nif: 'X', cpvs: '', presupuesto: 1 },
    { licitacion_id: 'd', resultado: 'excluida', organo_nif: 'Y', cpvs: '', presupuesto: 1 },
    { licitacion_id: 'e', resultado: 'perdida', organo_nif: 'Y', cpvs: '', presupuesto: 1 },
    { licitacion_id: 'f', resultado: 'pendiente', organo_nif: 'S0000000A', cpvs: '', presupuesto: 1 },
  ];
  assert.equal(valorDe(enc.encajeDe(ctx({ nuestras, resueltas: 5 }), entrada()), 'historial'), 55);
});

/** Un contexto con estas ofertas resueltas, todas a otro órgano. */
const conResueltas = (...resultados: string[]): Ctx =>
  ctx({
    nuestras: resultados.map((resultado, i) => ({
      licitacion_id: `r-${i}`,
      resultado,
      organo_nif: 'X',
      cpvs: '',
      presupuesto: 1,
    })),
    resueltas: resultados.length,
  });

test('should_leave_the_history_without_data_until_there_are_five_decided_offers', () => {
  const historialCon = (...resultados: string[]) => {
    const { valor, detalle } = enc
      .encajeDe(conResueltas(...resultados), entrada())
      .componentes.find((c) => c.clave === 'historial')!;
    return { valor, detalle };
  };
  assert.deepEqual(historialCon(), { valor: null, detalle: 'Aún no hay ofertas resueltas.' });
  assert.deepEqual(historialCon('ganada', 'perdida', 'excluida', 'perdida'), {
    valor: null,
    detalle: 'Pocas ofertas resueltas: 4 de 5.',
  });
  assert.deepEqual(historialCon('ganada', 'perdida', 'excluida', 'perdida', 'perdida'), {
    valor: 20,
    detalle: 'Sin ofertas a este órgano; tasa global 20 %',
  });
});

test('should_share_out_the_weight_of_the_history_while_it_has_too_few_offers', () => {
  // Solo quedan temática (100, peso 0,30) e historial (0, peso 0,10).
  const sinPlazo = entrada({ plazo: null });
  const cuatro = enc.encajeDe(conResueltas('perdida', 'perdida', 'excluida', 'perdida'), sinPlazo);
  const cinco = enc.encajeDe(conResueltas('perdida', 'perdida', 'excluida', 'perdida', 'perdida'), sinPlazo);
  assert.deepEqual([valorDe(cuatro, 'historial'), cuatro.valor], [null, 100], 'cuatro perdidas no restan');
  assert.deepEqual([valorDe(cinco, 'historial'), cinco.valor], [0, 75], 'con cinco sí: 30 / 0,40');
});

test('should_say_what_the_semaphore_says_about_eligibility', () => {
  const semaforo = { color: 'ambar' as const, motivo: '2 por confirmar.', bloqueos: [] };
  const dudosa = enc.encajeDe(ctx(), entrada({ semaforo }));
  assert.deepEqual([dudosa.elegible, dudosa.semaforo], [true, { color: 'ambar', motivo: '2 por confirmar.' }]);
  assert.equal(enc.encajeDe(ctx(), entrada({ semaforo: null })).semaforo, null);
});

test('should_weigh_only_the_components_with_data_and_cap_at_20_when_not_eligible', () => {
  // Sin plazo (capacidad sin datos), temática 100 y solvencia 50 con pesos 0,30 y 0,20: (30 + 10) / 0,5 = 80.
  const e = enc.encajeDe(ctx(), entrada({ plazo: null, requisitos: [req('cumple'), req('no_cumple')] }));
  assert.deepEqual([e.valor, e.elegible, e.etiqueta], [80, true, null]);
  const rojo = enc.encajeDe(
    ctx(),
    entrada({
      plazo: null,
      requisitos: [req('cumple'), req('no_cumple')],
      semaforo: { color: 'rojo', motivo: 'ENS', bloqueos: ['ENS'] },
    }),
  );
  assert.deepEqual([rojo.valor, rojo.elegible, rojo.etiqueta], [20, false, 'no elegible']);
  assert.deepEqual([rojo.tope, e.tope], [20, null], 'el tope que se ha puesto');
  assert.equal(
    enc.encajeDe(ctx({ perfilCpvs: [] }), entrada({ opinion: null, plazo: null, importe: null })).valor,
    null,
    'sin ningún dato, sin número',
  );
});

test('should_take_the_opinion_that_rules_like_the_list', () => {
  assert.equal(enc.opinionQueManda({ de_hermes: true, decision_ficha: 'go', veredicto_ia: 'interesa' }), 'descartar');
  assert.equal(enc.opinionQueManda({ de_hermes: false, decision_ficha: 'go', veredicto_ia: 'descartar' }), 'interesa');
  assert.equal(enc.opinionQueManda({ de_hermes: false, decision_ficha: null, veredicto_ia: 'interesa' }), 'interesa');
  assert.equal(enc.opinionQueManda({ de_hermes: false, decision_ficha: null, veredicto_ia: null }), 'revisar');
});

test('should_build_the_context_from_the_base_with_expected_offers_and_organ_concentration', () => {
  // Arrange: 12 adjudicaciones de CPV 8050 del mismo órgano, 10 de ellas a la misma empresa.
  for (let i = 0; i < 12; i++) {
    const l = licitacion({
      titulo: `Formación ${i}`,
      publicada: '2025-03-01',
      cpv: '80500000',
      ganadores: [
        {
          nif: i < 10 ? 'B22222222' : `B3333333${i}`,
          nombre: i < 10 ? 'Formadora SL' : 'Otra',
          importe: 10_000,
          ofertas: (i % 3) + 1,
        },
      ],
    });
    guardarLicitacion(db, { ...l, id: `p-7000${i}`, atom_id: `atom-encaje-${i}` });
  }
  // Act
  const c = enc.contextoEncaje(db, { cpv_experiencia: ['80'], nif: 'B00000000' }, AHORA);
  // Assert: ofertas 1, 2, 3 repetidas: mediana 2.
  assert.deepEqual(c.ofertasEsperadas('80500000'), { mediana: 2, n: 12, nivel: 4 });
  assert.equal(c.ofertasEsperadas('45000000'), null, 'sin comparables, nada');
  const org = c.concentracion('P0000004B');
  assert.equal(org?.nif, 'B22222222');
  assert.ok(Math.abs((org?.cuota ?? 0) - 10 / 12) < 1e-9);
});

test('should_give_the_encaje_to_the_opportunities_list_and_the_detail_but_not_to_hermes', async () => {
  // Arrange
  const { FiltroRevision, listaRevision } = await import('../../src/dominios/licitaciones/revision.js');
  const { detalle, detalleParaAgente } = await import('../../src/dominios/licitaciones/oportunidades.js');
  const l = licitacion({
    titulo: 'Formación en IA',
    publicada: '2026-10-01',
    cpv: '80500000',
    limite: '2026-11-20T14:00:00',
    presupuesto: 40_000,
  });
  guardarLicitacion(db, { ...l, id: 'p-71000', atom_id: 'atom-encaje-lista' });
  const ts = new Date(AHORA).toISOString();
  db.prepare(
    "INSERT INTO oportunidades (licitacion_id, estado, veredicto_ia, creada_en, actualizada_en) VALUES ('p-71000', 'nueva', 'interesa', ?, ?)",
  ).run(ts, ts);
  // Act
  const fila = listaRevision(db, FiltroRevision.parse({ pestana: 'por_revisar' }), AHORA).items.find(
    (x) => x.id === 'p-71000',
  );
  const d = detalle(db, 'p-71000', new Date(AHORA), null);
  // Assert
  assert.ok(fila?.encaje && fila.encaje.valor !== null, 'la fila trae su encaje');
  assert.equal(fila.encaje.componentes.find((c) => c.clave === 'tematica')?.de_hermes, true);
  assert.deepEqual(
    d.data!.encaje.componentes.map((c) => c.clave),
    ['tematica', 'solvencia', 'competencia', 'economia', 'capacidad', 'historial'],
  );
  assert.equal(d.data!.encaje.valor, fila.encaje.valor, 'la ficha y la lista dicen lo mismo');
  assert.equal('encaje' in detalleParaAgente(d.data!, null, 'Europe/Madrid'), false);
});

test('should_order_the_list_by_closing_date_unless_the_calibration_opens_the_gate', async () => {
  // Arrange: una «revisar» que cierra antes y la «interesa» de la lista, que encaja más.
  const { FiltroRevision, listaRevision } = await import('../../src/dominios/licitaciones/revision.js');
  const { encajeOrdena } = await import('../../src/dominios/licitaciones/encajeCalibracion.js');
  const l = licitacion({
    titulo: 'Formación en ofimática',
    publicada: '2026-10-01',
    cpv: '80500000',
    limite: '2026-11-05T14:00:00',
    presupuesto: 40_000,
  });
  guardarLicitacion(db, { ...l, id: 'p-71002', atom_id: 'atom-encaje-orden' });
  const ts = new Date(AHORA).toISOString();
  db.prepare(
    "INSERT INTO oportunidades (licitacion_id, estado, veredicto_ia, creada_en, actualizada_en) VALUES ('p-71002', 'nueva', 'revisar', ?, ?)",
  ).run(ts, ts);
  const filtro = FiltroRevision.parse({ pestana: 'por_revisar' });
  // Act
  const porDefecto = listaRevision(db, filtro, AHORA);
  const abierta = listaRevision(db, filtro, AHORA, null, true);
  // Assert
  assert.equal(encajeOrdena(db, AHORA), false, 'sin muestra, la puerta está cerrada');
  assert.equal(porDefecto.orden, 'plazo');
  assert.deepEqual(
    porDefecto.items.map((x) => x.id).filter((id) => ['p-71000', 'p-71002'].includes(id)),
    ['p-71002', 'p-71000'],
  );
  assert.equal(abierta.orden, 'encaje');
  assert.deepEqual(
    abierta.items.map((x) => x.id).filter((id) => ['p-71000', 'p-71002'].includes(id)),
    ['p-71000', 'p-71002'],
  );
  db.prepare("DELETE FROM oportunidades WHERE licitacion_id = 'p-71002'").run();
});

test('should_compute_the_auc_as_the_share_of_pairs_where_the_positive_wins', async () => {
  const { auc } = await import('../../src/dominios/licitaciones/encajeCalibracion.js');
  assert.equal(auc([80, 90], [10, 20]), 1);
  assert.equal(auc([50], [50]), 0.5, 'un empate vale medio');
  assert.equal(auc([30, 90], [60]), 0.5);
  assert.equal(auc([], [1]), null);
});

test('should_give_no_auc_and_not_order_with_too_few_decisions', async () => {
  // Una preparada (la de la lista, «interesa») frente a una descartada a mano: no es muestra.
  const { calibrarEncaje, MIN_POR_CLASE } = await import('../../src/dominios/licitaciones/encajeCalibracion.js');
  const l = licitacion({
    titulo: 'Suministro de mobiliario',
    publicada: '2026-10-01',
    cpv: '39100000',
    limite: '2026-11-20T14:00:00',
  });
  guardarLicitacion(db, { ...l, id: 'p-72000', atom_id: 'atom-encaje-desc' });
  const ts = new Date(AHORA).toISOString();
  db.prepare("UPDATE oportunidades SET estado = 'en_preparacion' WHERE licitacion_id = 'p-71000'").run();
  db.prepare(
    "INSERT INTO oportunidades (licitacion_id, estado, veredicto_ia, cambiada_a_mano, creada_en, actualizada_en) VALUES ('p-72000', 'descartada', 'revisar', 1, ?, ?)",
  ).run(ts, ts);
  db.prepare(
    "INSERT INTO descartes_historial (licitacion_id, accion, categoria, motivo, automatico, quien, en) VALUES ('p-72000', 'descartada', 'sector', 'No es lo nuestro', 0, 'Elisa', ?)",
  ).run(ts);
  const c = calibrarEncaje(db, AHORA);
  assert.deepEqual(
    [c.positivas, c.negativas, c.suficiente, c.auc, c.ordena, c.minimo],
    [1, 1, false, null, false, MIN_POR_CLASE],
  );
  assert.ok(c.componentes.every((x) => x.auc === null));
});

/**
 * 20 presentadas y 20 descartadas a mano, la misma opinión de Hermes, cada una con su órgano y un CPV que no se parece
 * a ningún otro: sin señal de verdad, el AUC tiene que salir 0,5.
 */
function sembrarSinSenal(resultadoDe: (i: number) => string) {
  db.exec('DELETE FROM descartes_historial; DELETE FROM propuestas; DELETE FROM oportunidades;');
  const ts = new Date(AHORA).toISOString();
  for (let i = 0; i < 40; i++) {
    const cpv = `${10 + i}000000`;
    const l = licitacion({
      titulo: `Servicio ${i}`,
      publicada: '2025-06-01',
      cpv,
      organo: { nombre: `Órgano ${i}`, nif: `S${String(1000000 + i)}A` },
    });
    const id = `p-73${String(i).padStart(3, '0')}`;
    guardarLicitacion(db, { ...l, id, atom_id: `atom-${id}`, fecha_limite: null });
    const positiva = i < 20;
    db.prepare(
      "INSERT INTO oportunidades (licitacion_id, estado, veredicto_ia, cambiada_a_mano, creada_en, actualizada_en) VALUES (?, ?, 'revisar', 1, ?, ?)",
    ).run(id, positiva ? 'presentada' : 'descartada', ts, ts);
    if (positiva)
      db.prepare(
        "INSERT INTO propuestas (licitacion_id, lote, presentada_en, importe_ofertado, resultado, creada_en, actualizada_en) VALUES (?, '', '2025-07-01', 1000, ?, ?, ?)",
      ).run(id, resultadoDe(i), ts, ts);
    else
      db.prepare(
        "INSERT INTO descartes_historial (licitacion_id, accion, categoria, motivo, automatico, quien, en) VALUES (?, 'descartada', 'sector', 'No', 0, 'Elisa', ?)",
      ).run(id, ts);
  }
}

test('should_score_each_decision_without_its_own_proposal_so_no_signal_gives_half', async () => {
  // Arrange: si cada presentada se comparase con su propia propuesta (su CPV, su órgano), saldría AUC 1.
  const { calibrarEncaje } = await import('../../src/dominios/licitaciones/encajeCalibracion.js');
  sembrarSinSenal(() => 'ganada');
  // Act
  const c = calibrarEncaje(db, AHORA);
  // Assert
  assert.deepEqual([c.positivas, c.negativas, c.suficiente], [20, 20, true]);
  assert.equal(c.auc, 0.5);
  assert.equal(c.ordena, false);
  assert.equal(
    c.componentes.find((x) => x.clave === 'tematica')?.auc,
    0.5,
    'la temática no se compara con su propio CPV',
  );
});

test('should_count_the_lots_of_one_licitacion_as_a_single_decided_offer', () => {
  // Arrange: cinco lotes perdidos, todos de la misma licitación.
  sembrarSinSenal(() => 'pendiente');
  const lote = db.prepare(
    "INSERT INTO propuestas (licitacion_id, lote, presentada_en, resultado, creada_en, actualizada_en) VALUES ('p-73000', ?, '2025-07-01', 'perdida', 'x', 'x')",
  );
  for (const n of ['1', '2', '3', '4', '5']) lote.run(n);
  // Act
  const e = enc.encajeDe(enc.contextoEncaje(db, null, AHORA), entrada());
  // Assert
  assert.equal(e.componentes.find((c) => c.clave === 'historial')!.detalle, 'Pocas ofertas resueltas: 1 de 5.');
});

test('should_count_the_history_in_every_decision_or_in_none_when_the_offers_are_just_enough', async () => {
  // Arrange: cinco perdidas justas. Sin contarse a sí misma, a cada una le quedan cuatro: si ahí Historial dejara de
  // contar, las perdidas saldrían por encima de las descartadas, que sí lo llevan, y el AUC subiría sin señal.
  const { calibrarEncaje } = await import('../../src/dominios/licitaciones/encajeCalibracion.js');
  const conDatos = (c: ReturnType<typeof calibrarEncaje>) =>
    c.componentes.find((x) => x.clave === 'historial')?.con_datos;
  // Act
  sembrarSinSenal((i) => (i < 5 ? 'perdida' : 'pendiente'));
  const cinco = calibrarEncaje(db, AHORA);
  sembrarSinSenal((i) => (i < 4 ? 'perdida' : 'pendiente'));
  const cuatro = calibrarEncaje(db, AHORA);
  // Assert
  assert.deepEqual([conDatos(cinco), cinco.auc], [40, 0.5]);
  assert.deepEqual([conDatos(cuatro), cuatro.auc], [0, 0.5]);
});

test('should_serve_the_previous_calibration_while_the_new_one_is_prepared_without_blocking', async (t) => {
  // Arrange: la calibración vigente es de antes de las 40 decisiones del test anterior.
  const { calibracionVigente, calibrarEncaje } = await import('../../src/dominios/licitaciones/encajeCalibracion.js');
  const anterior = calibracionVigente(db, AHORA);
  const caducada = AHORA + 7 * 3_600_000;
  const leidas = contarConsultas(t, db, /AS clase\s+FROM oportunidades/);
  // Act
  const servida = calibracionVigente(db, caducada);
  const alServirla = leidas();
  let turnos = 0;
  while (calibracionVigente(db, caducada) === anterior && turnos < 10_000) {
    turnos += 1;
    await ceder();
  }
  // Assert
  assert.equal(servida, anterior);
  assert.equal(alServirla, 0, 'quien la pide no espera a la nueva');
  assert.deepEqual(calibracionVigente(db, caducada), calibrarEncaje(db, caducada));
  assert.notDeepEqual(calibracionVigente(db, caducada), anterior);
});
