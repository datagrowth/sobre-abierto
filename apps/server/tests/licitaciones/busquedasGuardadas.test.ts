// Búsquedas guardadas: se guardan con la forma de la lista de Oportunidades,
// son de cada persona y sus «nuevas» son las que entraron en Por revisar desde entonces y la cumplen.
import { test, after, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { licitacion } from '../helpers/sinteticas.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'busquedas-'));
process.env.PLATAFORMA_DATA_DIR = tmp;
process.env.LICITACIONES_ACTIVO = '0';
process.env.NODE_ENV = 'test';

const { iniciarNucleo, cerrarNucleo } = await import('../../src/nucleo/contexto.js');
const { dbLicitaciones, cerrarDbLicitaciones } = await import('../../src/dominios/licitaciones/db.js');
const { guardarLicitacion } = await import('../../src/dominios/licitaciones/store.js');
const { elegirLotesInteres } = await import('../../src/dominios/licitaciones/oportunidades.js');
const { FiltroRevision, listaRevision } = await import('../../src/dominios/licitaciones/revision.js');
const b = await import('../../src/dominios/licitaciones/busquedasGuardadas.js');

iniciarNucleo();
const db = dbLicitaciones();
after(() => {
  cerrarDbLicitaciones();
  cerrarNucleo();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const AHORA = Date.parse('2026-10-23T10:00:00Z');
function llega(id: string, titulo: string, cuando: string, nuts = 'ES705') {
  const l = licitacion({ titulo, publicada: '2026-10-01', limite: '2026-12-01T14:00:00', nuts, presupuesto: 50_000 });
  guardarLicitacion(db, { ...l, id, atom_id: `atom-${id}` });
  db.prepare(
    "INSERT INTO oportunidades (licitacion_id, estado, veredicto_ia, creada_en, actualizada_en) VALUES (?, 'nueva', 'interesa', ?, ?)",
  ).run(id, cuando, cuando);
}
llega('p-80001', 'Formación en inteligencia artificial', '2026-10-10T08:00:00.000Z');
llega('p-80002', 'Formación en Power BI', '2026-10-21T08:00:00.000Z');
llega('p-80003', 'Formación en ofimática', '2026-10-22T08:00:00.000Z', 'ES300');
llega('p-80004', 'Mantenimiento de ascensores', '2026-10-22T09:00:00.000Z');

const ELISA = 2,
  PACO = 1;

test('should_save_a_search_with_the_list_filters_and_reject_filters_that_do_not_exist', () => {
  const r = b.guardarBusqueda(db, ELISA, {
    nombre: 'Formación en Canarias',
    consulta: { texto: 'formación', comunidad: 'ES70' },
    frecuencia: 'diaria',
  });
  assert.equal(r.error, null);
  assert.deepEqual(
    [r.data!.frecuencia, r.data!.activa, r.data!.consulta],
    ['diaria', true, { texto: 'formación', comunidad: 'ES70' }],
  );
  assert.equal(
    b.guardarBusqueda(db, ELISA, { nombre: 'Mal', consulta: { comunidad: 'Canarias' } }).error?.code,
    'invalid_input',
  );
  assert.equal(
    b.guardarBusqueda(db, ELISA, { nombre: 'Mal', consulta: { pestana: 'descartadas' } }).error?.code,
    'invalid_input',
    'la pestaña no se guarda',
  );
  assert.equal(
    b.guardarBusqueda(db, ELISA, { nombre: 'Mal', consulta: { orden: 'encaje.desc' } }).error?.code,
    'invalid_input',
    'el orden es de la pantalla, no de la búsqueda',
  );
  assert.equal(
    b.guardarBusqueda(db, ELISA, { nombre: 'x', consulta: {} }).error?.code,
    'invalid_input',
    'nombre de dos letras al menos',
  );
});

test('should_keep_each_persons_searches_to_themselves', () => {
  const r = b.guardarBusqueda(db, ELISA, { nombre: 'Solo mía', consulta: { texto: 'power' } });
  assert.ok(!b.busquedasDe(db, PACO).some((x) => x.id === r.data!.id));
  assert.equal(b.cambiarBusqueda(db, PACO, r.data!.id, { nombre: 'De otro' }).error?.code, 'not_found');
  assert.equal(b.borrarBusqueda(db, PACO, r.data!.id).error?.code, 'not_found');
  assert.equal(b.cambiarBusqueda(db, ELISA, r.data!.id, { frecuencia: 'diaria', activa: false }).data?.activa, false);
  assert.deepEqual(b.borrarBusqueda(db, ELISA, r.data!.id).data, { id: r.data!.id });
});

test('should_bring_only_what_arrived_since_then_and_matches_the_search', () => {
  // Act
  const r = b.nuevasDeBusqueda(
    db,
    { consulta: { texto: 'formación', comunidad: 'ES70' } },
    '2026-10-20T00:00:00.000Z',
    AHORA,
  );
  // Assert: p-80001 llegó antes, p-80003 es de otra comunidad y p-80004 no es formación.
  assert.deepEqual(
    r.items.map((x) => x.id),
    ['p-80002'],
  );
  assert.equal(r.total, 1);
});

test('should_count_the_new_ones_of_each_search_in_the_last_days', () => {
  const r = b.guardarBusqueda(db, PACO, {
    nombre: 'Formación',
    consulta: { texto: 'formación' },
    frecuencia: 'semanal',
  });
  const lista = b.busquedasConNuevas(db, PACO, 7, AHORA);
  assert.equal(lista.find((x) => x.id === r.data!.id)?.nuevas, 2, 'p-80002 y p-80003, de esta semana');
});

test('should_tell_a_marked_one_only_to_the_searches_it_meets', () => {
  // Arrange: dos renovaciones y una desierta que alguien seguía; la tercera, un anuncio previo sin plazo.
  llega('p-80005', 'Suministro de papel', '2026-10-22T10:00:00.000Z');
  llega('p-80006', 'Cartografía de senderos', '2026-10-22T10:00:00.000Z');
  llega('p-80007', 'Cartografía de costas', '2026-10-22T10:00:00.000Z');
  db.prepare("UPDATE oportunidades SET renovacion_de = 'p-1' WHERE licitacion_id IN ('p-80005', 'p-80006')").run();
  db.prepare("UPDATE oportunidades SET desierta_de = 'p-2' WHERE licitacion_id = 'p-80007'").run();
  db.prepare("UPDATE licitaciones SET estado = 'PRE', fecha_limite = NULL WHERE id = 'p-80007'").run();
  const consulta = { palabras: 'cartografía' };
  const ids = (items: { id: string }[]) => items.map((x) => x.id).sort();
  // Act
  const nuevas = b.nuevasDeBusqueda(db, { consulta }, '2026-10-20T00:00:00.000Z', AHORA);
  const lista = listaRevision(db, FiltroRevision.parse(consulta), AHORA);
  // Assert
  assert.deepEqual(ids(nuevas.items), ['p-80006', 'p-80007'], 'la de otro tema no es de esta búsqueda');
  assert.equal(nuevas.total, 2);
  assert.deepEqual(ids(lista.items), ['p-80005', 'p-80006', 'p-80007'], 'Por revisar las enseña todas');
  // Los demás tests no las esperan.
  db.prepare("DELETE FROM oportunidades WHERE licitacion_id IN ('p-80005', 'p-80006', 'p-80007')").run();
});

function ficha(id: string, creada: string, tipo: 'formula' | 'juicio_valor') {
  db.prepare(
    `INSERT INTO fichas (licitacion_id, estado, datos, agente, creada_en, actualizada_en, revisada_en)
     VALUES (?, 'aprobada', ?, 'hermes', ?, ?, ?)`,
  ).run(id, JSON.stringify({ criterios: [{ descripcion: 'Precio', tipo, peso: 100 }] }), creada, creada, creada);
}

test('should_tell_a_saved_search_once_when_the_ficha_gives_the_label', () => {
  llega('p-80010', 'Formación en hojas de cálculo', '2026-10-22T08:00:00.000Z');
  ficha('p-80010', '2026-10-23T06:00:00.000Z', 'juicio_valor');
  ficha('p-80010', '2026-10-23T08:00:00.000Z', 'formula');
  ficha('p-80010', '2026-10-23T09:30:00.000Z', 'formula'); // Hermes la regenera
  const desde = (hora: string) =>
    b
      .nuevasDeBusqueda(db, { consulta: { valoracion: 'solo_precio' } }, `2026-10-23T${hora}:00.000Z`, AHORA)
      .items.map((x) => x.id);
  assert.deepEqual(desde('07:00'), ['p-80010'], 'entró ayer, pero la etiqueta es de las 8:00');
  assert.deepEqual(desde('09:00'), [], 'ya se avisó: regenerar la ficha no la hace nueva');
});

test('should_count_from_the_list_entry_when_the_label_was_already_known', () => {
  const consulta = { valoracion: 'solo_precio' };
  const nuevas = (desde: string) =>
    b
      .nuevasDeBusqueda(db, { consulta }, desde, AHORA)
      .items.map((x) => `${x.id}: ${x.valoracion?.marcas.map((m) => m.texto).join()}`);
  // La PLACSP ya lo decía al entrar: la ficha que llega después no la hace nueva.
  llega('p-80011', 'Formación en bases de datos', '2026-10-20T08:00:00.000Z');
  db.prepare("UPDATE licitaciones SET datos = json_set(datos, '$.criterios', json(?)) WHERE id = 'p-80011'").run(
    JSON.stringify([{ tipo: 'OBJ', subtipo: '1', descripcion: 'Precio', peso: 100 }]),
  );
  ficha('p-80011', '2026-10-23T08:00:00.000Z', 'formula');
  // La ficha es anterior a su entrada en la lista (volvió a Por revisar): cuenta la entrada.
  llega('p-80012', 'Formación en estadística', '2026-10-01T08:00:00.000Z');
  ficha('p-80012', '2026-10-02T08:00:00.000Z', 'formula');
  db.prepare(
    "UPDATE oportunidades SET reaparecida_en = '2026-10-23T08:30:00.000Z' WHERE licitacion_id = 'p-80012'",
  ).run();

  assert.deepEqual(nuevas('2026-10-23T08:15:00.000Z'), ['p-80012: Solo precio']);
  assert.deepEqual(nuevas('2026-10-23T07:30:00.000Z').sort(), ['p-80010: Solo precio', 'p-80012: Solo precio']);
  assert.ok(nuevas('2026-10-20T00:00:00.000Z').includes('p-80011: Solo precio'), 'nueva al entrar, con su etiqueta');
});

test('should_save_a_search_by_what_scores', () => {
  const guardar = (valoracion: string) =>
    b.guardarBusqueda(db, ELISA, { nombre: 'Por lo que puntúa', consulta: { valoracion } });
  assert.deepEqual(guardar('solo_precio,sin_memoria').data?.consulta, { valoracion: 'solo_precio,sin_memoria' });
  assert.equal(guardar('barato').error?.code, 'invalid_input');
});

type Criterio = { tipo: string; subtipo?: string | null; descripcion: string; peso: number; lote?: string };
const PRECIO: Criterio = { tipo: 'OBJ', subtipo: '1', descripcion: 'Precio', peso: 100 };

type Version = { hora: string; criterios: Criterio[]; lotes?: string[]; presentacion?: '2' | '3' | null };
/** Llega una versión de la PLACSP a esa hora del 23 de octubre (el reloj del test se pone ahí). */
function version(t: TestContext, id: string, v: Version): void {
  const cuando = `2026-10-23T${v.hora}:00.000Z`;
  t.mock.timers.setTime(Date.parse(cuando));
  const l = licitacion({
    titulo: 'Formación por versiones',
    publicada: '2026-10-01',
    limite: '2026-12-01T14:00:00',
    ...(v.lotes ? { lotes: v.lotes.map((x) => ({ id: x, nombre: `Lote ${x}`, importe: 10_000 })) } : {}),
  });
  guardarLicitacion(db, {
    ...l,
    id,
    atom_id: `atom-${id}`,
    actualizada_en: cuando,
    criterios: v.criterios.map((c) => ({ nota: null, ...c })),
    presentacion: { ...l.presentacion, codigo: v.presentacion === undefined ? l.presentacion.codigo : v.presentacion },
  });
}
/** Si una búsqueda por lo que puntúa, avisada por última vez a esa hora, trae la licitación. */
const avisa = (id: string, hora: string, valoracion = 'solo_precio') =>
  b
    .nuevasDeBusqueda(db, { consulta: { valoracion } }, `2026-10-23T${hora}:00.000Z`, AHORA)
    .items.some((x) => x.id === id);
const entra = (id: string) =>
  db
    .prepare(
      "INSERT INTO oportunidades (licitacion_id, estado, veredicto_ia, creada_en, actualizada_en) VALUES (?, 'nueva', 'interesa', '2026-10-23T01:00:00.000Z', 'x')",
    )
    .run(id);

test('should_tell_a_saved_search_once_when_the_placsp_publishes_the_criteria_late', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  version(t, 'p-80020', { hora: '00:30', criterios: [] });
  entra('p-80020');
  assert.equal(avisa('p-80020', '00:00'), false, 'sin criterios no hay etiqueta');

  version(t, 'p-80020', { hora: '08:00', criterios: [PRECIO] });
  assert.equal(avisa('p-80020', '07:00'), true, 'entró a la 1:00, pero la etiqueta es de las 8:00');
  assert.equal(avisa('p-80020', '09:00'), false);

  version(t, 'p-80020', { hora: '09:30', criterios: [{ ...PRECIO, descripcion: 'Oferta económica' }] });
  assert.equal(avisa('p-80020', '09:00'), false, 'otros criterios que también cumplen no la hacen nueva');
});

test('should_be_new_only_for_the_type_that_the_next_version_reveals', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  // Guardada antes de leer el subtipo, y el nombre no dice que sea el precio: «Sin memoria técnica».
  const criterio = { tipo: 'OBJ', descripcion: 'Proposición evaluable mediante fórmulas', peso: 100 };
  version(t, 'p-80021', { hora: '00:30', criterios: [criterio] });
  entra('p-80021');
  assert.equal(avisa('p-80021', '00:00', 'sin_memoria'), true);
  assert.equal(avisa('p-80021', '00:00', 'solo_precio'), false);

  version(t, 'p-80021', { hora: '08:00', criterios: [{ ...criterio, subtipo: '1' }] });
  assert.equal(avisa('p-80021', '07:00', 'solo_precio'), true);
  assert.equal(avisa('p-80021', '07:00', 'sin_memoria'), false, 'ya se sabía que no lleva memoria');
  assert.equal(avisa('p-80021', '07:00', 'solo_precio,sin_memoria'), false, 'cuenta el primero que cumplió');
});

test('should_not_tell_again_when_the_placsp_confirms_what_the_ficha_said', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  version(t, 'p-80022', { hora: '00:30', criterios: [] });
  version(t, 'p-80023', { hora: '00:30', criterios: [], lotes: ['1', '2'] });
  for (const id of ['p-80022', 'p-80023']) {
    entra(id);
    ficha(id, '2026-10-23T08:00:00.000Z', 'formula');
    assert.equal(avisa(id, '07:00'), true, 'la da la ficha');
  }

  version(t, 'p-80022', { hora: '09:30', criterios: [PRECIO] });
  // Por lotes manda la PLACSP, pero la ficha ya lo había dicho.
  const porLotes = ['1', '2'].map((lote) => ({ ...PRECIO, lote }));
  version(t, 'p-80023', { hora: '09:30', criterios: porLotes, lotes: ['1', '2'] });
  for (const id of ['p-80022', 'p-80023']) {
    assert.equal(avisa(id, '00:00'), true);
    assert.equal(avisa(id, '09:00'), false);
  }
});

