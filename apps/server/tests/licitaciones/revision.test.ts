// Oportunidades: sin lo del Pipeline, por fecha de cierre, lo que descartó Hermes
// apagado en «Por revisar», lo de una persona en «Descartadas» y los filtros del prefiltro a la vista.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { abrirNucleo } from '../../src/nucleo/db.js';
import { abrirLicitaciones, guardarLicitacion, type Db } from '../../src/dominios/licitaciones/store.js';
import { csvOportunidades } from '../../src/dominios/licitaciones/exportar.js';
import { FiltroRevision, listaRevision } from '../../src/dominios/licitaciones/revision.js';
import { licitacion, type Sintetica } from '../helpers/sinteticas.js';

process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lic-revision-'));
const abiertas: Db[] = [];
after(() => {
  abiertas.forEach((d) => d.close());
  fs.rmSync(tmp, { recursive: true, force: true });
});

const AHORA = Date.parse('2026-10-22T08:00:00Z');
type Caso = Sintetica & { estado: string; veredicto?: string; aMano?: boolean; automatico?: boolean; motivo?: string };

function conOportunidades(casos: Caso[]): { db: Db; ids: string[] } {
  const dir = path.join(tmp, String(abiertas.length + 1));
  abrirNucleo(dir).close();
  const db = abrirLicitaciones(dir);
  abiertas.push(db);
  const ids = casos.map((c) => {
    const l = licitacion({ limite: '2026-11-10T14:00:00', ...c });
    guardarLicitacion(db, l);
    db.prepare(
      `INSERT INTO oportunidades (licitacion_id, estado, motivo_prefiltro, veredicto_ia, motivo_ia, cambiada_a_mano, descarte_automatico, motivo_descarte, creada_en, actualizada_en)
      VALUES (?, ?, 'CPV 72', ?, ?, ?, ?, ?, '2026-10-01T10:00:00Z', 'x')`,
    ).run(
      l.id,
      c.estado,
      c.veredicto ?? null,
      c.motivo ?? null,
      c.aMano ? 1 : 0,
      c.automatico ? 1 : 0,
      c.estado === 'descartada' ? (c.motivo ?? 'x') : null,
    );
    return l.id;
  });
  return { db, ids };
}

const filtro = (q: Record<string, string> = {}) => FiltroRevision.parse(q);

test('should_list_only_what_is_not_in_the_pipeline_by_closing_date', () => {
  // Arrange
  const { db, ids } = conOportunidades([
    {
      titulo: 'Analítica tardía',
      publicada: '2026-10-01',
      limite: '2026-11-20T14:00:00',
      estado: 'nueva',
      veredicto: 'interesa',
    },
    {
      titulo: 'Analítica temprana',
      publicada: '2026-10-01',
      limite: '2026-10-28T14:00:00',
      estado: 'nueva',
      veredicto: 'revisar',
    },
    { titulo: 'Analítica en preparación', publicada: '2026-10-01', estado: 'en_preparacion' },
    { titulo: 'Analítica presentada', publicada: '2026-10-01', estado: 'presentada' },
    { titulo: 'Analítica que ya cerró', publicada: '2026-10-01', limite: '2026-10-01T14:00:00', estado: 'nueva' },
  ]);

  // Act
  const r = listaRevision(db, filtro(), AHORA);

  // Assert
  assert.deepEqual(
    r.items.map((i) => i.id),
    [ids[1], ids[0]],
    'la más cercana primero, sin las del Pipeline ni las cerradas',
  );
  assert.equal(r.cuentas.por_revisar, 2);
});

