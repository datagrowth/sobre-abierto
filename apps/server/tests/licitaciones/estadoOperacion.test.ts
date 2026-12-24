// Avisos de operación de Ajustes › Estado: «al día» solo si la ingesta trae novedades,
// y la criba con más de un 20 % de lotes fallidos en 7 días no pasa en silencio.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { licitacion } from '../helpers/sinteticas.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'estado-operacion-'));
process.env.PLATAFORMA_DATA_DIR = path.join(tmp, 'datos');
process.env.VAULT_PATH = path.join(tmp, 'conocimiento');
process.env.HERMES_VAULT_CONFIG_PATH = path.join(tmp, '__no_config__.json');
process.env.LICITACIONES_ACTIVO = '0';
process.env.NODE_ENV = 'test';

const { abrirNucleo } = await import('../../src/nucleo/db.js');
const { abrirLicitaciones, guardarLicitacion, guardarSyncEstado, syncEstado } =
  await import('../../src/dominios/licitaciones/store.js');
const { encolarEfectoIngesta } = await import('../../src/dominios/licitaciones/efectosIngesta.js');
const { alDiaHasta, alertasOperacion, estadoPublicoIngesta, leerFuentes } =
  await import('../../src/dominios/licitaciones/index.js');

abrirNucleo(tmp).close();
const db = abrirLicitaciones(tmp);
const AHORA = Date.parse('2026-10-15T10:00:00Z');