test('should_tell_when_the_placsp_by_lots_corrects_a_ficha_with_memoria', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  version(t, 'p-80024', { hora: '00:30', criterios: [], lotes: ['1', '2'] });
  entra('p-80024');
  ficha('p-80024', '2026-10-23T06:00:00.000Z', 'juicio_valor');
  version(t, 'p-80024', { hora: '08:00', criterios: [{ ...PRECIO, lote: '1' }], lotes: ['1', '2'] });
  assert.equal(avisa('p-80024', '07:00'), true, 'la ficha de las 6:00 no dio la etiqueta');
});

test('should_compare_each_version_with_its_own_rule_and_the_lots_in_play', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  const criterios = [
    { ...PRECIO, lote: '1' },
    { ...PRECIO, tipo: 'SUBJ', lote: '2' },
  ];
  const lotes = ['1', '2'];
  for (const [id, interes] of [
    ['p-80025', '1'],
    ['p-80026', '2'],
  ] as const) {
    version(t, id, { hora: '00:30', criterios, lotes, presentacion: '2' });
    entra(id);
    db.prepare('UPDATE oportunidades SET lotes_interes = ? WHERE licitacion_id = ?').run(
      JSON.stringify([{ id: interes, motivo: 'x' }]),
      id,
    );
    version(t, id, { hora: '08:00', criterios, lotes, presentacion: '3' });
  }
  assert.equal(avisa('p-80025', '07:00'), true, 'ya no hay que ir a todos los lotes, y el 1 es solo precio');
  assert.equal(avisa('p-80026', '00:00'), false, 'el lote en juego lleva memoria');
  const fechas = db.prepare('SELECT solo_precio_en, sin_memoria_en FROM oportunidades WHERE licitacion_id = ?');
  assert.deepEqual({ ...(fechas.get('p-80026') as object) }, { solo_precio_en: null, sin_memoria_en: null });
});