test('should_send_what_hermes_discarded_to_descartadas_dimmed_with_its_reason', () => {
  // Arrange
  const { db, ids } = conOportunidades([
    {
      titulo: 'Analítica de Hermes',
      publicada: '2026-10-01',
      limite: '2026-10-27T14:00:00',
      estado: 'descartada',
      veredicto: 'descartar',
      motivo: 'No es nuestro sector',
    },
    {
      titulo: 'Analítica no go',
      publicada: '2026-10-01',
      limite: '2026-10-29T14:00:00',
      estado: 'descartada',
      automatico: true,
      motivo: 'Hermes: no go — exige ENS',
    },
    {
      titulo: 'Analítica de Paco',
      publicada: '2026-10-01',
      limite: '2026-10-31T14:00:00',
      estado: 'descartada',
      veredicto: 'interesa',
      aMano: true,
      motivo: 'Sin equipo',
    },
    {
      titulo: 'Analítica nueva',
      publicada: '2026-10-01',
      limite: '2026-10-30T14:00:00',
      estado: 'nueva',
      veredicto: 'interesa',
    },
    { titulo: 'Analítica sin cribar', publicada: '2026-10-01', estado: 'candidata' },
  ]);

  // Act
  const porRevisar = listaRevision(db, filtro(), AHORA);
  const descartadas = listaRevision(db, filtro({ pestana: 'descartadas' }), AHORA);

  // Assert
  assert.deepEqual(
    porRevisar.items.map((i) => i.id),
    [ids[3]],
    'solo lo que espera a una persona',
  );
  assert.deepEqual(
    descartadas.items.map((i) => [i.id, i.apagada]),
    [
      [ids[0], true],
      [ids[1], true],
      [ids[2], false],
    ],
    'las de Hermes, apagadas; la de una persona, no',
  );
  assert.equal(descartadas.items[0]!.motivo, 'No es nuestro sector');
  assert.deepEqual(porRevisar.cuentas, { por_revisar: 1, sin_cribar: 1, errores: 0, descartadas: 3 });
});

test('should_filter_by_several_regions_at_once', () => {
  // Arrange
  const { db, ids } = conOportunidades([
    {
      titulo: 'Analítica Canarias',
      publicada: '2026-10-01',
      limite: '2026-10-27T14:00:00',
      estado: 'nueva',
      nuts: 'ES705',
    },
    {
      titulo: 'Analítica Madrid',
      publicada: '2026-10-01',
      limite: '2026-10-28T14:00:00',
      estado: 'nueva',
      nuts: 'ES300',
    },
    {
      titulo: 'Analítica Galicia',
      publicada: '2026-10-01',
      limite: '2026-10-29T14:00:00',
      estado: 'nueva',
      nuts: 'ES111',
    },
  ]);

  // Act
  const r = listaRevision(db, FiltroRevision.parse({ comunidad: 'ES70,ES30' }), AHORA);

  // Assert
  assert.deepEqual(
    r.items.map((i) => i.id),
    [ids[0], ids[1]],
  );
  assert.equal(FiltroRevision.safeParse({ comunidad: 'ES70,Madrid' }).success, false, 'un código raro no pasa');
});

test('should_refine_with_the_prefilter_rules_without_touching_the_ingestion', () => {
  // Arrange
  const { db, ids } = conOportunidades([
    { titulo: 'Formación en datos', publicada: '2026-10-01', cpv: '80500000', estado: 'nueva', presupuesto: 40_000 },
    {
      titulo: 'Obra de un aula de datos',
      publicada: '2026-10-01',
      cpv: '45000000',
      estado: 'nueva',
      presupuesto: 40_000,
    },
    {
      titulo: 'Analítica grande',
      publicada: '2026-10-01',
      cpv: '72000000',
      estado: 'nueva',
      presupuesto: 900_000,
      lotes: [
        { id: '1', nombre: 'Lote pequeño', importe: 50_000 },
        { id: '2', nombre: 'Lote grande', importe: 850_000 },
      ],
    },
    { titulo: 'Suministro de licencias', publicada: '2026-10-01', cpv: '48000000', estado: 'nueva', tipo: '1' },
  ]);

  // Act
  const porCpv = listaRevision(db, filtro({ cpv: '72' }), AHORA).items.map((i) => i.id);
  const sinObras = listaRevision(db, filtro({ excluir: 'obra' }), AHORA).items.map((i) => i.id);
  const porImporte = listaRevision(db, filtro({ importe_max: '60000' }), AHORA).items.map((i) => i.id);
  const servicios = listaRevision(db, filtro({ tipos: '2' }), AHORA).items.map((i) => i.id);
  const porPalabra = listaRevision(db, filtro({ palabras: 'formacion' }), AHORA).items.map((i) => i.id);

  // Assert
  assert.deepEqual(porCpv, [ids[2]]);
  assert.ok(!sinObras.includes(ids[1]!) && sinObras.includes(ids[0]!));
  assert.ok(porImporte.includes(ids[2]!), 'un lote de 50.000 € entra aunque el total sea de 900.000 €');
  assert.ok(!servicios.includes(ids[3]!), 'el suministro sale con «solo servicios»');
  assert.deepEqual(porPalabra, [ids[0]], 'sin tildes ni mayúsculas, como el prefiltro');
});

