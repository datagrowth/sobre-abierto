// Días en los que una fuente de la PLACSP trajo muchas menos licitaciones de lo normal y relectura de los meses cerrados.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as esperar } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { zipSync, strToU8 } from 'fflate';
import { abrirNucleo } from '../../src/nucleo/db.js';
import { fail, ok } from '../../src/nucleo/result.js';
import { pedirHistorico } from '../../src/dominios/licitaciones/historico.js';
import { huecosIngesta, revisarHuecos } from '../../src/dominios/licitaciones/huecosIngesta.js';
import {
  cargarIntervaloPendiente,
  type DescargarZipRecuperacion,
} from '../../src/dominios/licitaciones/recuperacionCarga.js';
import {
  listarRecuperaciones,
  pedirRecuperacion,
  registrarBloqueo,
  siguientePiezaRecuperacion,
} from '../../src/dominios/licitaciones/recuperacionIntervalos.js';
import type { FuenteId } from '../../src/dominios/licitaciones/placsp/fuentes.js';
import { abrirLicitaciones, guardarSyncEstado, syncEstado } from '../../src/dominios/licitaciones/store.js';
import { datosDeIngesta } from '../helpers/ingesta.js';

// Un miércoles: se miran los días del 17 de septiembre al 13 de diciembre.
const HOY = new Date('2026-12-16T09:00:00Z');
const DIA_MS = 86_400_000;
const SIN_NOVEDADES = `<feed xmlns="http://www.w3.org/2005/Atom"><entry>
  <id>https://contrataciondelestado.es/sindicacion/licitacionesPerfilContratante/101</id>
  <updated>2026-10-07T10:00:00Z</updated><title>Ejemplo</title><ContractFolderStatus>
  <ContractFolderStatusCode>PUB</ContractFolderStatusCode></ContractFolderStatus></entry></feed>`;
const RECHAZADA = SIN_NOVEDADES.replace('PUB', '');
const conZip =
  (atom: string): DescargarZipRecuperacion =>
  async (_url, destino) => {
    const zip = zipSync({ 'pagina.atom': strToU8(atom) });
    fs.writeFileSync(destino, zip);
    return ok<{ bytes: number }>({ bytes: zip.length });
  };
const sinArchivo: DescargarZipRecuperacion = async () => fail<{ bytes: number }>('placsp_http_404', 'No está.');
const dentroDe = (dias: number) => new Date(HOY.getTime() + dias * DIA_MS);

/** Una base con 8 licitaciones cada laborable (4 los viernes) de `fuentes`, salvo los días de `otros`. */
function base(t: TestContext, otros: Record<string, number> = {}, fuentes: FuenteId[] = ['perfiles']) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'huecos-'));
  abrirNucleo(dir).close();
  const db = abrirLicitaciones(dir);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const insertar = db.prepare(
    `INSERT INTO licitaciones (id, atom_id, fuente, expediente, titulo, estado, actualizada_en, organo_nombre, cpvs, datos,
      vista_en, publicada_en) VALUES (?, ?, ?, 'x', 'Servicio de ejemplo', 'PUB', ?, 'Órgano de ejemplo', '', '{}', 'x', ?)`,
  );
  let n = 0;
  const publicar = (dia: string, cuantas: number, fuente: string = 'perfiles') => {
    for (let i = 0; i < cuantas; i += 1) insertar.run(`x-${++n}`, `x-${n}`, fuente, `${dia}T10:00:00Z`, dia);
    return `x-${n}`;
  };
  db.transaction(() => {
    for (let ms = Date.parse('2026-09-01'); ms < HOY.getTime(); ms += DIA_MS) {
      const dia = new Date(ms).toISOString().slice(0, 10);
      const semana = new Date(ms).getUTCDay();
      if (semana === 0 || semana === 6 || dia === '2026-10-12' || dia === '2026-12-08') continue;
      for (const f of fuentes) publicar(dia, otros[dia] ?? (semana === 5 ? 4 : 8), f);
    }
  })();
  for (const f of ['perfiles', 'agregadas'])
    guardarSyncEstado(db, { ...syncEstado(db, f), hasta: '2026-12-16T08:00:00Z' });
  return {
    dir,
    db,
    publicar,
    revisar: (hoy = HOY, deFuentes: FuenteId[] = fuentes) => revisarHuecos(db, deFuentes, hoy),
    dias: (fuente = 'perfiles') => huecosIngesta(db).find((h) => h.fuente === fuente)?.dias,
    pedidos: () =>
      listarRecuperaciones(db)
        .map((r) => [r.fuente, r.desde, r.hasta, r.motivo])
        .sort(),
    // Un ZIP oficial que no trae ninguna licitación de los días vacíos: el parón era de verdad.
    leerVacio: (hoy = HOY) => cargarIntervaloPendiente(db, { dataDir: dir, hoy, descargar: conZip(SIN_NOVEDADES) }),
    // Días seguidos de revisión y lectura, como en el hilo de verdad: lo que se descarga en cada uno.
    seguir: async (dias: number, descargar: DescargarZipRecuperacion) => {
      const bajadas: string[] = [];
      for (let i = 0; i < dias; i += 1) {
        const hoy = dentroDe(i);
        guardarSyncEstado(db, { ...syncEstado(db, 'perfiles'), hasta: hoy.toISOString() });
        revisarHuecos(db, fuentes, hoy);
        while (
          (
            await cargarIntervaloPendiente(db, {
              ...{ dataDir: dir, hoy },
              descargar: (url, destino, avance) => {
                bajadas.push(`${hoy.toISOString().slice(0, 10)} ${/\d{6}/.exec(url)?.[0]}`);
                return descargar(url, destino, avance);
              },
            })
          ).data?.procesadas
        );
      }
      return bajadas;
    },
  };
}

