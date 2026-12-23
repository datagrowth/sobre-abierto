// Una licitación añadida a mano sin el enlace a su ficha y la misma llegada por una fuente oficial: se avisa en las dos hasta
// que una persona diga si son la misma, y entonces queda una sola sin perder el trabajo hecho.
import { test, after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { LicitacionData } from '../../src/dominios/licitaciones/placsp/mapper.js';
import type { ItemRevision } from '../../src/dominios/licitaciones/revision.js';
import { licitacion } from '../helpers/sinteticas.js';
import { escucharLocal } from '../helpers/servidorLocal.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'duplicadas-'));
const conocimiento = path.join(tmp, 'conocimiento');
fs.mkdirSync(conocimiento);
process.env.PLATAFORMA_DATA_DIR = path.join(tmp, 'datos');
process.env.VAULT_PATH = conocimiento;
process.env.HERMES_VAULT_CONFIG_PATH = path.join(tmp, '__no_config__.json');
process.env.LICITACIONES_ACTIVO = '0';
process.env.NODE_ENV = 'test';
process.env.HOME = tmp;

const express = (await import('express')).default;
const { iniciarNucleo, cerrarNucleo } = await import('../../src/nucleo/contexto.js');
const { encolar } = await import('../../src/nucleo/trabajos.js');
const { obtenerTrabajo } = await import('../../src/nucleo/colaTipos.js');
const { dbLicitaciones, cerrarDbLicitaciones } = await import('../../src/dominios/licitaciones/db.js');
const { obtenerLicitacion } = await import('../../src/dominios/licitaciones/store.js');
const { guardarDeFuente, procedencia } = await import('../../src/dominios/licitaciones/observaciones.js');
const { rutasLicitaciones } = await import('../../src/dominios/licitaciones/rutas.js');
const { aplicarCriba } = await import('../../src/dominios/licitaciones/criba.js');
const { detalle: detalleDe, detalleParaAgente } = await import('../../src/dominios/licitaciones/oportunidades.js');
const { escuchar } = await import('../../src/nucleo/eventos.js');
const { subirPliego } = await import('../../src/dominios/licitaciones/pliegosSubida.js');

iniciarNucleo();
const db = dbLicitaciones();
let server: http.Server;
let base = '';

before(() => {
  const app = express();
  app.use(express.json());
  app.use('/api/licitaciones', rutasLicitaciones());
  server = escucharLocal(http.createServer(app));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/licitaciones`;
});
after(() => {
  server.close();
  cerrarDbLicitaciones();
  cerrarNucleo();
  fs.rmSync(tmp, { recursive: true, force: true });
});
beforeEach(() =>
  db.exec(
    `DELETE FROM pliegos; DELETE FROM oportunidades; DELETE FROM licitacion_fuentes; DELETE FROM licitacion_claves; DELETE FROM licitaciones;
    DELETE FROM licitaciones_unidas; DELETE FROM licitaciones_distintas; DELETE FROM comentarios; DELETE FROM adjudicaciones; DELETE FROM desiertas_seguidas;
    DELETE FROM trabajos_ia; DELETE FROM fichas; DELETE FROM lotes_criba; DELETE FROM descartes_historial`,
  ),
);

type Posible = { id: string; expediente: string; titulo: string; organo: string; fuente: string };
type Cuerpo = { id: string; message?: string; estado: string; posibles_duplicadas: Posible[] };
async function pedir(ruta: string, body?: unknown): Promise<{ status: number; body: Cuerpo }> {
  const r = await fetch(`${base}${ruta}`, {
    ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
    headers: { 'content-type': 'application/json' },
  });
  return { status: r.status, body: (await r.json()) as Cuerpo };
}
const detalle = async (id: string) => (await pedir(`/licitaciones/${id}`)).body;
const unir = (id: string, con: string) => pedir(`/licitaciones/${id}/unir`, { otra: con });
const ids = () => db.prepare('SELECT id FROM licitaciones ORDER BY id').pluck().all();

const ORGANO = 'Patronato de Turismo de Isla Ejemplo';
async function aMano(cambios: Record<string, unknown> = {}): Promise<string> {
  const alta = { expediente: 'EJ 12/2027', titulo: 'Panel de datos turísticos', organo: ORGANO, importe: 45_000 };
  const r = await pedir('/alta-manual', { ...alta, ...cambios });
  assert.equal(r.status, 201);
  return r.body.id;
}
/** La trae la PLACSP y la aplicación la tiene como la dejan los filtros o Hermes, sin que la haya tocado nadie. */
function oficial(cambios: Partial<LicitacionData> = {}, estado = 'nueva'): LicitacionData {
  const l = {
    ...licitacion({
      titulo: 'Servicio de panel de datos',
      publicada: '2026-12-01',
      limite: '2099-02-20T14:00:00',
      organo: { nombre: `Presidencia del ${ORGANO}`, nif: 'Q0000001H' },
    }),
    expediente: 'EJ12/2027',
    ...cambios,
  };
  guardarDeFuente(db, l);
  db.prepare(
    `INSERT INTO oportunidades (licitacion_id, estado, motivo_prefiltro, descarte_automatico, creada_en, actualizada_en)
    VALUES (?, ?, 'cpv', ?, '2026-12-01T11:00:00Z', '2026-12-01T11:00:00Z')`,
  ).run(l.id, estado, estado === 'descartada' ? 1 : 0);
  return l;
}
const preparar = (id: string) =>
  db.prepare("UPDATE oportunidades SET estado = 'en_preparacion', cambiada_a_mano = 1 WHERE licitacion_id = ?").run(id);
const opEstado = (id: string) =>
  db.prepare('SELECT estado FROM oportunidades WHERE licitacion_id = ?').pluck().get(id) as string | undefined;

test('should_warn_on_both_when_the_file_number_and_the_buyer_match', async () => {
  // Arrange: el mismo expediente también lo usa otro órgano
  const mia = await aMano();
  const suya = oficial();
  const ajena = oficial({
    organo: { nombre: 'Ayuntamiento de Villaejemplo', nif: 'P0000004B', dir3: null, ciudad: null },
  });

  // Act
  const lista = (await (await fetch(`${base}/revision`)).json()) as { items: ItemRevision[] };

  // Assert
  const { titulo, expediente } = suya;
  assert.deepEqual(
    (await detalle(mia)).posibles_duplicadas.map((x) => [x.id, x.titulo, x.expediente, x.fuente]),
    [[suya.id, titulo, expediente, 'perfiles']],
  );
  assert.deepEqual(
    (await detalle(suya.id)).posibles_duplicadas.map((x) => [x.id, x.fuente]),
    [[mia, 'manual']],
  );
  assert.deepEqual((await detalle(ajena.id)).posibles_duplicadas, []);
  const deHermes = detalleParaAgente(detalleDe(db, mia).data!, null, 'Europe/Madrid');
  assert.equal('posibles_duplicadas' in deHermes, false, 'lo decide una persona: a Hermes no le sirve');
  assert.deepEqual(Object.fromEntries(lista.items.map((x) => [x.id, x.posible_duplicada])), {
    [mia]: true,
    [suya.id]: true,
    [ajena.id]: false,
  });
});

test('should_recognize_the_buyer_when_one_name_has_words_that_the_other_lacks', async () => {
  const mia = await aMano({ organo: 'Turismo de Isla Ejemplo' });
  const suya = oficial();
  assert.deepEqual(
    (await detalle(mia)).posibles_duplicadas.map((x) => x.id),
    [suya.id],
  );
});

test('should_join_them_into_the_one_with_work_and_keep_it_all', async () => {
  // Arrange: en la añadida a mano ya se trabaja; de la oficial solo hay lo que hizo la aplicación
  const mia = await aMano();
  preparar(mia);
  const pdf = { nombre: 'PCAP.pdf', datos: Buffer.from('%PDF-1.7\n1 0 obj\nendobj\n%%EOF', 'latin1'), campos: {} };
  assert.equal((await subirPliego(db, conocimiento, mia, pdf, 'Persona A')).error, null);
  const suya = oficial({ estado: 'PUB' });
  db.prepare(
    `INSERT INTO pliegos (licitacion_id, url, clase, nombre, estado, ruta, actualizado_en)
    VALUES (?, 'https://contrataciondelestado.es/ppt', 'PPT', 'PPT.pdf', 'descargado', 'Expedientes/PPT.pdf', '2026-12-01')`,
  ).run(suya.id);

  // Act
  const r = await unir(suya.id, mia);

  // Assert: sigue la que tiene el trabajo, con los datos oficiales
  assert.deepEqual([r.status, r.body.id], [200, mia]);
  assert.deepEqual(ids(), [mia]);
  const fila = obtenerLicitacion(db, mia)!;
  assert.deepEqual(
    [fila.expediente, fila.titulo, fila.organo_nif, fila.fecha_limite],
    [suya.expediente, suya.titulo, 'Q0000001H', suya.fecha_limite],
  );
  assert.equal(opEstado(mia), 'en_preparacion');
  assert.deepEqual(
    db
      .prepare('SELECT nombre, ruta IS NOT NULL AS guardado FROM pliegos WHERE licitacion_id = ? ORDER BY nombre')
      .all(mia),
    [
      { nombre: 'PCAP.pdf', guardado: 1 },
      { nombre: 'PPT.pdf', guardado: 1 },
    ],
  );
  assert.deepEqual(
    procedencia(db, mia)
      .map((p) => p.fuente)
      .sort(),
    ['manual', 'perfiles'],
  );
  assert.equal(db.prepare('SELECT COUNT(*) FROM oportunidades').pluck().get(), 1, 'no deja filas sueltas');

  // Lo siguiente que publique el órgano va a la que queda, y el enlace de la otra lleva a ella.
  const despues = guardarDeFuente(db, { ...suya, estado: 'ADJ', actualizada_en: '2026-12-20T10:00:00Z' });
  assert.deepEqual([despues.id, obtenerLicitacion(db, mia)!.estado], [mia, 'ADJ']);
  assert.equal((await detalle(suya.id)).id, mia);
});

test('should_keep_the_official_one_in_por_revisar_when_nobody_has_worked_on_either', async () => {
  // Arrange: Hermes había descartado la oficial, pero una persona la quiso añadir
  const mia = await aMano();
  const suya = oficial({ presupuesto_sin_iva: null }, 'descartada');

  // Act
  const r = await unir(mia, suya.id);

  // Assert
  assert.deepEqual([r.status, r.body.id], [200, suya.id]);
  assert.deepEqual(ids(), [suya.id]);
  assert.equal(opEstado(suya.id), 'nueva');
  assert.deepEqual(
    db.prepare('SELECT licitacion_id, accion, automatico FROM descartes_historial').raw().all(),
    [[suya.id, 'recuperada', 0]],
    'queda en su historial',
  );
  assert.equal(obtenerLicitacion(db, suya.id)!.presupuesto_sin_iva, 45_000, 'lo escrito a mano completa lo que falta');
  assert.equal((await detalle(mia)).id, suya.id);
  assert.deepEqual((await detalle(suya.id)).posibles_duplicadas, []);
});

test('should_stop_what_hermes_was_doing_with_the_one_that_goes_away', async () => {
  // Arrange
  const mia = await aMano();
  const suya = oficial();
  const trabajo = (id: string) =>
    encolar(db, { tipo: 'licitaciones.ficha', dominio: 'licitaciones', clave: `prueba:${id}`, payload: { id } });
  const [deLaMia, deLaSuya] = [trabajo(mia), trabajo(suya.id)];

  // Act
  await unir(mia, suya.id);

  // Assert
  assert.deepEqual(
    [deLaMia, deLaSuya].map((t) => obtenerTrabajo(db, t)!.estado),
    ['cancelado', 'pendiente'],
  );
});

test('should_lead_to_the_one_that_stays_from_the_contract_that_was_being_followed', async () => {
  // Arrange: la oficial es la que se esperaba de una renovación y de una desierta, y se trabaja en la añadida a mano
  const mia = await aMano();
  preparar(mia);
  const suya = oficial();
  db.prepare("UPDATE oportunidades SET renovacion_de = 'p-1', desierta_de = 'p-2' WHERE licitacion_id = ?").run(
    suya.id,
  );
  db.prepare(
    `INSERT INTO desiertas_seguidas (licitacion_id, desierta_en, creada_en, encontrada_id)
    VALUES ('p-2', '2026-11-01', '2026-11-02', ?)`,
  ).run(suya.id);

  const siguiente = oficial({ expediente: 'OTRO/2' });
  db.prepare('UPDATE oportunidades SET renovacion_de = ? WHERE licitacion_id = ?').run(suya.id, siguiente.id);

  // Act
  const r = await unir(mia, suya.id);

  // Assert
  assert.equal(r.body.id, mia);
  assert.deepEqual(
    db.prepare('SELECT renovacion_de, desierta_de FROM oportunidades WHERE licitacion_id = ?').get(mia),
    {
      renovacion_de: 'p-1',
      desierta_de: 'p-2',
    },
  );
  assert.equal(db.prepare('SELECT encontrada_id FROM desiertas_seguidas').pluck().get(), mia);
  assert.equal(
    db.prepare('SELECT renovacion_de FROM oportunidades WHERE licitacion_id = ?').pluck().get(siguiente.id),
    mia,
    'la que renueva a la que se quita',
  );
});

test('should_not_warn_once_a_person_has_discarded_one_of_them', async () => {
  // Es la salida cuando hay trabajo en las dos: seguir en una y descartar la otra, sea cual sea.
  const descartar = (id: string) =>
    db.prepare("UPDATE oportunidades SET estado = 'descartada', cambiada_a_mano = 1 WHERE licitacion_id = ?").run(id);
  for (const cual of ['manual', 'oficial']) {
    const expediente = `EJ 13/${cual}`;
    const mia = await aMano({ expediente });
    const suya = oficial({ expediente });
    assert.equal((await detalle(mia)).posibles_duplicadas.length, 1, cual);

    descartar(cual === 'manual' ? mia : suya.id);

    assert.deepEqual((await detalle(mia)).posibles_duplicadas, [], cual);
    assert.deepEqual((await detalle(suya.id)).posibles_duplicadas, [], cual);
    assert.equal((await unir(mia, suya.id)).status, 409, cual);
  }
});

test('should_keep_the_ficha_that_hermes_made_of_the_one_that_goes_away', async () => {
  // Arrange: se trabaja en la añadida a mano, y la ficha la tiene la oficial
  const ficha = (id: string, quien: string) =>
    db
      .prepare(
        `INSERT INTO fichas (licitacion_id, estado, datos, agente, creada_en, actualizada_en)
        VALUES (?, 'aprobada', '{}', ?, '2026-12-02', '2026-12-02')`,
      )
      .run(id, quien);
  const fichas = () => db.prepare('SELECT licitacion_id, agente FROM fichas ORDER BY id').raw().all();
  const mia = await aMano();
  preparar(mia);
  const suya = oficial();
  ficha(suya.id, 'de la oficial');

  // Act y Assert
  await unir(mia, suya.id);
  assert.deepEqual(fichas(), [[mia, 'de la oficial']]);

  // Si la que queda ya tiene la suya, sigue con ella
  const otra = oficial({ expediente: 'EJ 14/2027' });
  const mia2 = await aMano({ expediente: 'EJ 14/2027', vistas: [otra.id] });
  db.exec('DELETE FROM licitaciones_distintas; DELETE FROM fichas');
  preparar(mia2);
  ficha(mia2, 'suya');
  ficha(otra.id, 'de la oficial');
  await unir(mia2, otra.id);
  assert.deepEqual(fichas(), [[mia2, 'suya']]);
});

test('should_not_block_the_batch_that_hermes_is_screening', async () => {
  // Hermes puede haber leído el lote antes de unirlas, y opina también de la que ya no está, o después, y no la ve.
  for (const antes of [true, false]) {
    // Arrange: la oficial espera la criba en un lote con otra
    const expediente = `EJ 15/${antes}`;
    const mia = await aMano({ expediente });
    preparar(mia);
    const suya = oficial({ expediente }, 'candidata');
    const otra = oficial({ expediente: `OTRO/${antes}` }, 'candidata');
    const lote = Number(
      db
        .prepare("INSERT INTO lotes_criba (ids, estado, creado_en) VALUES (?, 'abierto', '2026-12-02')")
        .run(JSON.stringify([suya.id, otra.id])).lastInsertRowid,
    );
    await unir(mia, suya.id);

    // Act
    const veredicto = { veredicto: 'interesa' as const, motivo: 'Encaja', confianza: 0.9 };
    const deLaQuitada = { ...veredicto, id: suya.id, lotes: [{ id: '1', motivo: 'Encaja' }] };
    const r = aplicarCriba(db, {
      lote,
      veredictos: [...(antes ? [deLaQuitada] : []), { ...veredicto, id: otra.id }],
    });

    // Assert
    assert.deepEqual([r.error, r.data?.interesa], [null, 1], `leído antes: ${antes}`);
    assert.equal(opEstado(otra.id), 'nueva');
  }
});

test('should_not_let_an_old_tab_change_the_one_that_stayed', async () => {
  // Arrange
  const mia = await aMano();
  preparar(mia);
  const suya = oficial();
  const eventos: (string | null)[] = [];
  escuchar('licitacion.unida', (e) => eventos.push(e.recurso));
  await unir(mia, suya.id);

  // Act: quien aún tiene abierta la oficial la descarta
  const r = await fetch(`${base}/oportunidades/${suya.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ estado: 'descartada', motivo_descarte: 'No es para nosotros', categoria_descarte: 'otro' }),
  });

  // Assert
  assert.equal(r.status, 409);
  assert.match(((await r.json()) as Cuerpo).message!, /se unió a otra/);
  assert.equal(opEstado(mia), 'en_preparacion');
  assert.deepEqual(eventos.sort(), [mia, suya.id].sort(), 'las pantallas abiertas se enteran');
});