test('should_reject_a_malformed_query', () => {
  assert.equal(FiltroRevision.safeParse({ pestana: 'todas' }).success, false);
  assert.equal(FiltroRevision.safeParse({ cpv: '72,abc' }).success, false);
  assert.equal(FiltroRevision.safeParse({ importe_min: '-5' }).success, false);
  assert.deepEqual(FiltroRevision.parse({ opinion: 'interesa, revisar' }).opinion, ['interesa', 'revisar']);
});

type CriterioPublicado = [tipo: string, subtipo: string, peso: number];
/** Pone los criterios que publica la PLACSP en una licitación ya guardada. */
function criterios(db: Db, id: string, lista: CriterioPublicado[]): void {
  const json = JSON.stringify(
    lista.map(([tipo, subtipo, peso]) => ({ tipo, subtipo, descripcion: `Criterio ${tipo}-${subtipo}`, peso })),
  );
  db.prepare("UPDATE licitaciones SET datos = json_set(datos, '$.criterios', json(?)) WHERE id = ?").run(json, id);
}

/** Una ficha aprobada con un solo criterio y, si se da, la regla de presentación a lotes. */
function fichaAprobada(db: Db, id: string, creada: string, tipo: string, regla?: string, revisada = creada): void {
  const datos = {
    criterios: [{ descripcion: 'Precio', tipo, peso: 100 }],
    ...(regla ? { presentacion_lotes: { regla } } : {}),
  };
  db.prepare(
    `INSERT INTO fichas (licitacion_id, estado, datos, agente, creada_en, actualizada_en, revisada_en)
     VALUES (?, 'aprobada', ?, 'hermes', ?, ?, ?)`,
  ).run(id, JSON.stringify(datos), creada, creada, revisada);
}

const textos = (x: { valoracion: { marcas: { texto: string }[] } | null } | undefined) =>
  x?.valoracion?.marcas.map((m) => m.texto) ?? null;

test('should_label_and_filter_what_scores_only_the_price', () => {
  const caso = (titulo: string, dia: number) => ({
    titulo,
    publicada: '2026-10-01',
    limite: `2026-11-${dia}T14:00:00`,
    estado: 'nueva',
  });
  const { db, ids } = conOportunidades([caso('Analítica A', 10), caso('Analítica B', 11), caso('Analítica C', 12)]);
  criterios(db, ids[0]!, [['OBJ', '1', 100]]);
  criterios(db, ids[1]!, [
    ['OBJ', '1', 80],
    ['OBJ', '2', 20],
  ]);
  criterios(db, ids[2]!, [
    ['OBJ', '1', 60],
    ['SUBJ', '99', 40],
  ]);
  const lista = (q: Record<string, string> = {}) => listaRevision(db, filtro(q), AHORA);
  assert.deepEqual(
    lista().items.map((x) => x.valoracion?.marcas.map((m) => m.texto) ?? null),
    [['Solo precio'], ['Sin memoria técnica'], null],
  );
  db.prepare("UPDATE oportunidades SET renovacion_de = 'p-x' WHERE licitacion_id = ?").run(ids[2]);
  const solo = lista({ valoracion: 'solo_precio' });
  assert.deepEqual(
    [solo.items.map((x) => x.id), solo.total, solo.cuentas.por_revisar],
    [[ids[0]], 1, 1],
    'las cuentas van con el filtro, y una renovación que lleva memoria tampoco sale',
  );
  assert.deepEqual(
    lista({ valoracion: 'sin_memoria' }).items.map((x) => x.id),
    [ids[0], ids[1]],
  );
  assert.equal(FiltroRevision.safeParse({ valoracion: 'barato' }).success, false);
});