after(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const sync = (fuente: string, hasta: string | null) =>
  guardarSyncEstado(db, {
    ...syncEstado(db, fuente),
    fuente,
    hasta,
    hasta_observado: hasta,
    cobertura_desde: null,
    recuperacion: null,
    ultima_vuelta: '2026-10-15T09:55:00Z',
    last_modified: null,
    ultimo_error: null,
    entradas: 0,
  });
const lote = (estado: string, creado: string) =>
  db.prepare("INSERT INTO lotes_criba (ids, estado, creado_en) VALUES ('[]', ?, ?)").run(estado, creado);

const PERFILES = 'Perfiles de contratante (Estado y organismos adheridos)';
const AGREGADAS = 'Plataformas agregadas (comunidades autónomas y entidades locales)';

test('should_show_a_missing_source_even_when_the_other_one_is_fresh', () => {
  sync('perfiles', '2026-10-15T09:30:00Z');
  assert.equal(alDiaHasta(db), null);
  assert.deepEqual(alertasOperacion(db, true, AHORA), [
    { motivo: 'ingesta_sin_carga', fuente: 'agregadas', nombre: AGREGADAS },
  ]);
});

test('should_report_the_gap_without_exposing_the_cursor_even_with_fresh_news', () => {
  sync('perfiles', '2026-10-12T10:00:00Z');
  sync('agregadas', '2026-10-15T09:30:00Z');
  const desde = '2026-10-12T10:00:00Z';
  const objetivo = '2026-10-15T09:30:00Z';
  for (const estado of ['pendiente', 'bloqueada'] as const) {
    guardarSyncEstado(db, {
      ...syncEstado(db, 'perfiles'),
      hasta: desde,
      hasta_observado: objetivo,
      recuperacion: {
        desde,
        objetivo,
        estado,
        motivo: 'Página incompleta',
        siguiente: 'https://example.org/cursor',
        ultimo_avance: null,
        paginas: 1,
        intentos: 1,
        rechazadas: 0,
      },
    });
    assert.deepEqual(alertasOperacion(db, true, AHORA), [
      {
        motivo: 'ingesta_recuperacion',
        fuente: 'perfiles',
        nombre: PERFILES,
        desde,
        objetivo,
        estado,
        detalle: 'Página incompleta',
      },
    ]);
    assert.equal(alDiaHasta(db), '2026-10-12T10:00:00.000Z');
    const publico = estadoPublicoIngesta(db);
    assert.doesNotMatch(JSON.stringify(publico), /cursor|siguiente|last_modified/);
    assert.equal(publico.fuentes?.perfiles?.hasta_observado, objetivo);
    assert.equal(publico.fuentes?.perfiles?.recuperacion?.paginas, 1);
  }
});

test('should_hide_private_error_details_in_legacy_state_and_alerts', () => {
  const mensaje = 'HTTP 500: https://example.invalid/?cursor=solo-prueba contacto@example.invalid';
  sync('perfiles', '2026-10-15T09:30:00Z');
  sync('agregadas', '2026-10-15T09:30:00Z');
  guardarSyncEstado(db, { ...syncEstado(db, 'perfiles'), ultimo_error: mensaje });
  guardarSyncEstado(db, {
    ...syncEstado(db, 'agregadas'),
    recuperacion: {
      desde: null,
      objetivo: null,
      siguiente: null,
      ultimo_avance: null,
      estado: 'bloqueada',
      motivo: 'Error remoto ' + mensaje,
      paginas: 1,
      intentos: 3,
      rechazadas: 1,
    },
  });
  const alertas = alertasOperacion(db, true, AHORA);
  const publico = estadoPublicoIngesta(db);
  for (const salida of [publico, alertas]) {
    assert.doesNotMatch(JSON.stringify(salida), /https|example|solo-prueba|contacto|Error remoto/);
    assert.match(JSON.stringify(salida), /HTTP 500/);
  }
});

test('should_distinguish_a_failed_query_from_a_quiet_source', () => {
  sync('agregadas', '2026-10-15T09:30:00Z');
  sync('perfiles', '2026-10-15T09:30:00Z');
  guardarSyncEstado(db, { ...syncEstado(db, 'perfiles'), ultimo_error: 'HTTP 503' });
  assert.deepEqual(alertasOperacion(db, true, AHORA), [
    { motivo: 'ingesta_error', fuente: 'perfiles', nombre: PERFILES, detalle: 'HTTP 503' },
  ]);
});

test('should_not_claim_common_coverage_when_confirmed_intervals_do_not_intersect', () => {
  sync('agregadas', '2026-10-15T01:00:00Z');
  sync('perfiles', '2026-10-15T09:30:00Z');
  guardarSyncEstado(db, { ...syncEstado(db, 'perfiles'), cobertura_desde: '2026-10-15T08:00:00Z' });
  assert.equal(alDiaHasta(db), null);
});

test('should_warn_per_source_when_perfiles_brings_nothing_for_24_hours_even_if_agregadas_published', () => {
  // Arrange: la última vuelta es de hace 5 min; perfiles no trae nada desde el lunes por la tarde
  // y agregadas publicó su lote de madrugada (PLACSP, 19-21/10/2026).
  sync('perfiles', '2026-10-13T20:08:00+02:00');
  sync('agregadas', '2026-10-15T01:00:00Z');

  // Act
  const activa = alertasOperacion(db, true, AHORA);
  const parada = alertasOperacion(db, false, AHORA);

  // Assert: con la ingesta parada ya lo dice otro aviso.
  assert.equal(alDiaHasta(db), '2026-10-13T18:08:00.000Z');
  assert.deepEqual(activa, [
    {
      motivo: 'ingesta_sin_novedades',
      desde: '2026-10-13T18:08:00.000Z',
      fuente: 'perfiles',
      nombre: PERFILES,
      horas: 24,
      al_dia: [AGREGADAS],
    },
  ]);
  assert.deepEqual(parada, []);
});

test('should_give_agregadas_a_day_before_warning_because_it_publishes_once_at_night', () => {
  // Arrange: 26 h sin lote de agregadas es normal; 31 h, no.
  sync('perfiles', '2026-10-15T09:30:00Z');
  sync('agregadas', '2026-10-14T08:00:00Z');
  assert.deepEqual(alertasOperacion(db, true, AHORA), []);

  // Act
  sync('agregadas', '2026-10-14T03:00:00Z');
  const a = alertasOperacion(db, true, AHORA);

  // Assert
  assert.deepEqual(
    a.map((x) => x.motivo === 'ingesta_sin_novedades' && [x.fuente, x.horas, x.al_dia]),
    [['agregadas', 30, [PERFILES]]],
  );
});

test('should_not_warn_when_every_source_brought_news_recently', () => {
  sync('agregadas', '2026-10-15T07:30:00Z');
  assert.deepEqual(alertasOperacion(db, true, AHORA), []);
});

test('should_warn_about_pending_prefilter_work_after_the_worker_returns_to_waiting', (t) => {
  sync('perfiles', '2026-10-15T09:30:00Z');
  sync('agregadas', '2026-10-15T09:30:00Z');
  const l = licitacion({ titulo: 'Servicio de datos', publicada: '2026-10-15' });
  guardarLicitacion(db, l);
  encolarEfectoIngesta(db, l.id);
  t.after(() => {
    db.prepare('DELETE FROM ingesta_efectos_pendientes WHERE licitacion_id = ?').run(l.id);
  });
  assert.equal(estadoPublicoIngesta(db).fuentes?.perfiles?.pendientes_prefiltro, 1);
  assert.deepEqual(alertasOperacion(db, true, AHORA, null, undefined, false), []);
  assert.deepEqual(alertasOperacion(db, true, AHORA), [
    { motivo: 'ingesta_prefiltro_pendiente', fuente: 'perfiles', nombre: PERFILES, pendientes: 1 },
  ]);
});

test('should_warn_when_screening_failures_exceed_20_percent', () => {
  // Arrange: 1 de 4 en la semana (25 %); el fallido viejo y el abierto no cuentan.
  for (const e of ['cribado', 'cribado', 'cribado', 'fallido']) lote(e, '2026-10-12T10:00:00Z');
  lote('fallido', '2026-09-01T10:00:00Z');
  lote('abierto', '2026-10-15T09:00:00Z');

  // Act
  const a = alertasOperacion(db, true, AHORA);

  // Assert
  assert.deepEqual(a, [{ motivo: 'criba_con_fallos', fallidos: 1, total: 4 }]);
});

test('should_not_warn_when_screening_failures_are_at_most_20_percent', () => {
  lote('cribado', '2026-10-13T10:00:00Z');
  assert.deepEqual(alertasOperacion(db, true, AHORA), [], '1 de 5: el 20 % justo no avisa');
});

test('should_hide_screening_failures_after_cribar_ahora_until_a_later_lot_fails', () => {
  // Arrange: la semana va 1 de 5 (sin aviso); dos fallidos más lo superan.
  db.prepare('DELETE FROM lotes_criba').run();
  for (const e of ['cribado', 'cribado', 'fallido', 'fallido']) lote(e, '2026-10-14T10:00:00Z');
  const pulsado = '2026-10-15T08:00:00.000Z';
  assert.equal(alertasOperacion(db, true, AHORA)[0]?.motivo, 'criba_con_fallos', 'antes de pulsar, avisa');

  // Act: se pulsa «Cribar ahora»; después, un lote creado antes falla y otro sale bien.
  const tras = alertasOperacion(db, true, AHORA, pulsado);
  db.prepare("INSERT INTO lotes_criba (ids, estado, creado_en, cribado_en) VALUES ('[]', 'fallido', ?, ?)").run(
    '2026-10-14T12:00:00Z',
    '2026-10-15T09:00:00.000Z',
  );
  const vuelve = alertasOperacion(db, true, AHORA, pulsado);

  // Assert
  assert.deepEqual(tras, [], 'al pulsar, el aviso se va');
  assert.deepEqual(vuelve, [{ motivo: 'criba_con_fallos', fallidos: 1, total: 1 }], 'vuelve si falla otra vez');
});

test('should_watch_the_other_sources_only_when_active_and_never_lower_the_coverage_of_placsp', () => {
  sync('perfiles', '2026-10-15T09:30:00Z');
  sync('agregadas', '2026-10-15T09:30:00Z');
  sync('madrid', '2026-10-13T10:00:00Z');
  const conBoe = () => leerFuentes(db, ['perfiles', 'agregadas', 'madrid', 'boe']);
  const deBoe = () =>
    alertasOperacion(db, true, AHORA, null, conBoe()).filter((a) => 'fuente' in a && a.fuente === 'boe');
  assert.deepEqual(
    deBoe().map((a) => a.motivo),
    ['ingesta_sin_carga'],
  );
  sync('boe', '2026-10-12T10:00:00Z');
  assert.deepEqual(deBoe(), [], 'un puente sin boletín no es una fuente parada');
  assert.equal(alDiaHasta(db, conBoe()), '2026-10-15T09:30:00.000Z');
  sync('boe', '2026-10-09T10:00:00Z');
  assert.deepEqual(
    deBoe().map((a) => a.motivo),
    ['ingesta_sin_novedades'],
  );
  assert.equal(estadoPublicoIngesta(db).fuentes?.boe, undefined);
});

test('should_count_the_pending_effects_without_walking_every_tender', (t) => {
  const espia = t.mock.method(db, 'prepare');
  leerFuentes(db);
  const sql = espia.mock.calls
    .map((c) => String(c.arguments[0]))
    .find((s) => s.includes('ingesta_efectos_pendientes'))!;

  const plan = (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map((p) => p.detail);

  assert.ok(plan[0]?.startsWith('SCAN p'), `la web pide el estado cada pocos segundos: ${plan.join(' | ')}`);
  assert.ok(!plan.some((d) => d.startsWith('SCAN l')));
});