test('should_flag_working_days_that_are_empty_or_far_below_that_day_of_the_week', (t) => {
  // Arrange: un martes vacío, un jueves con 1 de 8 y otro justo en el 25 %.
  const b = base(t, { '2026-12-01': 0, '2026-12-03': 1, '2026-12-10': 2 });

  // Act
  const r = b.revisar();

  // Assert
  assert.equal(r.error, null);
  assert.deepEqual(b.dias(), [
    { dia: '2026-12-01', entradas: 0, habitual: 8 },
    { dia: '2026-12-03', entradas: 1, habitual: 8 },
  ]);
  const [h] = huecosIngesta(b.db);
  assert.deepEqual([h!.desde, h!.hasta], ['2026-09-17', '2026-12-13']);
});

test('should_not_flag_weekends_national_holidays_or_the_last_days', (t) => {
  // Arrange: el lunes 14 y el martes 15 aún pueden llegar; el 12 de octubre y el 8 de diciembre son fiesta.
  const b = base(t, { '2026-12-14': 0, '2026-12-15': 0 });

  // Act
  b.revisar();

  // Assert
  assert.deepEqual(b.dias(), []);
});

test('should_compare_each_source_with_itself_and_count_what_another_source_brought_first', (t) => {
  // Arrange: el 1 de diciembre a las agregadas no les llegó nada; el 3, todo lo había traído antes otra plataforma.
  const b = base(t, {}, ['perfiles', 'agregadas']);
  b.db.exec("DELETE FROM licitaciones WHERE fuente = 'agregadas' AND publicada_en IN ('2026-12-01', '2026-12-03')");
  for (let i = 0; i < 8; i += 1) {
    const id = b.publicar('2026-12-03', 1, 'madrid');
    b.db
      .prepare("INSERT INTO licitacion_fuentes VALUES ('agregadas', ?, ?, 'x', '{}', 1, 'x', NULL)")
      .run(`ext-${i}`, id);
  }

  // Act
  b.revisar();

  // Assert
  assert.deepEqual(b.dias('perfiles'), []);
  assert.deepEqual(
    b.dias('agregadas')!.map((d) => d.dia),
    ['2026-12-01'],
  );
});