test('should_label_by_the_lots_in_play_and_the_rule_the_ficha_confirms', () => {
  // Arrange: el lote 1 es solo precio y el 2 lleva memoria; la PLACSP no publica a cuántos hay que ir.
  const { db, ids } = conOportunidades([
    {
      titulo: 'Analítica por lotes',
      publicada: '2026-10-01',
      estado: 'nueva',
      lotes: [
        { id: '1', nombre: 'Uno', importe: 10_000 },
        { id: '2', nombre: 'Dos', importe: 10_000 },
        { id: '3', nombre: 'Tres', importe: 10_000 },
      ],
    },
  ]);
  const id = ids[0]!;
  const deLote = (lote: string, tipo: string) => ({ tipo, subtipo: '1', descripcion: 'Precio', peso: 100, lote });
  db.prepare("UPDATE licitaciones SET presentacion_lotes = NULL, datos = json_set(datos, '$.criterios', json(?))").run(
    JSON.stringify([deLote('1', 'OBJ'), deLote('2', 'SUBJ'), deLote('3', 'OBJ')]),
  );
  const item = () => listaRevision(db, filtro(), AHORA).items[0];

  // Act y assert
  assert.deepEqual(textos(item()), ['Solo precio · lotes 1 y 3']);
  db.prepare('UPDATE oportunidades SET lotes_prefiltro = \'["3"]\'').run();
  assert.deepEqual(textos(item()), ['Solo precio · lote 3'], 'los del prefiltro');
  db.prepare('UPDATE oportunidades SET lotes_interes = \'[{"id":"1","motivo":"x"}]\'').run();
  assert.deepEqual(textos(item()), ['Solo precio · lote 1'], 'los de interés mandan');
  fichaAprobada(db, id, '2026-10-05T08:00:00.000Z', 'formula', 'todos_los_lotes');
  assert.equal(textos(item()), null, 'hay que ir a todos, y el 2 lleva memoria');
});

test('should_take_the_last_ficha_by_id_as_the_current_one', () => {
  const { db, ids } = conOportunidades([{ titulo: 'Analítica', publicada: '2026-10-01', estado: 'nueva' }]);
  // La primera se revisó después que la segunda: aun así, la vigente es la última que entró.
  fichaAprobada(db, ids[0]!, '2026-10-05T08:00:00.000Z', 'formula', undefined, '2026-10-09T08:00:00.000Z');
  fichaAprobada(db, ids[0]!, '2026-10-06T08:00:00.000Z', 'juicio_valor');
  assert.equal(listaRevision(db, filtro(), AHORA).items[0]!.valoracion, null);
  assert.equal(listaRevision(db, filtro({ valoracion: 'solo_precio' }), AHORA).total, 0);
});

test('should_open_a_database_from_before_the_label_dates_and_count_from_the_entry', () => {
  // Arrange: una base sin las dos columnas, con una licitación que ya era solo precio.
  const { db, ids } = conOportunidades([{ titulo: 'Analítica', publicada: '2026-10-01', estado: 'nueva' }]);
  criterios(db, ids[0]!, [['OBJ', '1', 100]]);
  for (const columna of ['solo_precio_en', 'sin_memoria_en'])
    db.exec(`ALTER TABLE oportunidades DROP COLUMN ${columna}`);
  const dir = path.dirname(db.name);
  db.close();

  // Act
  const abierta = abrirLicitaciones(dir);
  abiertas.push(abierta);
  const desde = (creada_desde: string) =>
    listaRevision(abierta, filtro({ valoracion: 'solo_precio', creada_desde }), AHORA).items.map((x) => x.id);

  // Assert: entró el 1 de octubre a las 10:00.
  assert.deepEqual(desde('2026-10-01T09:00:00Z'), ids);
  assert.deepEqual(desde('2026-10-02T00:00:00Z'), []);
});

// Sin perfil ni presentadas, el encaje sale de lo que opina Hermes. Las que más encajan son las que cierran más tarde.
const OPINION_POR_TRAMO = ['descartar', 'revisar', 'interesa'];
function sesentaAbiertas() {
  const casos = Array.from({ length: 60 }, (_, i) => ({
    titulo: `Analítica ${i}`,
    publicada: '2026-10-01',
    limite: `2026-${i < 30 ? '11' : '12'}-${String((i % 30) + 1).padStart(2, '0')}T14:00:00`,
    estado: 'nueva',
    veredicto: OPINION_POR_TRAMO[Math.floor(i / 20)]!,
    aMano: true,
  }));
  return conOportunidades(casos);
}
/** Las páginas de 50 una detrás de otra, como las pide «Ver más». */
const todas = (db: Db, q: Record<string, string>) =>
  ['1', '2'].flatMap((pagina) => listaRevision(db, filtro({ ...q, pagina }), AHORA).items);