test('should_not_join_them_when_there_is_work_in_both', async () => {
  const mia = await aMano();
  const suya = oficial();
  preparar(mia);
  const trabajos: [string, () => void][] = [
    ['en preparación', () => preparar(suya.id)],
    ['una nota', () => db.prepare("UPDATE oportunidades SET notas = 'Ojo' WHERE licitacion_id = ?").run(suya.id)],
    [
      'un comentario',
      () =>
        db
          .prepare(
            `INSERT INTO comentarios (dominio, recurso, entidad, autor, texto, creado_en)
            VALUES ('licitaciones', ?, 'licitacion', 'Persona A', 'Ojo', '2026-12-02')`,
          )
          .run(suya.id),
    ],
    [
      'un pliego subido',
      () =>
        db
          .prepare(
            `INSERT INTO pliegos (licitacion_id, url, clase, nombre, estado, origen, subido_por, actualizado_en)
            VALUES (?, 'manual:1', 'PPT', 'PPT.pdf', 'descargado', 'manual', 'Persona A', '2026-12-02')`,
          )
          .run(suya.id),
    ],
    [
      'algo de una tabla que aún no se conoce',
      () => {
        db.exec('CREATE TABLE zz_nueva (licitacion_id TEXT NOT NULL)');
        db.prepare('INSERT INTO zz_nueva VALUES (?)').run(suya.id);
      },
    ],
  ];
  for (const [que, hacer] of trabajos) {
    const punto = db
      .prepare('SELECT estado, cambiada_a_mano, notas FROM oportunidades WHERE licitacion_id = ?')
      .get(suya.id);
    hacer();

    const r = await unir(mia, suya.id);

    assert.equal(r.status, 409, que);
    assert.match(r.body.message!, /en las dos/i);
    assert.equal(ids().length, 2, que);
    db.prepare(
      'UPDATE oportunidades SET estado = @estado, cambiada_a_mano = @cambiada_a_mano, notas = @notas WHERE licitacion_id = @id',
    ).run({
      ...(punto as object),
      id: suya.id,
    });
    db.exec('DELETE FROM comentarios; DELETE FROM pliegos; DROP TABLE IF EXISTS zz_nueva');
  }
  assert.equal((await unir(mia, suya.id)).status, 200, 'sin nada de eso, sí');
});