test('should_look_only_as_far_as_the_feed_has_been_confirmed', (t) => {
  // Arrange: el feed se quedó en el 4 de diciembre (su aviso ya lo da la ingesta) y las agregadas aún no han cargado.
  const b = base(t, { '2026-12-03': 0, '2026-12-09': 0 });
  guardarSyncEstado(b.db, { ...syncEstado(b.db, 'perfiles'), hasta: '2026-12-04T12:00:00Z' });
  guardarSyncEstado(b.db, { ...syncEstado(b.db, 'agregadas'), hasta: null });

  // Act
  b.revisar(HOY, ['perfiles', 'agregadas']);

  // Assert
  assert.deepEqual(
    b.dias()!.map((d) => d.dia),
    ['2026-12-03'],
  );
  assert.equal(b.dias('agregadas'), undefined, 'sin primera carga no se mira ni se pide nada');
  assert.equal(b.pedidos().filter(([fuente]) => fuente === 'agregadas').length, 0);
});

test('should_ask_once_for_each_month_with_gaps_and_reread_the_other_closed_months', (t) => {
  // Arrange: dos días en octubre y dos en el mes en curso.
  const b = base(t, { '2026-10-06': 0, '2026-10-20': 0, '2026-12-01': 0, '2026-12-03': 1 });

  // Act
  const primera = b.revisar();
  const segunda = b.revisar();
  const otroDia = b.revisar(dentroDe(1));

  // Assert
  assert.deepEqual(b.pedidos(), [
    ['perfiles', '2026-09-01', '2026-09-30', 'relectura'],
    ['perfiles', '2026-10-01', '2026-10-31', 'hueco'],
    ['perfiles', '2026-11-01', '2026-11-30', 'relectura'],
    ['perfiles', '2026-12-01', '2026-12-15', 'hueco'],
  ]);
  assert.deepEqual([primera.data?.pedidos, segunda.data?.pedidos, otroDia.data?.pedidos], [4, 0, 0]);
});

test('should_not_ask_again_for_a_day_or_month_that_someone_already_asked_for', (t) => {
  // Arrange: un administrador pidió de octubre a noviembre y la app registró un bloqueo a primeros de diciembre.
  const b = base(t, { '2026-10-06': 0, '2026-12-03': 0 });
  const pedir = (desde: string, hasta: string, motivo: 'manual' | 'bloqueo_feed') =>
    pedirRecuperacion(b.db, { fuente: 'perfiles', desde, hasta, motivo, repetir: false }, HOY);
  pedir('2026-10-01', '2026-11-30', 'manual');
  pedir('2026-12-02', '2026-12-05', 'bloqueo_feed');

  // Act
  const r = b.revisar();

  // Assert
  assert.equal(r.data?.pedidos, 1);
  assert.deepEqual(
    b.pedidos().filter(([, , , motivo]) => motivo === 'relectura' || motivo === 'hueco'),
    [['perfiles', '2026-09-01', '2026-09-30', 'relectura']],
  );
});

test('should_consider_a_day_reviewed_once_its_closed_month_was_read_again_and_nothing_came', async (t) => {
  // Arrange
  const b = base(t, { '2026-10-06': 0 });
  b.revisar();
  assert.equal(b.dias()!.length, 1);

  // Act: octubre va antes que las relecturas
  assert.equal((await b.leerVacio()).data?.terminada, true);
  const r = b.revisar();

  // Assert
  assert.equal(listarRecuperaciones(b.db).find((x) => x.motivo === 'hueco')?.estado, 'parcial');
  assert.deepEqual(b.dias(), []);
  assert.equal(r.data?.pedidos, 0);
});

test('should_keep_warning_about_a_day_of_the_current_month_until_it_closes', async (t) => {
  // Arrange
  const b = base(t, { '2026-12-03': 0 });
  b.revisar();

  // Act
  await b.leerVacio();
  const r = b.revisar();

  // Assert: no se pide otra vez, pero el día sigue señalado.
  assert.equal(listarRecuperaciones(b.db).find((x) => x.motivo === 'hueco')!.estado, 'parcial');
  assert.equal(b.dias()!.length, 1);
  assert.equal(r.data?.pedidos, 0);

  // Act: enero, con diciembre ya cerrado y releído entero.
  guardarSyncEstado(b.db, { ...syncEstado(b.db, 'perfiles'), hasta: '2027-01-05T08:00:00Z' });
  const enero = new Date('2027-01-05T09:00:00Z');
  b.revisar(enero);
  assert.ok(b.dias()!.some((d) => d.dia === '2026-12-03'));
  for (let i = 0; i < 5; i += 1) await b.leerVacio(enero);
  b.revisar(enero);

  // Assert
  assert.ok(b.pedidos().some(([, desde, hasta]) => desde === '2026-12-01' && hasta === '2026-12-31'));
  assert.deepEqual(b.dias(), []);
});