test('should_put_the_best_fit_of_the_whole_list_first_and_keep_the_order_in_the_next_page', () => {
  // Arrange
  const { db, ids } = sesentaAbiertas();

  // Act
  const mejores = todas(db, { orden: 'encaje.desc' });
  const peores = todas(db, { orden: 'encaje.asc' });

  // Assert: a igual encaje, la que cierra antes
  const tramo = (n: number) => ids.slice(n * 20, (n + 1) * 20);
  assert.deepEqual(
    mejores.map((x) => x.id),
    [...tramo(2), ...tramo(1), ...tramo(0)],
  );
  assert.deepEqual(
    peores.map((x) => x.id),
    [...tramo(0), ...tramo(1), ...tramo(2)],
  );
  assert.ok(mejores[0]!.encaje!.valor! > mejores[59]!.encaje!.valor!);
  assert.equal(listaRevision(db, filtro({ orden: 'encaje.desc' }), AHORA).orden, 'encaje');
});

test('should_order_by_closing_date_in_both_directions_with_the_ones_without_date_last', () => {
  // Arrange: con la calibración a favor del encaje, pero la persona ha pulsado «Cierre»
  const { db, ids } = conOportunidades([
    { titulo: 'Analítica sin plazo', publicada: '2026-10-01', limite: null, estado: 'nueva' },
    { titulo: 'Analítica tardía', publicada: '2026-10-01', limite: '2026-11-20T14:00:00', estado: 'nueva' },
    { titulo: 'Analítica temprana', publicada: '2026-10-01', limite: '2026-10-28T14:00:00', estado: 'nueva' },
  ]);
  db.prepare("UPDATE oportunidades SET desierta_de = 'p-1' WHERE licitacion_id = ?").run(ids[0]);
  const ordenadas = (orden: string) => {
    const r = listaRevision(db, filtro({ orden }), AHORA, null, true);
    return [r.orden, ...r.items.map((x) => ids.indexOf(x.id))];
  };

  // Act y Assert
  assert.deepEqual(ordenadas('cierre.asc'), ['plazo', 2, 1, 0]);
  assert.deepEqual(ordenadas('cierre.desc'), ['plazo', 1, 2, 0]);
});

test('should_export_the_rows_in_the_order_on_screen', () => {
  const { db } = sesentaAbiertas();
  const filas = csvOportunidades(db, filtro({ orden: 'encaje.desc' }), AHORA)
    .trim()
    .split('\r\n')
    .slice(1);
  assert.equal(filas.length, 60);
  assert.match(filas[0]!, /Analítica 40/);
  assert.match(filas.at(-1)!, /Analítica 19/);
});

test('should_only_accept_the_orders_of_the_list', () => {
  for (const orden of ['encaje', 'importe.asc', 'encaje.desc,cierre.asc', ''])
    assert.equal(FiltroRevision.safeParse({ orden }).success, false, orden);
  assert.equal(filtro().orden, undefined, 'sin pedirlo, lo que diga la calibración');
});

test('should_give_up_to_a_thousand_rows_in_one_request', () => {
  assert.equal(filtro({ limite: '1000' }).limite, 1000);
  assert.equal(FiltroRevision.safeParse({ limite: '1001' }).success, false);
});

// Seis temas, del más parecido a lo presentado al que menos; en cada uno, diez que cierran un día detrás de otro. Hermes
// opina al revés, para que la temática y el encaje no puedan dar el mismo orden.
const TEMAS = [
  'Encuestas de satisfacción a turistas',
  'Encuestas de satisfacción a visitantes',
  'Encuestas a visitantes y estudio de precios',
  'Estudio de mercado',
  'Poda del arbolado',
  'Suministro de vehículos',
];
function sesentaPorTema() {
  const r = conOportunidades([
    { titulo: 'Encuestas de satisfacción a turistas', publicada: '2026-03-01', estado: 'presentada', cpv: '79310000' },
    ...Array.from({ length: 60 }, (_, i) => ({
      titulo: TEMAS[Math.floor(i / 10)]!,
      publicada: '2026-10-01',
      limite: `2026-${i < 30 ? '12' : '11'}-${String((i % 30) + 1).padStart(2, '0')}T14:00:00`,
      cpv: '45000000',
      estado: 'nueva',
      veredicto: i < 30 ? 'descartar' : 'interesa',
      aMano: true,
    })),
  ]);
  r.db
    .prepare(
      "INSERT INTO propuestas (licitacion_id, lote, presentada_en, creada_en, actualizada_en) VALUES (?, '', '2026-04-01', 'x', 'x')",
    )
    .run(r.ids[0]);
  return { db: r.db, ids: r.ids.slice(1) };
}

