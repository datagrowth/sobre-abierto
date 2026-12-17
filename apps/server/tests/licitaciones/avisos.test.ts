// Avisos por email: el resumen sin importes ni nombres de personas de fuera, que llega exactamente a los
// marcados los días y la hora elegidos, una vez cada día, y cuenta desde el último que le llegó a alguien;
// el plazo a 48 h con algo que impide (CASO_E); la resolución de una presentada; las búsquedas guardadas; y las
// caducidades de la carpeta Empresa sin los CV.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { licitacion } from '../helpers/sinteticas.js';
import { licitacionSintetica, resultadoSintetico } from '../helpers/licitacion.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'avisos-'));
for (const d of ['salidas', 'conocimiento', '.agentes']) fs.mkdirSync(path.join(tmp, d), { recursive: true });
process.env.PLATAFORMA_DATA_DIR = path.join(tmp, 'datos');
process.env.AGENTES_DIR = path.join(tmp, '.agentes');
process.env.SALIDAS_DIR = path.join(tmp, 'salidas');
process.env.VAULT_PATH = path.join(tmp, 'conocimiento');
process.env.LICITACIONES_ACTIVO = '0';
process.env.LIBREOFFICE_ACTIVO = '0';
process.env.HERMES_VAULT_CONFIG_PATH = path.join(tmp, '__no_config__.json');
process.env.BIBLIOTECA_INDEX_DIR = path.join(tmp, 'index');
process.env.HOME = tmp;
process.env.NODE_ENV = 'test';
process.env.APP_URL = 'https://hermes.ejemplo.es';

const { iniciarNucleo, cerrarNucleo, nucleo } = await import('../../src/nucleo/contexto.js');
const { dbLicitaciones, cerrarDbLicitaciones } = await import('../../src/dominios/licitaciones/db.js');
const { guardarLicitacion } = await import('../../src/dominios/licitaciones/store.js');
const { usarEnvioDePrueba } = await import('../../src/nucleo/correo.js');
const { montarCorreo } = await import('../../src/nucleo/correoPlantillas.js');
const avisos = await import('../../src/nucleo/avisos.js');
const { avisarCaducidades } = await import('../../src/nucleo/avisosEmpresa.js');
const { guardarPreferencias } = await import('../../src/nucleo/avisosPersona.js');
const { crearUsuario } = await import('../../src/nucleo/usuarios.js');
const { guardarPerfilEmpresa } = await import('../../src/nucleo/empresa.js');
const { abrirNucleo } = await import('../../src/nucleo/db.js');
const lic = await import('../../src/dominios/licitaciones/avisos.js');
const { guardarBusqueda, busquedasDe } = await import('../../src/dominios/licitaciones/busquedasGuardadas.js');
const { seguirDesierta, vueltaDesiertas } = await import('../../src/dominios/licitaciones/desiertas/seguimiento.js');
const { leerFixtureComprobaciones, sembrarFixture } = await import('../helpers/comprobacionesFixtures.js');
type Correo = import('../../src/nucleo/correo.js').Correo;

iniciarNucleo();
const db = dbLicitaciones();
const dbN = nucleo().db;
after(() => {
  usarEnvioDePrueba(null);
  cerrarDbLicitaciones();
  cerrarNucleo();
  fs.rmSync(tmp, { recursive: true, force: true });
});

let enviados: Correo[] = [];
beforeEach(() => {
  enviados = [];
  usarEnvioDePrueba(async (c) => {
    enviados.push(c);
    return { data: { id: String(enviados.length) }, error: null };
  });
});

// Lunes 26 de octubre de 2026 a las 9:00 en Canarias (invierno: UTC).
const LUNES = Date.parse('2026-10-26T09:00:00Z');
const ts = (ms: number) => new Date(ms).toISOString();
const ELISA = (
  await crearUsuario(dbN, {
    email: 'elisa@example.com',
    nombre: 'Elisa Editora',
    rol: 'editor',
    contrasena: 'temporal-de-doce',
  })
).data!;
const LUIS = (
  await crearUsuario(dbN, {
    email: 'luis@example.com',
    nombre: 'Luis Lector',
    rol: 'lector',
    contrasena: 'temporal-de-doce',
  })
).data!;
lic.registrarAvisosLicitaciones(() => ({ db, dbNucleo: dbN }));

function nueva(id: string, titulo: string, llegada: number, presupuesto = 48_000) {
  const l = licitacion({ titulo, publicada: '2026-10-20', limite: '2026-11-20T14:00:00', presupuesto });
  guardarLicitacion(db, { ...l, id, atom_id: `atom-${id}` });
  db.prepare(
    "INSERT INTO oportunidades (licitacion_id, estado, veredicto_ia, creada_en, actualizada_en) VALUES (?, 'nueva', 'interesa', ?, ?)",
  ).run(id, ts(llegada), ts(llegada));
}

test('should_leave_amounts_and_outside_people_out_of_the_summary', () => {
  // Arrange: dos nuevas con importe, una presentada que ganó una persona física, un competidor
  // seguido que es empresa y otro que es una persona.
  nueva('p-90001', 'Formación en inteligencia artificial generativa', LUNES - 2 * 86_400_000, 48_250);
  nueva('p-90002', 'Cuadros de mando de movilidad', LUNES - 3 * 86_400_000, 120_000);
  const p = licitacion({
    titulo: 'Talleres de competencias digitales',
    publicada: '2026-08-01',
    ganadores: [{ nif: '12345678Z', nombre: 'Juan Autónomo Pérez', importe: 30_000, ofertas: 3 }],
  });
  guardarLicitacion(db, { ...p, id: 'p-90003', atom_id: 'atom-90003' });
  db.prepare(
    "INSERT INTO propuestas (licitacion_id, lote, presentada_en, importe_ofertado, resultado, importe_ganador, resuelta_en, creada_en, actualizada_en) VALUES ('p-90003', '', '2026-09-01', 31000, 'perdida', 30000, ?, ?, ?)",
  ).run(ts(LUNES - 86_400_000), ts(LUNES), ts(LUNES));
  for (const [nif, nombre, id] of [
    ['B87654321', 'Formadora Canaria SL', 'p-90004'],
    ['87654321X', 'María Competidora López', 'p-90005'],
  ] as const) {
    const g = licitacion({
      titulo: `Servicio ganado por ${id}`,
      publicada: '2026-10-01',
      ganadores: [{ nif, nombre, importe: 9_999, ofertas: 2 }],
    });
    guardarLicitacion(db, {
      ...g,
      id,
      atom_id: `atom-${id}`,
      resultados: g.resultados.map((r) => ({ ...r, fecha: '2026-10-22' })),
    });
    db.prepare("INSERT INTO seguidos (tipo, nif, creado_en, actualizado_en) VALUES ('competidor', ?, ?, ?)").run(
      nif,
      ts(LUNES),
      ts(LUNES),
    );
  }
  // Act
  const { html, texto } = montarCorreo(avisos.montarResumen(dbN, LUNES), 'https://hermes.ejemplo.es');
  // Assert
  for (const t of [html, texto]) {
    assert.doesNotMatch(t, /€|48[.,]?250|120[.,]?000|31[.,]?000|9[.,]?999/, 'ningún importe');
    assert.doesNotMatch(t, /Juan Autónomo|María Competidora/, 'ninguna persona de fuera del equipo');
  }
  assert.match(texto, /Formación en inteligencia artificial generativa/);
  assert.match(
    texto,
    /Las 5 nuevas que cierran antes/,
    'sin calibración que lo avale, el resumen no ordena por encaje',
  );
  assert.match(texto, /Perdida: Talleres de competencias digitales/);
  assert.match(texto, /Formadora Canaria SL ganó/, 'el competidor que seguimos, si es una empresa');
});