test('should_read_the_open_month_again_after_a_week_only_while_the_gap_is_still_there', async (t) => {
  // Arrange: la lectura del día 16 no trae nada; la del 23, sí.
  const b = base(t, { '2026-12-03': 0 });
  for (let i = 0; i < 20; i += 1) b.publicar(dentroDe(i).toISOString().slice(0, 10), 8);
  let lecturas = 0;

  // Act: hasta el 4 de enero.
  const bajadas = await b.seguir(20, (url, destino, avance) => {
    if (url.includes('202612') && ++lecturas === 2) b.publicar('2026-12-03', 8);
    return conZip(SIN_NOVEDADES)(url, destino, avance);
  });

  // Assert: el 23 se rellena y ya no se vuelve a bajar hasta que diciembre cierra.
  assert.deepEqual(
    bajadas.filter((x) => x.endsWith('202612')),
    ['2026-12-16 202612', '2026-12-23 202612', '2027-01-03 202612'],
  );
});

test('should_not_download_the_open_month_again_for_each_new_gap', async (t) => {
  // Arrange: la base no tiene nada desde el día 16, así que cada laborable añade un día sospechoso.
  const b = base(t, { '2026-12-03': 0 });

  // Act
  const bajadas = await b.seguir(16, conZip(SIN_NOVEDADES));

  // Assert
  assert.deepEqual(
    bajadas.filter((x) => x.endsWith('202612')),
    ['2026-12-16 202612', '2026-12-23 202612', '2026-12-30 202612'],
  );
});

test('should_give_up_on_a_monthly_file_that_always_fails_and_free_its_place', async (t) => {
  // Arrange
  const b = base(t, { '2026-10-06': 0 });

  // Act
  const bajadas = await b.seguir(25, sinArchivo);

  // Assert: diez intentos por archivo, y no uno al día para siempre.
  const octubre = listarRecuperaciones(b.db).find((r) => r.desde === '2026-10-01')!.piezas[0]!;
  assert.equal(bajadas.filter((x) => x.endsWith('202610')).length, 10);
  assert.deepEqual([octubre.estado, octubre.intentos, octubre.proximo_intento], ['error', 10, null]);
  assert.equal(b.dias()!.length > 0, true, 'el día sigue señalado: nadie ha leído el mes');
  for (let i = 1; i <= 45; i += 1) {
    const dia = new Date(Date.parse('2026-01-01') + i * DIA_MS).toISOString().slice(0, 10);
    pedirRecuperacion(b.db, { fuente: 'agregadas', desde: dia, hasta: dia, motivo: 'manual', repetir: false }, HOY);
  }
  const cabe = { fuente: 'agregadas', desde: '2026-02-01', hasta: '2026-02-28', motivo: 'relectura' } as const;
  assert.equal(pedirRecuperacion(b.db, { ...cabe, repetir: false }, HOY).data?.pedidos, 1);
});

test('should_not_download_again_a_file_read_whole_because_one_entry_was_not_valid', async (t) => {
  // Arrange
  const b = base(t);

  // Act
  const bajadas = await b.seguir(3, conZip(RECHAZADA));

  // Assert: lo válido ya está guardado, y el archivo de un mes cerrado no cambia.
  assert.deepEqual(bajadas.sort(), ['2026-12-16 202609', '2026-12-16 202610', '2026-12-16 202611']);
  assert.ok(listarRecuperaciones(b.db).every((r) => r.estado === 'error' && r.piezas[0]!.proximo_intento === null));
});