test('should_put_the_closest_subject_of_the_whole_list_first_and_keep_the_order_in_the_next_page', () => {
  // Arrange
  const { db, ids } = sesentaPorTema();

  // Act
  const mejores = todas(db, { orden: 'tematica.desc' });
  const peores = todas(db, { orden: 'tematica.asc' });

  // Assert: a igual temática, la que cierra antes
  assert.deepEqual(
    mejores.slice(0, 40).map((x) => x.id),
    ids.slice(0, 40),
  );
  assert.equal(mejores[0]!.afinidad.valor, 60, 'el mismo título y otro CPV');
  assert.equal(mejores[59]!.afinidad.valor, 0);
  const valores = mejores.map((x) => x.afinidad.valor!);
  assert.deepEqual(
    peores.map((x) => x.afinidad.valor),
    [...valores].reverse(),
  );
  assert.equal(new Set(mejores.map((x) => x.id)).size, 60, 'ninguna repetida entre páginas');
  assert.equal(listaRevision(db, filtro({ orden: 'tematica.desc' }), AHORA).orden, 'tematica');
});

test('should_keep_the_fit_of_every_row_whatever_the_order', () => {
  // Arrange
  const { db } = sesentaPorTema();
  const encajes = (orden: string) => Object.fromEntries(todas(db, { orden }).map((x) => [x.id, x.encaje]));

  // Act y Assert
  assert.deepEqual(encajes('tematica.desc'), encajes('encaje.desc'));
  assert.deepEqual(encajes('tematica.desc'), encajes('cierre.asc'));
});

test('should_leave_the_rows_without_subject_data_last_in_both_directions', () => {
  // Arrange: sin nada presentado ni perfil, nada tiene temática
  const { db, ids } = conOportunidades([
    { titulo: 'Analítica', publicada: '2026-10-01', limite: '2026-11-20T14:00:00', estado: 'nueva' },
    { titulo: 'Analítica', publicada: '2026-10-01', limite: '2026-11-10T14:00:00', estado: 'nueva' },
  ]);

  // Act y Assert: por fecha de cierre, y se dice por qué no hay dato
  for (const orden of ['tematica.desc', 'tematica.asc']) {
    const { items } = listaRevision(db, filtro({ orden }), AHORA);
    assert.deepEqual(
      items.map((x) => x.id),
      [...ids].reverse(),
    );
    assert.equal(items[0]!.afinidad.valor, null);
    assert.match(items[0]!.afinidad.detalle, /aún no hemos presentado ninguna oferta/);
  }
});

test('should_measure_the_subject_of_the_lots_we_would_go_to', () => {
  // Arrange: el contrato es de todo un poco y solo un lote es de lo nuestro
  const lotes = [
    { id: '1', nombre: 'Suministro de carpas y escenarios', importe: 10_000 },
    { id: '2', nombre: 'Encuestas de satisfacción a turistas', importe: 10_000 },
  ];
  const { db, ids } = conOportunidades([
    { titulo: 'Encuestas de satisfacción a turistas', publicada: '2026-03-01', estado: 'presentada' },
    { titulo: 'Asistencia para la feria', publicada: '2026-10-01', estado: 'nueva', lotes },
  ]);
  db.prepare(
    "INSERT INTO propuestas (licitacion_id, lote, presentada_en, creada_en, actualizada_en) VALUES (?, '', '2026-04-01', 'x', 'x')",
  ).run(ids[0]);
  const titulo = () => listaRevision(db, filtro(), AHORA).items[0]!.afinidad.detalle.split(',')[0];
  const irAlLote = (id: string) =>
    db
      .prepare('UPDATE oportunidades SET lotes_interes = ? WHERE licitacion_id = ?')
      .run(JSON.stringify([{ id, motivo: 'x' }]), ids[1]);

  // Act y Assert: sin elegir lote cuentan todos; elegido uno, solo ese
  assert.equal(titulo(), 'Título: 60 de 60');
  irAlLote('1');
  assert.equal(titulo(), 'Título: 0 de 60');
  irAlLote('2');
  assert.equal(titulo(), 'Título: 60 de 60');
});