const CON_MEMORIA: Criterio[] = [
  { ...PRECIO, peso: 60 },
  { tipo: 'SUBJ', subtipo: '99', descripcion: 'Memoria técnica', peso: 40 },
];

test('should_count_from_the_ficha_when_an_older_one_still_denied_the_label', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  version(t, 'p-80027', { hora: '00:30', criterios: CON_MEMORIA });
  entra('p-80027');
  ficha('p-80027', '2026-10-23T02:00:00.000Z', 'juicio_valor');
  // La rectificación quita la memoria, pero manda la ficha hasta que Hermes la regenera.
  version(t, 'p-80027', { hora: '05:00', criterios: [PRECIO] });
  assert.equal(avisa('p-80027', '04:00'), false, 'la ficha de las 2:00 aún dice que hay memoria');

  ficha('p-80027', '2026-10-23T08:00:00.000Z', 'formula');
  assert.equal(avisa('p-80027', '06:00'), true, 'la etiqueta es de las 8:00, no de las 5:00');
  assert.equal(avisa('p-80027', '09:00'), false);
});

test('should_not_tell_again_when_the_placsp_takes_the_label_away_and_gives_it_back', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  version(t, 'p-80028', { hora: '00:30', criterios: [PRECIO] });
  entra('p-80028');
  assert.equal(avisa('p-80028', '00:00'), true, 'se sabía al entrar');
  version(t, 'p-80028', { hora: '05:00', criterios: CON_MEMORIA });
  assert.equal(avisa('p-80028', '00:00'), false);

  version(t, 'p-80028', { hora: '08:00', criterios: [PRECIO] });
  assert.equal(avisa('p-80028', '07:00'), false, 'ya se avisó al entrar');
  assert.equal(avisa('p-80028', '00:00'), true);
});