test('should_put_first_and_keep_trying_a_month_that_someone_asks_to_read_again', async (t) => {
  // Arrange: los tres meses cerrados se dejaron de intentar.
  const b = base(t);
  await b.seguir(1, conZip(RECHAZADA));
  const noviembre = { fuente: 'perfiles', desde: '2026-11-01', hasta: '2026-11-30' } as const;
  assert.equal(siguientePiezaRecuperacion(b.db, dentroDe(90)), undefined);

  // Act
  const r = pedirRecuperacion(b.db, { ...noviembre, motivo: 'incidencia', repetir: true }, dentroDe(6));
  revisarHuecos(b.db, ['perfiles'], dentroDe(6));

  // Assert
  assert.equal(r.data?.pedidos, 1);
  const siguiente = siguientePiezaRecuperacion(b.db, dentroDe(6))!;
  assert.deepEqual([siguiente.mes, siguiente.motivo], ['2026-11', 'incidencia']);
});

test('should_stop_warning_as_soon_as_the_missing_tenders_arrive', (t) => {
  // Arrange
  const b = base(t, { '2026-12-03': 0 });
  b.revisar();
  assert.equal(b.dias()!.length, 1);

  // Act
  b.publicar('2026-12-03', 7);
  b.revisar();

  // Assert
  assert.deepEqual(b.dias(), []);
});

test('should_wait_a_few_days_after_a_month_closes_before_reading_it_again', (t) => {
  // Arrange
  const b = base(t);
  const noviembre = () => b.pedidos().some(([, desde]) => desde === '2026-11-01');
  guardarSyncEstado(b.db, { ...syncEstado(b.db, 'perfiles'), hasta: '2026-12-01T08:00:00Z' });

  // Act y Assert: el 2 de diciembre el archivo de noviembre aún puede cambiar.
  b.revisar(new Date('2026-12-02T09:00:00Z'));
  assert.equal(noviembre(), false);
  b.revisar(new Date('2026-12-03T09:00:00Z'));
  assert.equal(noviembre(), true);
});

test('should_leave_the_monthly_reread_for_the_end_of_the_queue', (t) => {
  // Arrange
  const b = base(t);
  b.revisar();
  const motivoSiguiente = () => siguientePiezaRecuperacion(b.db, dentroDe(1))?.motivo;
  assert.equal(motivoSiguiente(), 'relectura');

  // Act: alguien pide un intervalo después
  pedirRecuperacion(
    b.db,
    { fuente: 'perfiles', desde: '2026-12-01', hasta: '2026-12-02', motivo: 'manual', repetir: false },
    dentroDe(1),
  );

  // Assert
  assert.equal(motivoSiguiente(), 'manual');
});

test('should_not_take_a_gap_reread_for_a_blocked_interval_already_registered', (t) => {
  // Arrange: el hueco no se relee solo, y noviembre está pedido por si acaso, sin leer. El bloqueo se registra entero.
  const b = base(t, { '2026-12-03': 0 });
  b.revisar();
  const recuperacion = {
    ...{ desde: '2026-11-20T00:00:00Z', objetivo: '2026-12-16T00:00:00Z', siguiente: null, ultimo_avance: null },
    ...{ estado: 'bloqueada' as const, motivo: 'Corte', paginas: 1, intentos: 3, rechazadas: 0 },
  };
  guardarSyncEstado(b.db, { ...syncEstado(b.db, 'perfiles'), recuperacion });

  // Act
  const r = registrarBloqueo(b.db, 'perfiles', HOY);

  // Assert
  assert.equal(r.data?.pedidos, 1);
  assert.ok(b.pedidos().some((p) => p.join(' ') === 'perfiles 2026-11-20 2026-12-16 bloqueo_feed'));
});