test('should_measure_the_whole_contract_when_the_ficha_says_we_must_go_to_every_lot', () => {
  // Arrange: la PLACSP no publica la regla, el prefiltro eligió un lote y la ficha dice que hay que ir a todos
  const lotes = [
    { id: '1', nombre: 'Encuestas de satisfacción a turistas', importe: 10_000 },
    { id: '2', nombre: 'Suministro de carpas y escenarios', importe: 10_000 },
  ];
  const { db, ids } = conOportunidades([
    { titulo: 'Encuestas de satisfacción a turistas', publicada: '2026-03-01', estado: 'presentada' },
    { titulo: 'Asistencia para la feria', publicada: '2026-10-01', estado: 'nueva', lotes },
  ]);
  db.exec('UPDATE licitaciones SET presentacion_lotes = NULL; UPDATE oportunidades SET lotes_prefiltro = \'["2"]\'');
  db.prepare(
    "INSERT INTO propuestas (licitacion_id, lote, presentada_en, creada_en, actualizada_en) VALUES (?, '', '2026-04-01', 'x', 'x')",
  ).run(ids[0]);
  const titulo = () => listaRevision(db, filtro(), AHORA).items[0]!.afinidad.detalle.split(',')[0];
  assert.equal(titulo(), 'Título: 0 de 60', 'sin ficha, solo el lote del prefiltro');

  // Act
  db.prepare(
    "INSERT INTO fichas (licitacion_id, estado, datos, agente, creada_en, actualizada_en, revisada_en) VALUES (?, 'aprobada', ?, 'x', 'x', 'x', 'x')",
  ).run(ids[1], JSON.stringify({ presentacion_lotes: { regla: 'todos_los_lotes' } }));

  // Assert
  assert.equal(titulo(), 'Título: 60 de 60');
});

test('should_measure_the_subject_with_the_cpv_of_the_lot_and_the_town_of_the_organ', () => {
  // Arrange: el lote elegido lleva nuestro CPV y el contrato otro; el órgano es un cargo del ayuntamiento que da nombre
  const nuestra = { titulo: 'Página web de Villaverde', publicada: '2026-03-01', cpv: '72413000' };
  const { db, ids } = conOportunidades([
    { ...nuestra, estado: 'presentada', organo: { nombre: 'Ayuntamiento de Villaverde', nif: 'P0000001A' } },
    {
      titulo: 'Limpieza de Villaverde',
      publicada: '2026-10-01',
      estado: 'nueva',
      cpv: '90910000',
      organo: { nombre: 'Alcaldía', nif: null, superior: 'Ayuntamiento de Villaverde' },
      lotes: [{ id: '1', nombre: '', importe: 10_000 }],
    },
  ]);
  db.prepare(
    "UPDATE licitaciones SET datos = json_set(datos, '$.lotes[0].cpvs', json_array('72413000')) WHERE id = ?",
  ).run(ids[1]);
  db.prepare(`UPDATE oportunidades SET lotes_interes = '[{"id":"1","motivo":"x"}]' WHERE licitacion_id = ?`).run(
    ids[1],
  );
  db.prepare(
    "INSERT INTO propuestas (licitacion_id, lote, presentada_en, creada_en, actualizada_en) VALUES (?, '', '2026-04-01', 'x', 'x')",
  ).run(ids[0]);

  // Act
  const { afinidad } = listaRevision(db, filtro(), AHORA).items[0]!;

  // Assert
  assert.equal(afinidad.detalle, 'Título: 0 de 60, no se parece a lo que hemos presentado · CPV: 40 de 40');
});

test('should_export_the_subject_next_to_the_fit', () => {
  const { db } = sesentaPorTema();
  const [cabecera, primera] = csvOportunidades(db, filtro({ orden: 'tematica.desc' }), AHORA)
    .trim()
    .split('\r\n')
    .map((l) => l.replace(/^\uFEFF/, '').split(';'));
  const columna = cabecera!.indexOf('Temática (0-100)');
  assert.equal(columna, cabecera!.indexOf('Encaje (0-100)') + 1);
  assert.equal(primera![columna], '60');
});