test('should_tell_when_the_label_was_lost_before_entering_the_list', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  version(t, 'p-80029', { hora: '00:30', criterios: [PRECIO] });
  entra('p-80029');
  const pon = (campos: string) =>
    db.prepare(`UPDATE oportunidades SET ${campos} WHERE licitacion_id = 'p-80029'`).run();
  pon("estado = 'candidata'");
  version(t, 'p-80029', { hora: '02:00', criterios: CON_MEMORIA });
  pon("estado = 'nueva', reaparecida_en = '2026-10-23T03:00:00.000Z'"); // la criba

  version(t, 'p-80029', { hora: '08:00', criterios: [PRECIO] });
  assert.equal(avisa('p-80029', '07:00'), true, 'en la lista nunca se había visto con la etiqueta');
});

// El lote 1 es solo precio y el 2 lleva memoria.
const LOTE_2_CON_MEMORIA: Criterio[] = [
  { ...PRECIO, lote: '1' },
  { ...PRECIO, tipo: 'SUBJ', lote: '2' },
];
const SIN_MEMORIA_EN_LOTES = ['1', '2'].map((lote): Criterio => ({ ...PRECIO, lote }));
/** Una persona elige a qué lotes se va, a esa hora del 23 de octubre. */
function elige(t: TestContext, id: string, hora: string, lotes: string[]): void {
  t.mock.timers.setTime(Date.parse(`2026-10-23T${hora}:00.000Z`));
  assert.equal(elegirLotesInteres(db, id, { lotes }).error, null);
}