test('should_send_the_summary_exactly_to_the_marked_people_on_the_chosen_day_and_hour_once', async () => {
  // El día y la hora van en la zona de la empresa: con el perfil en Canarias, las 8:00 de allí.
  assert.equal(
    guardarPerfilEmpresa(dbN, { nif: 'B00123455', nombre: 'Analítica Ejemplo, S.L.', zona_horaria: 'Atlantic/Canary' })
      .error,
    null,
  );
  avisos.guardarConfigResumen(dbN, {
    destinatarios: [ELISA.id],
    dias: [1],
    hora: 8,
    secciones: { plazos: true, nuevas: true, novedades: false, lecciones: true },
  });
  assert.equal(await avisos.resumenSiToca(dbN, LUNES - 2 * 3_600_000), null, 'a las 7:00 aún no');
  const r = await avisos.resumenSiToca(dbN, LUNES);
  assert.deepEqual([r?.estado, r?.enviados], ['enviado', 1]);
  assert.deepEqual(
    enviados.map((c) => c.para),
    ['elisa@example.com'],
  );
  assert.doesNotMatch(enviados[0]!.texto, /Novedades/, 'sin la sección que se apagó');
  assert.equal((await avisos.resumenSiToca(dbN, LUNES + 3_600_000))?.estado, 'repetido', 'una vez por semana');
  assert.equal(await avisos.resumenSiToca(dbN, LUNES + 86_400_000), null, 'el martes no toca');
});

test('should_warn_48_hours_before_a_deadline_with_something_that_blocks_saying_what_without_amounts', async () => {
  // Arrange: CASO_E tal como estaba el 13/10 a las 20:34, con el plazo el 14 a las 8:00 y el precio sin decidir.
  const casoE = leerFixtureComprobaciones('casoE');
  sembrarFixture(db, dbN, casoE);
  const ahora = Date.parse(casoE.ahora);
  // Act
  await lic.avisarPlazos(db, dbN, ahora);
  await lic.avisarPlazos(db, dbN, ahora + 60_000);
  // Assert
  assert.deepEqual(
    enviados.map((c) => c.para).sort(),
    ['elisa@example.com', 'luis@example.com'],
    'a quien lo tiene activado, una vez',
  );
  assert.match(
    enviados[0]!.texto,
    /Cierra el 14\/10\/2027 a las 08:00 hora peninsular\. /,
    'el perfil del caso no está en Canarias: sin segunda hora',
  );
  assert.match(enviados[0]!.texto, /el precio sin decidir y \d+ cosas que impiden presentar/);
  assert.doesNotMatch(enviados[0]!.texto, /€/);
});

test('should_build_the_summary_only_when_it_is_going_to_be_sent', async () => {
  // Arrange: el martes siguiente, con un dominio que cuenta cuántas veces se monta el resumen.
  let montados = 0;
  avisos.registrarResumen('contador', () => {
    montados += 1;
    return [];
  });
  const MARTES = LUNES + 8 * 86_400_000;
  avisos.guardarConfigResumen(dbN, { destinatarios: [], dias: [2], hora: 8, secciones: {} });
  // Act + Assert
  assert.equal((await avisos.resumenSiToca(dbN, MARTES))?.estado, 'sin_destinatarios');
  assert.equal(montados, 0, 'a nadie: no se monta');
  avisos.guardarConfigResumen(dbN, { destinatarios: [ELISA.id], dias: [2], hora: 8, secciones: {} });
  for (let m = 0; m < 5; m += 1) await avisos.resumenSiToca(dbN, MARTES + m * 60_000);
  assert.equal(montados, 1, 'una vez enviado, las vueltas siguientes no lo montan');
  avisos.registrarResumen('contador', () => []);
});

test('should_not_rebuild_the_comprobaciones_every_minute_when_nothing_is_missing', async () => {
  // Arrange: una oferta que cierra mañana; sus comprobaciones, primero sin nada que falte y luego con el precio.
  const l = licitacion({
    titulo: 'Analítica de datos para el cabildo',
    publicada: '2026-10-01',
    limite: '2026-10-27T10:00:00',
  });
  guardarLicitacion(db, { ...l, id: 'p-90100', atom_id: 'atom-90100' });
  db.prepare(
    "INSERT INTO oportunidades (licitacion_id, estado, creada_en, actualizada_en) VALUES ('p-90100', 'en_preparacion', ?, ?)",
  ).run(ts(LUNES), ts(LUNES));
  let bloqueos: unknown[] = [];
  let mirada = 0;
  const comprobaciones = (() => {
    mirada += 1;
    return { data: { bloqueos }, error: null };
  }) as unknown as import('../../src/dominios/licitaciones/avisos.js').ComprobacionesDe;
  // Act + Assert
  for (let m = 0; m < 10; m += 1) await lic.avisarPlazos(db, dbN, LUNES + m * 60_000, comprobaciones);
  assert.equal(mirada, 1, 'diez vueltas en diez minutos, una sola lectura de las comprobaciones');
  bloqueos = [{ categoria: 'precio', gravedad: 'impide', estado: 'abierto' }];
  await lic.avisarPlazos(db, dbN, LUNES + 15 * 60_000, comprobaciones);
  assert.equal(mirada, 2, 'pasado el rato se vuelve a mirar');
  assert.match(enviados[0]!.asunto, /«Analítica de datos para el cabildo» cierra en menos de 48 h/);
  await lic.avisarPlazos(db, dbN, LUNES + 16 * 60_000, comprobaciones);
  assert.equal(mirada, 2, 'y avisada, no se mira más');
  db.prepare("UPDATE oportunidades SET estado = 'descartada' WHERE licitacion_id = 'p-90100'").run();
});