test('should_remember_that_a_person_said_they_are_different', async () => {
  // Arrange
  const mia = await aMano();
  const suya = oficial();

  // Act
  const r = await pedir(`/licitaciones/${suya.id}/distinta`, { otra: mia });

  // Assert
  assert.equal(r.status, 200);
  assert.deepEqual((await detalle(mia)).posibles_duplicadas, []);
  assert.deepEqual((await detalle(suya.id)).posibles_duplicadas, []);
  assert.equal((await unir(mia, suya.id)).status, 409);
  assert.equal(ids().length, 2);
});

test('should_not_warn_about_the_ones_seen_when_adding_it', async () => {
  const suya = oficial();
  const mia = await aMano({ vistas: [suya.id] });
  assert.deepEqual((await detalle(mia)).posibles_duplicadas, [], 'ya dijo que era otra');

  const llegaDespues = oficial();
  assert.deepEqual(
    (await detalle(mia)).posibles_duplicadas.map((x) => x.id),
    [llegaDespues.id],
  );
  assert.notEqual(suya.id, llegaDespues.id);
});

test('should_only_join_what_the_application_has_warned_about', async () => {
  const mia = await aMano();
  const ajena = oficial({ expediente: 'OTRO/1' });
  assert.equal((await unir(mia, ajena.id)).status, 409);
  assert.equal((await unir(mia, mia)).status, 409);
  assert.equal((await unir(mia, 'p-99999999')).status, 404);
  assert.equal((await unir(mia, 'no válido')).status, 400);
  assert.equal((await pedir(`/licitaciones/${mia}/distinta`, { otra: ajena.id })).status, 409);
  assert.equal(ids().length, 2);
});
