// Oportunidades › Desiertas: cómo va el contacto con el órgano. Lo apunta una persona, que es quien le escribe.
import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { abrirNucleo, type Db as DbNucleo } from '../../src/nucleo/db.js';
import { rolNecesario } from '../../src/nucleo/permisos.js';
import { CambioContacto } from '../../src/dominios/licitaciones/desiertas/contacto.js';
import { guardarContacto } from '../../src/dominios/licitaciones/desiertas/contactoGuardar.js';
import { desiertasQuePasan, FiltroDesiertas, listaDesiertas } from '../../src/dominios/licitaciones/desiertas/lista.js';
import { detalle, detalleParaAgente } from '../../src/dominios/licitaciones/oportunidades.js';
import { FILTROS_INICIALES } from '../../src/dominios/licitaciones/prefiltro.js';
import type { LicitacionData } from '../../src/dominios/licitaciones/placsp/mapper.js';
import { abrirLicitaciones, guardarLicitacion, type Db } from '../../src/dominios/licitaciones/store.js';
import { licitacionSintetica, resultadoSintetico } from '../helpers/licitacion.js';
import { comoPersona, de } from '../helpers/persona.js';
import { escucharLocal } from '../helpers/servidorLocal.js';

const AHORA = Date.parse('2026-12-17T10:00:00Z');
const HORA = 3_600_000;
const ORGANO = { nombre: 'Cabildo de Isla Ejemplo', nif: 'P0000002F', dir3: null, ciudad: null };
const OTRO = { ...ORGANO, nombre: 'Ayuntamiento de Villaverde', nif: 'P0000003D' };
const PERSONA_A = 1;
const PERSONA_B = 2;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'desiertas-contacto-'));
const abiertas: { close: () => void }[] = [];
after(() => {
  for (const b of abiertas) b.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

function conPersonas(nucleo: DbNucleo): void {
  const alta = nucleo.prepare(
    "INSERT INTO usuarios (id, email, nombre, rol, hash, contrasena_en, creado_en, actualizado_en) VALUES (?, ?, ?, 'editor', 'x', 'x', 'x', 'x')",
  );
  alta.run(PERSONA_A, 'a@example.com', 'Persona A');
  alta.run(PERSONA_B, 'b@example.com', 'Persona B');
}
function base(): Db {
  const dir = path.join(tmp, String(abiertas.length));
  const nucleo = abrirNucleo(dir);
  const db = abrirLicitaciones(dir);
  abiertas.push(db, nucleo);
  conPersonas(nucleo);
  return db;
}
/** Un contrato desierto; con `lotes`, cada uno de ellos. */
function desierta(db: Db, id: string, l: Partial<LicitacionData> = {}): void {
  const resultados = (l.lotes?.length ? l.lotes.map((x) => x.id) : [null]).map((lote) =>
    resultadoSintetico({ codigo: '3', fecha: '2026-09-01', ofertas: 0, lote, adjudicatario_nif: null }),
  );
  guardarLicitacion(db, licitacionSintetica({ id, organo: ORGANO, resultados, ...l }));
}
const lista = (db: Db, q: Record<string, string> = {}) => listaDesiertas(db, FiltroDesiertas.parse(q), AHORA);
const fila = (db: Db, id: string) => lista(db).items.find((x) => x.id === id)!;
const ids = (l: ReturnType<typeof lista>) => l.items.map((x) => x.id).sort();
/** Lo apunta la persona A (o quien se diga) sobre lo que se ve ahora en la lista. */
function apuntar(db: Db, id: string, estado: string, nota = '', o: { quien?: number; ms?: number } = {}) {
  const [licitacion_id, lote] = id.split('|') as [string, string];
  const visto = fila(db, id).seguimiento.cuando;
  const cambio = CambioContacto.parse({ licitacion_id, lote, estado, nota, visto });
  return guardarContacto(db, cambio, o.quien ?? PERSONA_A, o.ms ?? AHORA);
}

test('should_say_who_contacted_the_organ_when_and_with_what_note', () => {
  // Arrange
  const db = base();
  desierta(db, 'p-1');
  assert.deepEqual(fila(db, 'p-1|').seguimiento, { estado: 'sin_contactar', nota: '', quien: null, cuando: null });

  // Act
  const guardado = apuntar(db, 'p-1|', 'contactado', '  Lo volverán a sacar en enero.  ');

  // Assert
  const esperado = {
    estado: 'contactado',
    nota: 'Lo volverán a sacar en enero.',
    quien: 'Persona A',
    cuando: '2026-12-17T10:00:00.000Z',
  };
  assert.deepEqual(guardado.data, esperado);
  assert.deepEqual(fila(db, 'p-1|').seguimiento, esperado);
});

test('should_keep_the_last_change_and_who_made_it', () => {
  const db = base();
  desierta(db, 'p-1');
  apuntar(db, 'p-1|', 'contactado', 'Escrito');

  apuntar(db, 'p-1|', 'invitados', '', { quien: PERSONA_B, ms: AHORA + HORA });

  const { estado, nota, quien, cuando } = fila(db, 'p-1|').seguimiento;
  assert.deepEqual([estado, nota, quien, cuando], ['invitados', '', 'Persona B', '2026-12-17T11:00:00.000Z']);
});

test('should_leave_no_trace_when_it_goes_back_to_not_contacted_without_a_note', () => {
  const db = base();
  desierta(db, 'p-1');
  apuntar(db, 'p-1|', 'contactado');

  apuntar(db, 'p-1|', 'sin_contactar');

  assert.deepEqual(fila(db, 'p-1|').seguimiento, { estado: 'sin_contactar', nota: '', quien: null, cuando: null });
  apuntar(db, 'p-1|', 'sin_contactar', 'Llamar el lunes');
  assert.equal(fila(db, 'p-1|').seguimiento.nota, 'Llamar el lunes', 'una nota sin contactar también vale');
});

test('should_track_each_lot_on_its_own', () => {
  const db = base();
  const lotes = ['1', '2'].map((id) => ({ id, nombre: `Lote ${id}`, presupuesto_sin_iva: 10_000, cpvs: [] }));
  desierta(db, 'p-1', { lotes });

  apuntar(db, 'p-1|1', 'contactado');

  assert.equal(fila(db, 'p-1|1').seguimiento.estado, 'contactado');
  assert.equal(fila(db, 'p-1|2').seguimiento.estado, 'sin_contactar');
});

test('should_not_overwrite_what_someone_else_wrote_in_the_meantime', () => {
  // Arrange: las dos personas la vieron sin contactar
  const db = base();
  desierta(db, 'p-1');
  const cambio = CambioContacto.parse({ licitacion_id: 'p-1', lote: '', estado: 'contactado', nota: 'B', visto: null });
  apuntar(db, 'p-1|', 'respondio', 'A');

  // Act
  const segundo = guardarContacto(db, cambio, PERSONA_B, AHORA + HORA);

  // Assert
  assert.equal(segundo.error?.code, 'conflicto');
  assert.match(segundo.error!.message, /Persona A/);
  assert.deepEqual([fila(db, 'p-1|').seguimiento.estado, fila(db, 'p-1|').seguimiento.nota], ['respondio', 'A']);
});

test('should_only_track_what_is_in_the_deserted_list', () => {
  const db = base();
  guardarLicitacion(db, licitacionSintetica({ id: 'p-1', organo: ORGANO }));
  const cambio = CambioContacto.parse({ licitacion_id: 'p-1', estado: 'contactado', visto: null });

  assert.equal(guardarContacto(db, cambio, PERSONA_A, AHORA).error?.code, 'not_found');
});

test('should_reject_an_unknown_state_a_long_note_and_extra_fields', () => {
  const bueno = { licitacion_id: 'p-1', lote: '', estado: 'contactado', nota: 'x'.repeat(280), visto: null };
  assert.equal(CambioContacto.safeParse(bueno).success, true);
  for (const malo of [
    { ...bueno, estado: 'adjudicada' },
    { ...bueno, nota: 'x'.repeat(281) },
    { ...bueno, quien: 'Otra persona' },
    { ...bueno, licitacion_id: '../x' },
    { ...bueno, visto: undefined },
  ])
    assert.equal(CambioContacto.safeParse(malo).success, false, JSON.stringify(malo).slice(0, 120));
});

test('should_filter_by_how_the_contact_goes_and_count_what_is_left', () => {
  // Arrange
  const db = base();
  for (const n of [1, 2, 3, 4]) desierta(db, `p-${n}`);
  apuntar(db, 'p-1|', 'contactado');
  apuntar(db, 'p-2|', 'descartada');
  apuntar(db, 'p-3|', 'sin_contactar', 'Llamar el lunes');

  // Act y Assert
  assert.deepEqual(ids(lista(db, { contacto: 'sin_contactar' })), ['p-3|', 'p-4|']);
  assert.deepEqual(ids(lista(db, { contacto: 'contactado,descartada' })), ['p-1|', 'p-2|']);
  assert.equal(lista(db, { contacto: 'sin_contactar', limite: '1' }).total, 2);
  assert.equal(lista(db).total, 4, 'sin pedirlo, no filtra');
  assert.equal(FiltroDesiertas.safeParse({ contacto: 'ganada' }).success, false);
});

test('should_warn_when_the_organ_was_already_contacted_for_another_one', () => {
  // Arrange: del mismo órgano se contactó dos veces; la última, por la p-2
  const db = base();
  for (const n of [1, 2, 3]) desierta(db, `p-${n}`, { titulo: `Contrato ${n}` });
  desierta(db, 'p-9', { organo: OTRO });
  apuntar(db, 'p-1|', 'contactado');
  apuntar(db, 'p-2|', 'respondio', 'Una nota', { quien: PERSONA_B, ms: AHORA + HORA });

  // Act y Assert
  assert.deepEqual(fila(db, 'p-3|').ya_contactado, {
    licitacion_id: 'p-2',
    lote: '',
    titulo_corto: 'Contrato 2',
    organo: 'Cabildo de Isla Ejemplo',
    estado: 'respondio',
    quien: 'Persona B',
    cuando: '2026-12-17T11:00:00.000Z',
  });
  assert.equal(fila(db, 'p-2|').ya_contactado?.licitacion_id, 'p-1', 'por otra, no por ella misma');
  assert.equal(fila(db, 'p-9|').ya_contactado, null, 'es otro órgano');
});

test('should_keep_warning_when_the_contacted_one_is_discarded_afterwards', () => {
  // Arrange: la persona A escribió; la B la descarta al día siguiente
  const db = base();
  for (const n of [1, 2]) desierta(db, `p-${n}`);
  apuntar(db, 'p-1|', 'contactado');

  // Act
  apuntar(db, 'p-1|', 'descartada', 'No la sacan', { quien: PERSONA_B, ms: AHORA + 24 * HORA });

  // Assert: quién le escribió y cuándo, no quién la descartó
  const aviso = fila(db, 'p-2|').ya_contactado;
  assert.deepEqual(
    [aviso?.estado, aviso?.quien, aviso?.cuando],
    ['descartada', 'Persona A', '2026-12-17T10:00:00.000Z'],
  );
  assert.equal(fila(db, 'p-1|').seguimiento.quien, 'Persona B');
});

test('should_stop_warning_when_it_was_not_contacted_after_all', () => {
  const db = base();
  for (const n of [1, 2]) desierta(db, `p-${n}`);
  apuntar(db, 'p-1|', 'contactado');

  apuntar(db, 'p-1|', 'sin_contactar', 'Lo marqué por error');

  assert.equal(fila(db, 'p-2|').ya_contactado, null);
});

test('should_say_which_lot_of_the_same_contract_was_contacted', () => {
  const db = base();
  const lotes = ['1', '2'].map((id) => ({ id, nombre: `Lote ${id}`, presupuesto_sin_iva: 10_000, cpvs: [] }));
  desierta(db, 'p-1', { lotes });

  apuntar(db, 'p-1|1', 'contactado');

  assert.deepEqual(
    [fila(db, 'p-1|2').ya_contactado?.licitacion_id, fila(db, 'p-1|2').ya_contactado?.lote],
    ['p-1', '1'],
  );
  assert.equal(fila(db, 'p-1|1').ya_contactado, null, 'por otro lote, no por él mismo');
});

test('should_not_warn_between_organs_the_source_leaves_without_a_name', () => {
  // Arrange: sin nombre, la fuente catalana sigue diciendo de qué ámbito es, y lo comparten muchos
  const db = base();
  const organo = { nombre: 'Órgano sin nombre', nif: null, dir3: null, ciudad: null, superior: 'Administración local' };
  for (const n of [1, 2]) desierta(db, `p-${n}`, { organo });

  apuntar(db, 'p-1|', 'contactado');

  assert.equal(fila(db, 'p-2|').ya_contactado, null);
});

test('should_not_warn_when_nobody_wrote_to_the_organ', () => {
  const db = base();
  for (const n of [1, 2, 3]) desierta(db, `p-${n}`);
  apuntar(db, 'p-1|', 'descartada');
  apuntar(db, 'p-2|', 'sin_contactar', 'Llamar el lunes');

  assert.equal(fila(db, 'p-3|').ya_contactado, null);
});

test('should_tell_organs_without_nif_apart_by_the_council_they_depend_on', () => {
  // Arrange
  const db = base();
  const area = (pueblo: string) => ({
    ...{ nombre: 'Área de Cultura', nif: null, dir3: null, ciudad: null, superior: `Ayuntamiento de ${pueblo}` },
  });
  desierta(db, 'p-1', { organo: area('Villaverde') });
  desierta(db, 'p-2', { organo: area('Villaverde') });
  desierta(db, 'p-3', { organo: area('Villanorte') });
  apuntar(db, 'p-1|', 'contactado');

  // Act y Assert
  assert.equal(fila(db, 'p-2|').ya_contactado?.licitacion_id, 'p-1');
  assert.equal(fila(db, 'p-3|').ya_contactado, null);
});

test('should_not_let_the_contact_reach_hermes_nor_the_summary_by_mail', () => {
  // Arrange
  const db = base();
  desierta(db, 'p-1');
  apuntar(db, 'p-1|', 'respondio', 'Nota reservada de prueba');
  const secreto = /reservada|respondio|Persona A|seguimiento|contactado/;

  // Act: la ficha que lee Hermes, las filas del resumen y los eventos, que Hermes también puede leer
  const delDetalle = detalle(db, 'p-1', new Date(AHORA), null).data!;
  const agente = JSON.stringify(detalleParaAgente(delDetalle, null, 'Europe/Madrid'));
  const resumen = JSON.stringify(
    desiertasQuePasan(db, { ...FILTROS_INICIALES, cpv_prefijos: [], palabras: [] }, { ahoraMs: AHORA }),
  );
  const eventos = JSON.stringify(db.prepare('SELECT tipo, recurso, datos FROM eventos').all());

  // Assert
  assert.match(resumen, /p-1/);
  assert.match(eventos, /p-1/, 'avisa a las demás pestañas de que algo ha cambiado');
  for (const [donde, texto] of Object.entries({ agente, resumen, eventos })) assert.doesNotMatch(texto, secreto, donde);
});

test('should_ask_for_an_editor_to_write_and_let_a_reader_see', () => {
  assert.equal(rolNecesario('PUT', '/api/licitaciones/desiertas/contacto'), 'editor');
  for (const ruta of ['desiertas', 'desiertas/contacto'])
    assert.equal(rolNecesario('GET', `/api/licitaciones/${ruta}`), 'lector', ruta);
});

describe('/api/licitaciones/desiertas/contacto', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desiertas-contacto-ruta-'));
  process.env.PLATAFORMA_DATA_DIR = path.join(dir, 'datos');
  process.env.LICITACIONES_ACTIVO = '0';
  process.env.NODE_ENV = 'test';
  let url = '';
  let cerrar: () => void = () => undefined;

  before(async () => {
    const express = (await import('express')).default;
    const { iniciarNucleo, cerrarNucleo } = await import('../../src/nucleo/contexto.js');
    const { dbLicitaciones, cerrarDbLicitaciones } = await import('../../src/dominios/licitaciones/db.js');
    const { rutasLicitaciones } = await import('../../src/dominios/licitaciones/rutas.js');
    iniciarNucleo();
    const ayer = new Date(Date.now() - 24 * HORA).toISOString().slice(0, 10);
    const resultados = [resultadoSintetico({ codigo: '3', fecha: ayer, ofertas: 0, adjudicatario_nif: null })];
    for (const id of ['p-1', 'p-3'])
      guardarLicitacion(dbLicitaciones(), licitacionSintetica({ id, organo: ORGANO, resultados }));
    const app = express();
    app.use(express.json(), comoPersona);
    app.use('/api/licitaciones', rutasLicitaciones());
    const server = escucharLocal(http.createServer(app));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/licitaciones/desiertas/contacto`;
    cerrar = () => {
      server.close();
      cerrarDbLicitaciones();
      cerrarNucleo();
    };
  });
  after(() => {
    cerrar();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const pone = (cuerpo: object, quien = {}) =>
    fetch(url, {
      ...{ method: 'PUT', body: JSON.stringify(cuerpo) },
      headers: { 'Content-Type': 'application/json', ...quien },
    });

  test('should_save_it_and_say_what_is_wrong_otherwise', async () => {
    const bueno = { licitacion_id: 'p-1', lote: '', estado: 'contactado', nota: '', visto: null };

    assert.equal((await pone({ ...bueno, estado: 'x' })).status, 400);
    const guardado = await pone(bueno);
    assert.equal(guardado.status, 200);
    assert.equal(((await guardado.json()) as { estado: string }).estado, 'contactado');
    assert.equal((await pone(bueno)).status, 409, 'ya no está como la vio');
    assert.equal((await pone({ ...bueno, licitacion_id: 'p-2' })).status, 404);
  });

  test('should_say_how_it_is_now_and_who_wrote_it', async () => {
    // Arrange
    const { nucleo } = await import('../../src/nucleo/contexto.js');
    conPersonas(nucleo().db);
    const ahora = async (q: string) => {
      const r = await fetch(`${url}?${q}`);
      return { status: r.status, cuerpo: (await r.json()) as Record<string, unknown> };
    };
    assert.equal((await ahora('licitacion_id=p-3')).cuerpo.estado, 'sin_contactar');

    // Act
    const cambio = { licitacion_id: 'p-3', lote: '', estado: 'respondio', nota: 'En enero', visto: null };
    await pone(cambio, de('Persona A', 'editor'));

    // Assert
    const { cuerpo } = await ahora('licitacion_id=p-3&lote=');
    assert.deepEqual([cuerpo.estado, cuerpo.nota, cuerpo.quien], ['respondio', 'En enero', 'Persona A']);
    assert.equal((await ahora('licitacion_id=../x')).status, 400);
  });
});