test('should_leave_room_in_the_queue_and_try_again_later_when_it_is_filling_up', (t) => {
  // Arrange: 48 de las 64 plazas ocupadas.
  const b = base(t, { '2026-10-06': 0 });
  for (let i = 1; i <= 48; i += 1) {
    const dia = new Date(Date.parse('2026-01-01') + i * DIA_MS).toISOString().slice(0, 10);
    pedirRecuperacion(b.db, { fuente: 'agregadas', desde: dia, hasta: dia, motivo: 'manual', repetir: false }, HOY);
  }

  // Act
  const llena = b.revisar();
  const aMano = pedirRecuperacion(
    b.db,
    { fuente: 'perfiles', desde: '2026-12-10', hasta: '2026-12-11', motivo: 'bloqueo_feed', repetir: false },
    HOY,
  );
  b.db.exec("UPDATE recuperacion_piezas SET estado = 'parcial'");
  const libre = b.revisar();

  // Assert: el día se enseña igual, y se pide cuando hay sitio. Un bloqueo o una persona aún caben.
  assert.equal(llena.error?.code, 'conflicto');
  assert.deepEqual(aMano.data?.pedidos, 1);
  assert.equal(b.dias()!.length, 1);
  assert.equal(libre.data?.pedidos, 3);
});

test('should_look_for_gaps_on_its_own_in_the_real_worker', async (t) => {
  // Arrange: con el reloj de verdad, una fuente al día y sin una sola licitación en 90 días. La red no responde.
  const b = base(t);
  b.db.exec("DELETE FROM licitaciones; UPDATE sync_estado SET hasta = NULL WHERE fuente = 'agregadas'");
  guardarSyncEstado(b.db, { ...syncEstado(b.db, 'perfiles'), hasta: new Date().toISOString() });
  const red = path.join(b.dir, 'red.mjs');
  fs.writeFileSync(red, 'globalThis.fetch = async () => new Response(null, { status: 503 });');

  // Act
  const hilo = new Worker(new URL('../../src/dominios/licitaciones/worker.ts', import.meta.url), {
    execArgv: ['--import', 'tsx', '--import', pathToFileURL(red).href],
    workerData: datosDeIngesta(b.dir, ['perfiles', 'agregadas']),
  });
  try {
    for (let i = 0; i < 150 && b.pedidos().length < 2; i += 1) await esperar(100);
  } finally {
    await hilo.terminate();
  }

  // Assert
  assert.ok(b.dias()!.length > 40);
  assert.ok(b.pedidos().length >= 2);
  assert.ok(b.pedidos().every(([fuente, , , motivo]) => fuente === 'perfiles' && motivo === 'hueco'));
});

test('should_look_for_gaps_while_the_worker_is_loading_the_history', async (t) => {
  // Arrange: el hilo arranca sin la primera carga del feed y con años de histórico por delante, a medio segundo por archivo.
  const b = base(t);
  b.db.exec('DELETE FROM licitaciones; UPDATE sync_estado SET hasta = NULL');
  assert.equal(pedirHistorico(b.db, { fuentes: ['perfiles'], desde: 2018, repetir: false }).error, null);
  const red = path.join(b.dir, 'red.mjs');
  fs.writeFileSync(
    red,
    `globalThis.fetch = async (url) => {
      if (String(url).endsWith('.zip')) await new Promise((r) => setTimeout(r, 500));
      return new Response(null, { status: 503 });
    };`,
  );
  const cuenta = (sql: string) => b.db.prepare(sql).pluck().get() as number;

  // Act: la primera carga del feed termina con el histórico ya empezado.
  const hilo = new Worker(new URL('../../src/dominios/licitaciones/worker.ts', import.meta.url), {
    execArgv: ['--import', 'tsx', '--import', pathToFileURL(red).href],
    workerData: datosDeIngesta(b.dir, ['perfiles', 'agregadas']),
  });
  let pendientes = 0;
  try {
    const empezado = "SELECT COUNT(*) FROM historico_estado WHERE estado = 'descargando'";
    for (let i = 0; i < 150 && !cuenta(empezado); i += 1) await esperar(100);
    await esperar(300);
    guardarSyncEstado(b.db, { ...syncEstado(b.db, 'perfiles'), hasta: new Date().toISOString() });
    for (let i = 0; i < 60 && b.pedidos().length < 2; i += 1) await esperar(100);
    pendientes = cuenta("SELECT COUNT(*) FROM historico_estado WHERE estado = 'pendiente'");
  } finally {
    await hilo.terminate();
  }

  // Assert
  assert.ok(b.pedidos().length >= 2);
  assert.ok(pendientes > 0, 'y no al acabar el histórico');
});