test('should_tell_when_choosing_other_lots_gives_the_label', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  version(t, 'p-80030', { hora: '00:30', criterios: LOTE_2_CON_MEMORIA, lotes: ['1', '2'] });
  entra('p-80030');
  db.prepare(
    `UPDATE oportunidades SET lotes_interes = '[{"id":"2","motivo":"criba"}]' WHERE licitacion_id = 'p-80030'`,
  ).run();
  assert.equal(avisa('p-80030', '00:00'), false, 'el lote 2 lleva memoria');

  elige(t, 'p-80030', '08:00', ['1']);
  assert.equal(avisa('p-80030', '07:00'), true, 'entró a la 1:00, pero el lote 1 se eligió a las 8:00');
  assert.equal(avisa('p-80030', '09:00'), false);
});

test('should_not_tell_again_when_the_label_comes_back_after_choosing_other_lots', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  version(t, 'p-80031', { hora: '00:30', criterios: LOTE_2_CON_MEMORIA, lotes: ['1', '2'] });
  entra('p-80031');
  db.prepare(
    `UPDATE oportunidades SET lotes_interes = '[{"id":"1","motivo":"criba"}]' WHERE licitacion_id = 'p-80031'`,
  ).run();
  assert.equal(avisa('p-80031', '00:00'), true, 'al entrar ya era solo precio');

  elige(t, 'p-80031', '05:00', ['2']);
  assert.equal(avisa('p-80031', '00:00'), false);
  version(t, 'p-80031', { hora: '08:00', criterios: SIN_MEMORIA_EN_LOTES, lotes: ['1', '2'] });
  assert.equal(avisa('p-80031', '07:00'), false, 'ya se avisó al entrar');
});