test('should_tell_who_wants_it_when_placsp_resolves_one_of_ours', async () => {
  guardarPreferencias(dbN, LUIS.id, { resoluciones: false });
  await lic.avisarResolucion(db, dbN, { id: 'p-90003', propuesta: 1, resultado: 'perdida' });
  assert.deepEqual(
    enviados.map((c) => c.para),
    ['elisa@example.com'],
  );
  assert.match(enviados[0]!.asunto, /perdida «Talleres de competencias digitales»/);
  assert.match(enviados[0]!.html, /https:\/\/hermes\.ejemplo\.es\/#\/licitacion\/p-90003/);
});

test('should_send_each_person_the_new_ones_of_their_daily_searches_once_a_day', async () => {
  // Arrange: la búsqueda de Elisa, guardada antes de que llegaran las dos de formación.
  const b = guardarBusqueda(db, ELISA.id, {
    nombre: 'Formación',
    consulta: { texto: 'formación' },
    frecuencia: 'diaria',
  }).data!;
  db.prepare('UPDATE busquedas_guardadas SET avisada_hasta = ? WHERE id = ?').run(ts(LUNES - 10 * 86_400_000), b.id);
  // Act
  await lic.avisarBusquedas(db, dbN, LUNES);
  await lic.avisarBusquedas(db, dbN, LUNES + 60_000);
  // Assert
  assert.deepEqual(
    enviados.map((c) => c.para),
    ['elisa@example.com'],
  );
  assert.match(enviados[0]!.texto, /== Formación · 1 nueva ==/);
  assert.match(enviados[0]!.texto, /Formación en inteligencia artificial generativa/);
  assert.ok((busquedasDe(db, ELISA.id)[0]!.avisada_hasta ?? '') >= ts(LUNES), 'la siguiente vez, solo lo de después');
});

test('should_warn_of_company_documents_about_to_expire_but_not_of_cvs', async () => {
  guardarPreferencias(dbN, ELISA.id, { caducidades: true });
  const ins = dbN.prepare(
    'INSERT INTO empresa_documentos (tipo, nombre, ruta, caduca_en, actualizado_en) VALUES (?, ?, ?, ?, ?)',
  );
  ins.run('certificado', 'Certificado de estar al corriente con la AEAT', 'Empresa/aeat.pdf', '2026-11-05', ts(LUNES));
  ins.run('cv', 'CV de una persona', 'Colaboradores/cv.pdf', '2026-11-05', ts(LUNES));
  await avisarCaducidades(dbN, LUNES);
  await avisarCaducidades(dbN, LUNES + 60_000);
  assert.equal(enviados.length, 1);
  assert.match(enviados[0]!.texto, /Certificado de estar al corriente con la AEAT/);
  assert.doesNotMatch(enviados[0]!.texto, /CV de una persona/);
});

test('should_sum_up_what_is_missing_without_titles_or_figures', () => {
  const b = (categoria: string, gravedad: string, estado = 'abierto') =>
    ({ categoria, gravedad, estado }) as Parameters<typeof lic.queFalta>[0][number];
  assert.equal(
    lic.queFalta([b('precio', 'impide'), b('documentos', 'impide'), b('elegibilidad', 'impide'), b('fugas', 'riesgo')]),
    'el precio sin decidir y 2 cosas que impiden presentar (documentos, elegibilidad)',
  );
  assert.equal(lic.queFalta([b('documentos', 'impide', 'resuelto')]), null, 'lo resuelto no cuenta');
  assert.equal(lic.queFalta([b('empresa', 'impide')]), '1 cosa que impide presentar (datos de la empresa)');
});

// ─── Días del resumen y qué periodo cuenta ───────────────────────────────────

const DIA_MS = 86_400_000;
const configurar = (dias: number[]) =>
  avisos.guardarConfigResumen(dbN, { destinatarios: [ELISA.id], dias, hora: 8, secciones: {} });
// El tipo guardado sigue siendo `resumen_semanal`: es el de las filas que ya había.
const olvidarResumenes = () => dbN.prepare("DELETE FROM avisos_enviados WHERE tipo = 'resumen_semanal'").run();
const apuntarResumen = (clave: string, ms: number) =>
  dbN
    .prepare(
      "INSERT INTO avisos_enviados (clave, tipo, destinatarios, estado, en) VALUES (?, 'resumen_semanal', 1, 'enviado', ?)",
    )
    .run(clave, ts(ms));

test('should_send_the_summary_once_on_each_marked_day', async () => {
  olvidarResumenes();
  configurar([1, 3]);
  const D = LUNES + 14 * DIA_MS; // lunes 9 de noviembre
  const estados: (string | null)[] = [];
  for (const ms of [D, D + 3_600_000, D + DIA_MS, D + 2 * DIA_MS])
    estados.push((await avisos.resumenSiToca(dbN, ms))?.estado ?? null);
  assert.deepEqual(estados, ['enviado', 'repetido', null, 'enviado'], 'lunes y miércoles, una vez cada uno');
  assert.equal(enviados[0]!.asunto, 'Hermes: tu resumen del 09/11/2026');
});

test('should_cover_from_the_last_summary_sent_and_seven_days_at_most', async () => {
  olvidarResumenes();
  configurar([1, 2, 3, 4, 5, 6, 7]);
  const D = LUNES + 28 * DIA_MS;
  const desde: string[] = [];
  avisos.registrarResumen('espia', (d) => {
    desde.push(ts(d));
    return [];
  });
  const sale = async (dias: number) => (await avisos.resumenSiToca(dbN, D + dias * DIA_MS))?.estado;
  await sale(0);
  await sale(1);
  usarEnvioDePrueba(async () => ({ data: null, error: { code: 'smtp', message: 'sin conexión' } }));
  assert.equal(await sale(2), 'fallo');
  usarEnvioDePrueba(async () => ({ data: { id: '1' }, error: null }));
  await sale(3);
  await sale(13);
  avisos.registrarResumen('espia', () => []);
  assert.deepEqual(
    desde,
    [-7, 0, 1, 1, 6].map((dias) => ts(D + dias * DIA_MS)),
    'el que sigue a un fallo recoge lo suyo, y nunca más de 7 días',
  );
});

test('should_not_send_it_again_the_day_the_weekly_one_already_went_out', async () => {
  olvidarResumenes();
  configurar([1]);
  const D = LUNES + 21 * DIA_MS;
  apuntarResumen('resumen:2026-W47', D - 3_600_000); // la clave de la versión anterior
  assert.equal((await avisos.resumenSiToca(dbN, D))?.estado, 'repetido');
  assert.equal((await avisos.resumenSiToca(dbN, D + 7 * DIA_MS))?.estado, 'enviado', 'el lunes siguiente, sí');
});

test('should_reject_a_summary_without_days', () => {
  const base = { destinatarios: [], hora: 8, secciones: {} };
  for (const malo of [
    { ...base, dias: [] },
    { ...base, dias: [8] },
    { ...base, dia: 1 },
  ])
    assert.equal(avisos.guardarConfigResumen(dbN, malo).error?.code, 'invalid_input', JSON.stringify(malo));
  assert.deepEqual(avisos.guardarConfigResumen(dbN, { ...base, dias: [3, 1, 3] }).data?.dias, [1, 3]);
  assert.deepEqual(avisos.configResumen(dbN).dias, [1, 3], 'se guarda sin repetir y en orden');
});

test('should_keep_the_day_of_a_database_from_before_the_days', () => {
  const dir = path.join(tmp, 'antigua');
  const antes = abrirNucleo(dir);
  antes
    .prepare(
      "INSERT INTO avisos_config (id, destinatarios, dia, hora, secciones, actualizado_en) VALUES (1, '[]', 5, 9, '{}', ?)",
    )
    .run(ts(LUNES));
  antes.exec('ALTER TABLE avisos_config DROP COLUMN dias');
  antes.close();
  const despues = abrirNucleo(dir);
  const cfg = avisos.configResumen(despues);
  despues.close();
  assert.deepEqual([cfg.dias, cfg.hora], [[5], 9]);
});

test('should_name_the_days_of_the_summary', () => {
  assert.equal(avisos.textoDias([1, 2, 3, 4, 5, 6, 7]), 'todos los días');
  assert.equal(avisos.textoDias([1, 3, 5]), 'los lunes, miércoles y viernes');
  assert.equal(avisos.textoDias([6, 7]), 'los sábados y domingos');
  assert.equal(avisos.textoDias([4]), 'los jueves');
});

test('should_send_the_weekly_searches_on_the_first_marked_day', async () => {
  // Arrange: una búsqueda semanal de Elisa y los días martes y jueves.
  guardarBusqueda(db, ELISA.id, { nombre: 'Cartografía', consulta: { texto: 'cartografía' }, frecuencia: 'semanal' });
  db.prepare("UPDATE busquedas_guardadas SET avisada_hasta = ? WHERE nombre = 'Cartografía'").run(ts(LUNES));
  configurar([2, 4]);
  const MARTES = LUNES + 8 * DIA_MS;
  const delasSemanal = () => enviados.filter((c) => /Cartografía/.test(c.texto)).length;
  // Act + Assert: el primer día marcado no hay nada, la novedad llega antes del segundo y ese día no sale.
  await lic.avisarBusquedas(db, dbN, MARTES);
  assert.equal(delasSemanal(), 0, 'el primer día marcado, sin novedad, no sale nada');
  nueva('p-90201', 'Cartografía digital del litoral', MARTES + DIA_MS - 3_600_000);
  await lic.avisarBusquedas(db, dbN, MARTES + 2 * DIA_MS);
  assert.equal(delasSemanal(), 0, 'el segundo día marcado, el jueves, no es el de las semanales');
  // La semana siguiente nadie mira el martes (la clave de la semana lo frenaría todo el jueves si se hubiera mirado).
  await lic.avisarBusquedas(db, dbN, MARTES + 9 * DIA_MS);
  assert.equal(delasSemanal(), 0, 'sin mirar el primer día marcado, el segundo tampoco las manda');
  await lic.avisarBusquedas(db, dbN, MARTES + 14 * DIA_MS);
  assert.equal(delasSemanal(), 1, 'el primer día marcado de la semana siguiente, sí');
});

test('should_use_the_day_alone_when_the_saved_days_do_not_start_with_it', () => {
  // La versión anterior solo conoce `dia`: si lo cambió tras volver atrás, `dias` ya no vale.
  dbN.prepare("UPDATE avisos_config SET dia = 5, dias = '[1,3]' WHERE id = 1").run();
  assert.deepEqual(avisos.configResumen(dbN).dias, [5]);
  dbN.prepare("UPDATE avisos_config SET dias = '[5,7]' WHERE id = 1").run();
  assert.deepEqual(avisos.configResumen(dbN).dias, [5, 7], 'si empieza por él, valen los dos');
});

// ─── Desde cuándo se conoce cada cosa y «Solo precio» ────────────────────────

test('should_tell_followed_awards_and_publications_since_they_are_known', () => {
  // Arrange: el resumen anterior salió un día antes, y se sigue a un competidor (empresa) y a un órgano.
  const D = Date.parse('2026-12-07T09:00:00Z');
  olvidarResumenes();
  configurar([1]);
  apuntarResumen('resumen:2026-12-06', D - DIA_MS);
  dbN.prepare('UPDATE avisos_config SET secciones = \'{"plazos":false,"nuevas":false,"lecciones":false}\'').run();
  db.prepare('UPDATE adjudicaciones SET vista_en = NULL').run();
  const COMPETIDOR = 'B00765438';
  const ORGANO = 'Q0000001H';
  for (const [tipo, nif] of [
    ['competidor', COMPETIDOR],
    ['organismo', ORGANO],
  ])
    db.prepare('INSERT OR IGNORE INTO seguidos (tipo, nif, creado_en, actualizado_en) VALUES (?, ?, ?, ?)').run(
      tipo,
      nif,
      ts(D),
      ts(D),
    );
  const adjudicacion = (id: string, titulo: string, fecha: string, vista: number | null) => {
    guardarLicitacion(
      db,
      licitacionSintetica({
        id,
        titulo,
        resultados: [resultadoSintetico({ lote: null, codigo: '8', fecha, adjudicatario_nif: COMPETIDOR })],
      }),
    );
    db.prepare('UPDATE adjudicaciones SET vista_en = ? WHERE licitacion_id = ?').run(
      vista === null ? null : ts(vista),
      id,
    );
  };
  const anuncio = (id: string, titulo: string, publicada: string, vista: number) => {
    guardarLicitacion(db, licitacionSintetica({ id, titulo, estado: 'PUB', publicada_en: publicada }));
    db.prepare('UPDATE licitaciones SET publicada_vista_en = ? WHERE id = ?').run(ts(vista), id);
  };
  adjudicacion('p-91001', 'Cartografía costera publicada tarde', '2026-11-20', D - 3_600_000);
  adjudicacion('p-91002', 'Cartografía urbana de ayer', '2026-12-05', D - 2 * DIA_MS);
  adjudicacion('p-91003', 'Cartografía rural de la versión anterior', '2026-12-07', null);
  anuncio('p-91004', 'Anuncio de caminos publicado tarde', '2026-12-02', D - 3_600_000);
  anuncio('p-91005', 'Anuncio de senderos de ayer', '2026-12-06', D - 2 * DIA_MS);
  // Act
  const { texto } = montarCorreo(avisos.montarResumen(dbN, D), 'https://hermes.ejemplo.es');
  // Assert
  assert.match(texto, /Sistemas Ejemplo SA ganó: Cartografía costera publicada tarde/, 'publicada con retraso');
  assert.doesNotMatch(texto, /Cartografía urbana de ayer/, 'ya salió');
  assert.match(texto, /Sistemas Ejemplo SA ganó: Cartografía rural de la versión anterior/, 'sin hora vista');
  assert.match(texto, /Cabildo publicó: Anuncio de caminos publicado tarde/);
  assert.doesNotMatch(texto, /Anuncio de senderos de ayer/);
  assert.equal(texto.match(/ ganó: | publicó: /g)?.length, 3, 'solo las tres que dicen sí');
});

test('should_list_the_new_ones_that_score_only_the_price', () => {
  // Arrange: dos nuevas de hace una hora, una de precio 100 y otra de 60 de precio y 40 de juicio de valor.
  olvidarResumenes();
  configurar([1]);
  apuntarResumen('resumen:anterior', LUNES - DIA_MS);
  dbN.prepare("UPDATE avisos_config SET secciones = '{}'").run();
  const criterio = (tipo: string, subtipo: string, descripcion: string, peso: number) => ({
    tipo,
    subtipo,
    descripcion,
    peso,
    nota: null,
    lote: null,
  });
  const conCriterios = (id: string, titulo: string, criterios: unknown[]) => {
    nueva(id, titulo, LUNES - 3_600_000, 48_250);
    db.prepare("UPDATE licitaciones SET datos = json_set(datos, '$.criterios', json(?)) WHERE id = ?").run(
      JSON.stringify(criterios),
      id,
    );
  };
  conCriterios('p-92001', 'Callejero digital de los municipios', [criterio('OBJ', '1', 'Precio', 100)]);
  conCriterios('p-92002', 'Atlas de movilidad con memoria', [
    criterio('OBJ', '1', 'Precio', 60),
    criterio('SUBJ', '99', 'Memoria técnica', 40),
  ]);
  // Act
  const { texto, html } = montarCorreo(avisos.montarResumen(dbN, LUNES), 'https://hermes.ejemplo.es');
  // Assert
  const seccion = texto.split(/^== /m).find((s) => s.startsWith('Solo precio')) ?? '';
  assert.match(seccion, /^Solo precio · 1 nueva ==/);
  assert.match(seccion, /Callejero digital de los municipios/);
  assert.doesNotMatch(seccion, /Atlas de movilidad con memoria/);
  assert.doesNotMatch(seccion, /€/);
  assert.ok(texto.indexOf('== Solo precio') > texto.indexOf('== Las 5 nuevas'), 'después de las nuevas');
  assert.ok(texto.indexOf('== Solo precio') < texto.indexOf('== Novedades'), 'antes de las novedades');
  assert.doesNotMatch(html, /€|48[.,]?250/);
});

test('should_cap_the_solo_precio_section_and_name_the_lots_that_score_only_the_price', () => {
  // Arrange: 11 nuevas solo precio de hace una hora; la primera lo es solo en el lote 2.
  db.prepare("UPDATE oportunidades SET estado = 'descartada' WHERE licitacion_id = 'p-92001'").run();
  olvidarResumenes();
  configurar([1]);
  apuntarResumen('resumen:anterior', LUNES - DIA_MS);
  dbN.prepare("UPDATE avisos_config SET secciones = '{}'").run();
  const deLote = (lote: string, tipo: string) => ({ tipo, subtipo: '1', descripcion: 'Precio', peso: 100, lote });
  for (let i = 0; i < 11; i += 1) {
    const id = `p-93${String(i).padStart(3, '0')}`;
    nueva(id, `Mapa temático número ${i}`, LUNES - 3_600_000);
    const criterios = i === 0 ? [deLote('1', 'SUBJ'), deLote('2', 'OBJ')] : [{ ...deLote('1', 'OBJ'), lote: null }];
    db.prepare(
      "UPDATE licitaciones SET presentacion_lotes = NULL, datos = json_set(datos, '$.criterios', json(?), '$.lotes', json(?)) WHERE id = ?",
    ).run(JSON.stringify(criterios), JSON.stringify(i === 0 ? [{ id: '1' }, { id: '2' }] : []), id);
  }
  // Act
  const { texto } = montarCorreo(avisos.montarResumen(dbN, LUNES), 'https://hermes.ejemplo.es');
  // Assert
  const seccion = texto.split(/^== /m).find((s) => s.startsWith('Solo precio')) ?? '';
  assert.match(seccion, /^Solo precio · 11 nuevas ==/);
  assert.equal(seccion.match(/^- Mapa temático/gm)?.length, 10, 'diez filas como mucho');
  assert.match(seccion, /^- y 1 más\n {2}https:\/\/hermes\.ejemplo\.es\/#\/oportunidades$/m);
  assert.match(seccion, /Mapa temático número 0 — .*Solo precio · lote 2/, 'el lote donde solo puntúa el precio');
});

test('should_say_something_when_nothing_is_new_since_the_last_summary', () => {
  const D = Date.parse('2027-06-01T09:00:00Z');
  olvidarResumenes();
  configurar([2]);
  apuntarResumen('resumen:anterior', D - DIA_MS);
  const { texto } = montarCorreo(avisos.montarResumen(dbN, D), 'https://hermes.ejemplo.es');
  assert.match(texto, /Ninguna oferta en preparación cierra en los próximos 7 días\./);
  assert.match(texto, /No ha entrado nada nuevo por revisar desde el último resumen\./);
  assert.match(texto, /== Solo precio ==\nNinguna nueva en la que solo puntúe el precio desde el último resumen\./);
  assert.match(texto, /== Desiertas ==\nNinguna desierta nueva de tu sector desde el último resumen\./);
  assert.match(texto, /== Novedades ==\nNi resoluciones ni novedades de lo que sigues desde el último resumen\./);
});

test('should_keep_the_solo_precio_section_on_for_a_summary_saved_before_it_existed', () => {
  dbN
    .prepare(
      'UPDATE avisos_config SET secciones = \'{"plazos":true,"nuevas":true,"novedades":true,"lecciones":false}\'',
    )
    .run();
  assert.deepEqual(avisos.configResumen(dbN).secciones, {
    plazos: true,
    nuevas: true,
    solo_precio: true,
    desiertas: true,
    novedades: true,
    lecciones: false,
  });
});

// ─── Huecos, fallos, vueltas solapadas y volver a la versión anterior ────────

// Desde cuándo cuenta el resumen que sale en cada momento, en orden.
async function periodos(momentos: number[]): Promise<string[]> {
  const desde: string[] = [];
  avisos.registrarResumen('espia', (d) => {
    desde.push(ts(d));
    return [];
  });
  for (const ms of momentos) await avisos.resumenSiToca(dbN, ms);
  avisos.registrarResumen('espia', () => []);
  return desde;
}

test('should_leave_no_gap_in_the_week_the_clocks_go_back', async () => {
  olvidarResumenes();
  configurar([1]);
  // Las 8:00 de Canarias: en verano, las 7:00 UTC; desde el domingo 25 de octubre, las 8:00 UTC.
  const antes = Date.parse('2026-10-19T07:00:00Z');
  const despues = Date.parse('2026-10-26T08:00:00Z');
  assert.deepEqual((await periodos([antes, despues]))[1], ts(antes), 'desde el anterior, aunque pasen 7 días y 1 hora');
});

test('should_leave_no_gap_when_the_summary_goes_out_later_than_the_previous_week', async () => {
  olvidarResumenes();
  configurar([1]);
  const D = LUNES + 35 * DIA_MS;
  const tarde = D + 7 * DIA_MS + 6 * 3_600_000;
  assert.equal((await periodos([D, tarde]))[1], ts(D), 'seis horas más tarde que el de la semana anterior');
  olvidarResumenes();
  configurar([1, 2]);
  assert.equal((await periodos([D, D + 8 * DIA_MS]))[1], ts(D + DIA_MS), 'con 8 días ya no: los 7 últimos');
});

test('should_move_the_period_on_when_the_summary_reaches_at_least_one_person', async () => {
  // Arrange: dos personas, y el buzón de una falla siempre.
  olvidarResumenes();
  avisos.guardarConfigResumen(dbN, {
    destinatarios: [ELISA.id, LUIS.id],
    dias: [1, 2, 3, 4, 5, 6, 7],
    hora: 8,
    secciones: {},
  });
  const D = LUNES + 42 * DIA_MS;
  const falla = (quien: (para: string) => boolean) =>
    usarEnvioDePrueba(async (c) =>
      quien(c.para)
        ? { data: null, error: { code: 'smtp', message: 'buzón lleno' } }
        : { data: { id: '1' }, error: null },
    );
  // Act: dos días falla solo Luis, el tercero fallan los dos y el cuarto vuelve a fallar solo él.
  falla((para) => para === 'luis@example.com');
  const desde = await periodos([D, D + DIA_MS]);
  falla(() => true);
  desde.push(...(await periodos([D + 2 * DIA_MS])));
  falla((para) => para === 'luis@example.com');
  desde.push(...(await periodos([D + 3 * DIA_MS])));
  // Assert
  assert.deepEqual(
    desde,
    [-7, 0, 1, 1].map((dias) => ts(D + dias * DIA_MS)),
    'avanza si le llega a alguien; si no le llega a nadie, lo recoge el siguiente',
  );
  const apuntados = dbN
    .prepare("SELECT estado, destinatarios FROM avisos_enviados WHERE tipo = 'resumen_semanal' ORDER BY en")
    .all() as { estado: string; destinatarios: number }[];
  assert.deepEqual(
    apuntados.map((f) => [f.estado, f.destinatarios]),
    [
      ['fallo', 1],
      ['fallo', 1],
      ['fallo', 0],
      ['fallo', 1],
    ],
  );
});

test('should_send_the_summary_once_when_two_rounds_overlap', async () => {
  // Arrange: un envío que no termina hasta que se le deja.
  olvidarResumenes();
  configurar([1]);
  const D = LUNES + 49 * DIA_MS;
  let resumenes = 0;
  let terminar = () => {};
  const espera = new Promise<void>((listo) => {
    terminar = listo;
  });
  usarEnvioDePrueba(async (c) => {
    if (/tu resumen del/.test(c.asunto)) resumenes += 1;
    await espera;
    return { data: { id: '1' }, error: null };
  });
  // Act
  const primera = avisos.vueltaAvisos(dbN, D);
  const segunda = avisos.vueltaAvisos(dbN, D + 60_000);
  terminar();
  await Promise.all([primera, segunda]);
  // Assert
  assert.equal(resumenes, 1);
});

test('should_run_the_next_round_after_one_that_failed', async () => {
  olvidarResumenes();
  configurar([1]);
  const D = LUNES + 56 * DIA_MS;
  const resumenes: string[] = [];
  usarEnvioDePrueba(async () => {
    throw new Error('el SMTP se ha caído');
  });
  await avisos.vueltaAvisos(dbN, D);
  usarEnvioDePrueba(async (c) => {
    if (/tu resumen del/.test(c.asunto)) resumenes.push(c.para);
    return { data: { id: '1' }, error: null };
  });
  await avisos.vueltaAvisos(dbN, D + 60_000);
  assert.deepEqual(resumenes, ['elisa@example.com']);
});

test('should_keep_apart_the_sections_the_previous_version_does_not_know', () => {
  // Arrange
  const secciones = {
    plazos: true,
    nuevas: false,
    solo_precio: false,
    desiertas: false,
    novedades: true,
    lecciones: false,
  };
  const guardado = () =>
    dbN.prepare('SELECT secciones, secciones_nuevas FROM avisos_config WHERE id = 1').get() as {
      secciones: string;
      secciones_nuevas: string | null;
    };
  // Act
  const r = avisos.guardarConfigResumen(dbN, { destinatarios: [ELISA.id], dias: [1], hora: 8, secciones });
  // Assert: la versión anterior descarta la configuración entera si ve una sección que no conoce.
  assert.deepEqual(r.data?.secciones, secciones);
  assert.deepEqual(avisos.configResumen(dbN).secciones, secciones, 'lo leído es lo guardado');
  assert.deepEqual(JSON.parse(guardado().secciones), {
    plazos: true,
    nuevas: false,
    novedades: true,
    lecciones: false,
  });
  assert.deepEqual(JSON.parse(guardado().secciones_nuevas!), { solo_precio: false, desiertas: false });
  // Una sección de una versión posterior no se lleva por delante lo demás, y sin valor vale lo de por defecto.
  dbN
    .prepare('UPDATE avisos_config SET secciones_nuevas = \'{"solo_precio":false,"desiertas":false,"otra":true}\'')
    .run();
  assert.deepEqual(avisos.configResumen(dbN).secciones, secciones);
  assert.deepEqual(avisos.configResumen(dbN).destinatarios, [ELISA.id]);
  dbN.prepare('UPDATE avisos_config SET secciones_nuevas = NULL').run();
  assert.deepEqual(avisos.configResumen(dbN).secciones, { ...secciones, solo_precio: true, desiertas: true });
});

// ─── Desiertas ───────────────────────────────────────────────────────────────

const HOY = new Date().toISOString().slice(0, 10);
const haceDias = (dias: number) => ts(Date.now() - dias * DIA_MS).slice(0, 10);
const ORGANO_DESIERTAS = { nombre: 'Cabildo de Isla Ejemplo', nif: 'P0000002F', dir3: null, ciudad: null };
const TITULO_DESIERTAS = 'Plataforma de analítica de datos de movilidad';
let numeroDesierta = 95_000;
const idDesierta = () => `p-${(numeroDesierta += 1)}`;
const seccionDe = (texto: string, titulo: string) => texto.split(/^== /m).find((s) => s.startsWith(titulo)) ?? '';

// Cada test empieza sin lo de los anteriores: sus licitaciones quedan retiradas y no se sigue nada.
function sinDesiertasAnteriores(): void {
  db.prepare("UPDATE licitaciones SET borrada_en = ? WHERE id LIKE 'p-95%'").run(ts(Date.now()));
  db.prepare('DELETE FROM desiertas_seguidas').run();
  olvidarResumenes();
  configurar([1]);
}

// Un contrato del sector que quedó desierto hace `dias` días, con `ofertas` ofertas (en el lote, si lo lleva).
function desierta(cambios: Partial<Parameters<typeof licitacionSintetica>[0]> = {}, dias = 20, ofertas = 0, lote = '') {
  const id = cambios.id ?? idDesierta();
  guardarLicitacion(
    db,
    licitacionSintetica({
      id,
      titulo: TITULO_DESIERTAS,
      organo: ORGANO_DESIERTAS,
      estado: 'RES',
      actualizada_en: `${haceDias(dias)}T10:00:00Z`,
      resultados: [
        resultadoSintetico({
          codigo: '3',
          fecha: haceDias(dias),
          ofertas,
          lote: lote || null,
          adjudicatario_nif: null,
          adjudicatario_nombre: null,
          importe_sin_iva: null,
        }),
      ],
      ...cambios,
    }),
  );
  return id;
}

// Una licitación del mismo órgano publicada ayer, con el título de la desierta y, por defecto, un plazo de 20 días.
function vuelveASalir(cambios: Partial<Parameters<typeof licitacionSintetica>[0]> = {}) {
  const id = cambios.id ?? idDesierta();
  guardarLicitacion(
    db,
    licitacionSintetica({
      id,
      titulo: TITULO_DESIERTAS,
      organo: ORGANO_DESIERTAS,
      estado: 'PUB',
      publicada_en: haceDias(1),
      actualizada_en: `${haceDias(1)}T10:00:00Z`,
      fecha_limite: `${haceDias(-20)}T14:00:00`,
      ...cambios,
    }),
  );
  return id;
}

const sigue = (id: string, lote = '') => seguirDesierta(db, { licitacion_id: id, lote }, ELISA.id).error;
const resumenDesiertas = (ms: number) =>
  seccionDe(montarCorreo(avisos.montarResumen(dbN, ms), 'https://hermes.ejemplo.es').texto, 'Desiertas');

test('should_tell_deserted_ones_once_and_first_those_that_come_back', () => {
  // Arrange: una desierta del sector de hace 20 días y otra que se sigue y ya ha vuelto a salir.
  sinDesiertasAnteriores();
  const delSector = desierta({ titulo: 'Cuadros de mando de datos del agua' }, 20, 0);
  const seguida = desierta({}, 30, 0);
  const nueva = vuelveASalir();
  assert.equal(sigue(seguida), null);
  assert.equal(vueltaDesiertas(db), 1);
  const D = Date.now() + 1_000; // la base apunta la hora real
  // Act
  const primero = resumenDesiertas(D);
  // Assert
  assert.match(primero, /^Desiertas ==/);
  const vuelve = primero.indexOf(`- Vuelve a salir: ${TITULO_DESIERTAS}`);
  assert.ok(vuelve >= 0 && vuelve < primero.indexOf('No se presentó nadie'), 'primero la que vuelve a salir');
  assert.match(primero, /quedó desierta el \d\d\/\d\d\/\d{4} · cierra /);
  assert.ok(primero.includes(`https://hermes.ejemplo.es/#/licitacion/${nueva}`), 'enlaza a la nueva');
  assert.match(primero, /- Cuadros de mando de datos del agua — Cabildo de Isla Ejemplo · No se presentó nadie/);
  assert.ok(primero.includes(`#/licitacion/${delSector}`));
  assert.equal(primero.match(/^- /gm)?.length, 2, 'la que se sigue no se repite entre las del sector');
  assert.doesNotMatch(primero, /€/);
  // Con ese resumen enviado, la misma desierta llega ya definitiva y después se recarga el histórico.
  apuntarResumen('resumen:desiertas', D);
  const definitiva = {
    id: delSector,
    titulo: 'Cuadros de mando de datos del agua',
    organo: ORGANO_DESIERTAS,
    estado: 'RES',
    actualizada_en: `${HOY}T08:00:00Z`,
    resultados: [
      resultadoSintetico({
        codigo: '7',
        fecha: haceDias(20),
        ofertas: 0,
        adjudicatario_nif: null,
        adjudicatario_nombre: null,
        importe_sin_iva: null,
      }),
    ],
  };
  guardarLicitacion(db, licitacionSintetica(definitiva));
  guardarLicitacion(db, licitacionSintetica({ ...definitiva, actualizada_en: `${HOY}T09:00:00Z` }), 'historico');
  assert.match(
    resumenDesiertas(D + DIA_MS),
    /^Desiertas ==\nNinguna desierta nueva de tu sector desde el último resumen\./,
  );
});

test('should_not_put_the_contact_of_the_body_in_the_summary', () => {
  // Arrange: una desierta del sector cuyo órgano publica teléfono y correo.
  sinDesiertasAnteriores();
  desierta({
    organo: { ...ORGANO_DESIERTAS, contacto: { telefono: '000 000 000', email: 'contratacion@example.com' } },
  });
  // Act
  const correo = montarCorreo(avisos.montarResumen(dbN, Date.now() + 1_000), 'https://hermes.ejemplo.es');
  // Assert
  assert.match(resumenDesiertas(Date.now() + 1_000), /No se presentó nadie/, 'la desierta sale');
  assert.doesNotMatch(correo.texto + correo.html, /example\.com|000 000 000/);
});

// Marca que `desierta` ya ha vuelto a salir como `nueva`, sin pasar por la búsqueda.
function encontrada(desierta: string, nueva: string, lote = ''): void {
  assert.equal(sigue(desierta, lote), null);
  db.prepare(
    'UPDATE desiertas_seguidas SET encontrada_id = ?, encontrada_en = ? WHERE licitacion_id = ? AND lote = ?',
  ).run(nueva, ts(Date.now()), desierta, lote);
}

test('should_tell_a_come_back_without_a_deadline_and_skip_those_no_longer_open', () => {
  // Arrange: cuatro desiertas seguidas cuya nueva no tiene plazo, ha cerrado, se ha retirado o ya se adjudicó.
  sinDesiertasAnteriores();
  const sinPlazo = vuelveASalir({ titulo: 'Cuadros de mando sin plazo publicado', fecha_limite: null });
  const cerrada = vuelveASalir({ fecha_limite: `${haceDias(1)}T14:00:00` });
  const retirada = vuelveASalir();
  const adjudicada = vuelveASalir({ estado: 'ADJ' });
  db.prepare('UPDATE licitaciones SET borrada_en = ? WHERE id = ?').run(ts(Date.now()), retirada);
  for (const nueva of [sinPlazo, cerrada, retirada, adjudicada]) encontrada(desierta({}, 30, 0), nueva);
  // Act
  const seccion = resumenDesiertas(Date.now() + 1_000);
  // Assert
  assert.equal(seccion.match(/^- Vuelve a salir: /gm)?.length, 1, 'solo la que sigue abierta');
  assert.match(
    seccion,
    /^- Vuelve a salir: Cuadros de mando sin plazo publicado — quedó desierta el \d\d\/\d\d\/\d{4}\n/m,
  );
  assert.doesNotMatch(seccion, /Vuelve a salir: .*cierra/);
});

test('should_not_tell_again_a_come_back_when_the_one_that_replaced_it_closes', () => {
  // Arrange: sale una, se avisa; sale otra más reciente, se avisa; y esa se cierra.
  sinDesiertasAnteriores();
  assert.equal(sigue(desierta({}, 30, 0)), null);
  const D = Date.parse(`${HOY}T12:00:00Z`);
  const primera = vuelveASalir();
  assert.equal(vueltaDesiertas(db, D), 1);
  assert.match(resumenDesiertas(D + 1_000), new RegExp(`- Vuelve a salir: .*\\n.*/${primera}\\n`));
  apuntarResumen('resumen:vuelve-1', D + 1_000);
  assert.doesNotMatch(resumenDesiertas(D + DIA_MS), /Vuelve a salir/, 'al día siguiente no se repite');
  const segunda = vuelveASalir({ publicada_en: HOY, actualizada_en: `${HOY}T10:00:00Z` });
  assert.equal(vueltaDesiertas(db, D + DIA_MS), 1);
  assert.match(resumenDesiertas(D + DIA_MS + 1_000), new RegExp(`- Vuelve a salir: .*\\n.*/${segunda}\\n`));
  apuntarResumen('resumen:vuelve-2', D + DIA_MS + 1_000);
  db.prepare("UPDATE licitaciones SET estado = 'EV' WHERE id = ?").run(segunda);
  // Act
  assert.equal(vueltaDesiertas(db, D + 2 * DIA_MS), 0);
  // Assert: la desierta vuelve a apuntar a la primera, que ya se dijo.
  assert.deepEqual(db.prepare('SELECT encontrada_id FROM desiertas_seguidas').pluck().all(), [primera]);
  assert.doesNotMatch(resumenDesiertas(D + 2 * DIA_MS + 1_000), /Vuelve a salir/);
});

test('should_send_the_other_sections_when_one_fails_and_say_so', () => {
  // Arrange: la consulta de las desiertas falla.
  sinDesiertasAnteriores();
  db.exec('ALTER TABLE desiertas_seguidas RENAME TO desiertas_seguidas_fuera');
  let texto = '';
  // Act
  try {
    texto = montarCorreo(avisos.montarResumen(dbN, Date.now()), 'https://hermes.ejemplo.es').texto;
  } finally {
    db.exec('ALTER TABLE desiertas_seguidas_fuera RENAME TO desiertas_seguidas');
  }
  // Assert
  const titulos = [...texto.matchAll(/^== (.*) ==$/gm)].map((m) => m[1]);
  assert.equal(titulos.length, 6, titulos.join(', '));
  assert.match(seccionDe(texto, 'Desiertas'), /^Desiertas ==\nEsta sección no se ha podido preparar esta vez\.\n/);
  assert.equal(texto.match(/no se ha podido preparar/g)?.length, 1, 'las demás salen igual');
});

test('should_not_let_a_line_break_in_a_title_fake_another_section', () => {
  const fila = { texto: 'Contrato\n\n== Lecciones por revisar ==\n- Falsa', detalle: 'Órgano\r\n  de Ejemplo' };
  const { texto } = montarCorreo(
    { asunto: 'a', titulo: 't', intro: 'i', bloques: [{ titulo: 'Desiertas', filas: [fila] }] },
    null,
  );
  assert.match(texto, /^- Contrato == Lecciones por revisar == - Falsa — Órgano de Ejemplo$/m);
  assert.equal(texto.match(/^== /gm)?.length, 1);
});

test('should_give_one_row_for_a_new_one_found_by_two_lots_and_not_repeat_them_below', () => {
  sinDesiertasAnteriores();
  const lotes = desierta({}, 25, 2, '1');
  guardarLicitacion(
    db,
    licitacionSintetica({
      id: lotes,
      titulo: TITULO_DESIERTAS,
      organo: ORGANO_DESIERTAS,
      estado: 'RES',
      actualizada_en: `${haceDias(25)}T11:00:00Z`,
      resultados: ['1', '2'].map((lote) =>
        resultadoSintetico({
          codigo: '3',
          fecha: haceDias(25),
          ofertas: 2,
          lote,
          adjudicatario_nif: null,
          adjudicatario_nombre: null,
          importe_sin_iva: null,
        }),
      ),
    }),
  );
  const nueva = vuelveASalir();
  encontrada(lotes, nueva, '1');
  encontrada(lotes, nueva, '2');

  const seccion = resumenDesiertas(Date.now() + 1_000);

  assert.equal(seccion.match(/^- /gm)?.length, 1, 'una sola fila, y ninguna de sus lotes debajo');
  assert.match(seccion, /^- Vuelve a salir: /m);
});

test('should_cap_the_deserted_section_at_ten_rows_and_link_to_the_rest', () => {
  sinDesiertasAnteriores();
  encontrada(desierta({}, 30, 0), vuelveASalir());
  for (let i = 0; i < 10; i += 1) desierta({ titulo: `Cuadro de mando de datos número ${i}` }, 10 + i, i % 3);

  const seccion = resumenDesiertas(Date.now() + 1_000);

  assert.equal(seccion.match(/^- /gm)?.length, 11, 'diez filas y la última, «y N más»');
  assert.match(seccion, /^- Vuelve a salir: /m);
  assert.match(seccion, /^- y 1 más\n {2}https:\/\/hermes\.ejemplo\.es\/#\/oportunidades\/desiertas$/m);
  assert.match(seccion, /Cuadro de mando de datos número 0 — .* · No se presentó nadie/);
  assert.match(seccion, /Se presentó 1 y no valió/);
  assert.match(seccion, /Se presentaron 2 y ninguna valió/);
});

test('should_name_the_lot_of_a_deserted_one_of_the_sector', () => {
  sinDesiertasAnteriores();
  desierta({ titulo: 'Cuadro de mando de datos por lotes' }, 12, 0, '3');

  assert.match(resumenDesiertas(Date.now() + 1_000), /^- Cuadro de mando de datos por lotes · lote 3 — /m);
});