test('should_tell_when_a_candidate_won_and_lost_the_label_before_entering_the_list', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  const pon = (campos: string) =>
    db.prepare(`UPDATE oportunidades SET ${campos} WHERE licitacion_id = 'p-80032'`).run();
  version(t, 'p-80032', { hora: '00:30', criterios: CON_MEMORIA });
  entra('p-80032');
  pon("estado = 'candidata'");
  version(t, 'p-80032', { hora: '02:00', criterios: [PRECIO] });
  version(t, 'p-80032', { hora: '03:00', criterios: CON_MEMORIA });
  pon("estado = 'nueva', reaparecida_en = '2026-10-23T04:00:00.000Z'"); // la criba

  version(t, 'p-80032', { hora: '08:00', criterios: [PRECIO] });
  assert.equal(avisa('p-80032', '07:00'), true, 'en la lista nunca se había visto con la etiqueta');
});

test('should_compare_with_the_lots_rule_that_the_ficha_confirmed', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  version(t, 'p-80033', { hora: '00:30', criterios: LOTE_2_CON_MEMORIA, lotes: ['1', '2'], presentacion: null });
  entra('p-80033');
  // La PLACSP no publica la regla; la ficha dice que hay que ir a todos, y los lotes de interés se borran.
  ficha('p-80033', '2026-10-23T02:00:00.000Z', 'juicio_valor');
  db.prepare(
    `UPDATE fichas SET datos = json_set(datos, '$.presentacion_lotes', json('{"regla":"todos_los_lotes"}'))
     WHERE licitacion_id = 'p-80033'`,
  ).run();
  assert.equal(avisa('p-80033', '00:00'), false, 'hay que ir al lote 2, que lleva memoria');

  version(t, 'p-80033', { hora: '08:00', criterios: SIN_MEMORIA_EN_LOTES, lotes: ['1', '2'], presentacion: null });
  assert.equal(avisa('p-80033', '07:00'), true);
  assert.equal(avisa('p-80033', '09:00'), false);
});

test('should_not_tell_again_when_the_memoria_that_hid_the_label_of_the_ficha_goes_away', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  // La etiqueta la da la ficha de las 2:00; en la segunda, la PLACSP también la daba al entrar.
  for (const [id, alEntrar] of [
    ['p-80034', []],
    ['p-80035', [PRECIO]],
  ] as const) {
    version(t, id, { hora: '00:30', criterios: [...alEntrar] });
    entra(id);
    ficha(id, '2026-10-23T02:00:00.000Z', 'formula');
    assert.equal(avisa(id, '00:00'), true);

    version(t, id, { hora: '05:00', criterios: CON_MEMORIA });
    assert.equal(avisa(id, '00:00'), false, 'puntúa una memoria, diga lo que diga la ficha');

    version(t, id, { hora: '08:00', criterios: [PRECIO] });
    assert.equal(avisa(id, '07:00'), false, 'ya se avisó antes de la memoria');
    assert.equal(avisa(id, '00:00'), true);
  }
  assert.equal(avisa('p-80034', '01:30'), true, 'cuenta desde la ficha');
});

test('should_not_tell_again_when_another_ficha_came_while_the_memoria_was_published', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  version(t, 'p-80036', { hora: '00:30', criterios: [] });
  entra('p-80036');
  ficha('p-80036', '2026-10-23T02:00:00.000Z', 'formula');
  version(t, 'p-80036', { hora: '05:00', criterios: CON_MEMORIA });
  ficha('p-80036', '2026-10-23T06:00:00.000Z', 'juicio_valor');
  version(t, 'p-80036', { hora: '08:00', criterios: [PRECIO] });
  ficha('p-80036', '2026-10-23T09:00:00.000Z', 'formula');
  assert.equal(avisa('p-80036', '08:30'), false, 'ya se avisó a las 2:00');
  assert.equal(avisa('p-80036', '01:30'), true);
});

test('should_tell_when_the_memoria_that_hid_the_label_from_the_start_goes_away', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  // Al quitar la memoria, la PLACSP da la etiqueta o deja de publicar los criterios y la da la ficha.
  for (const [id, despues] of [
    ['p-80037', [PRECIO]],
    ['p-80038', []],
  ] as const) {
    version(t, id, { hora: '00:30', criterios: CON_MEMORIA });
    entra(id);
    ficha(id, '2026-10-23T02:00:00.000Z', 'formula');
    assert.equal(avisa(id, '00:00'), false, 'la PLACSP publica una memoria');

    version(t, id, { hora: '08:00', criterios: [...despues] });
    assert.equal(avisa(id, '07:00'), true, 'la ficha es de las 2:00, pero la etiqueta no salió hasta las 8:00');
    assert.equal(avisa(id, '09:00'), false);
  }
});
