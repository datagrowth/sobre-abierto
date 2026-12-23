// Oportunidades › Desiertas: lo que quedó desierto en los últimos 12 meses, por lote y con los filtros de Oportunidades.
import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { abrirLicitaciones, guardarLicitacion } from '../../src/dominios/licitaciones/store.js';
import { abrirNucleo } from '../../src/nucleo/db.js';
import { desiertasQuePasan, FiltroDesiertas, listaDesiertas } from '../../src/dominios/licitaciones/desiertas/lista.js';
import {
  dejarDeSeguirDesierta,
  seguirDesierta,
  vueltaDesiertas,
} from '../../src/dominios/licitaciones/desiertas/seguimiento.js';
import { aplicarCriba, crearLotes } from '../../src/dominios/licitaciones/criba.js';
import { proponerFicha } from '../../src/dominios/licitaciones/ficha.js';
import { descartarSola } from '../../src/dominios/licitaciones/gonogo.js';
import {
  cambiarOportunidad,
  detalle,
  detalleParaAgente,
  historialDescartes,
} from '../../src/dominios/licitaciones/oportunidades.js';
import { descartarSinPliegos } from '../../src/dominios/licitaciones/pliegos.js';
import {
  descartarPorIdioma,
  descartarPorImporte,
  exigirTotal,
  FILTROS_INICIALES,
  guardarFiltros,
  pasaResuelto,
} from '../../src/dominios/licitaciones/prefiltro.js';
import { FiltroRevision, listaRevision } from '../../src/dominios/licitaciones/revision.js';
import { licitacionSintetica, resultadoSintetico, type Resultado } from '../helpers/licitacion.js';
import { escucharLocal } from '../helpers/servidorLocal.js';

const AHORA = Date.now();
const DIA = 86_400_000;
const hace = (dias: number) => new Date(AHORA - dias * DIA).toISOString().slice(0, 10);
const ORGANO = { nombre: 'Cabildo de Isla Ejemplo', nif: 'P0000002F', dir3: null, ciudad: null };

function base() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desiertas-'));
  const dbNucleo = abrirNucleo(dir);
  return { db: abrirLicitaciones(dir), dbNucleo, dir };
}

// Un resultado con su código, hace cuántos días y cuántas ofertas (null: sin dato); sin adjudicatario ni importe.
const r = (codigo: string, dias: number, ofertas: number | null, lote: string | null = null): Resultado =>
  resultadoSintetico({
    codigo,
    fecha: hace(dias),
    ofertas,
    lote,
    adjudicatario_nif: null,
    adjudicatario_nombre: null,
    importe_sin_iva: null,
  });

type Db = ReturnType<typeof base>['db'];
const contrato = (
  db: Db,
  id: string,
  resultados: Resultado[],
  cambios: Parameters<typeof licitacionSintetica>[0] = {},
) => guardarLicitacion(db, licitacionSintetica({ id, organo: ORGANO, resultados, ...cambios }));

const resumen = (db: Db, consulta = '') =>
  listaDesiertas(db, FiltroDesiertas.parse(Object.fromEntries(new URLSearchParams(consulta))), AHORA);

test('should_list_what_was_deserted_in_the_last_twelve_months_by_lot', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('3', 10, 0)]);
  contrato(db, 'p-2', [r('7', 20, 2, '1'), r('8', 20, 3, '2')], {
    lotes: [
      { id: '1', nombre: 'Lote 1: Hojas de datos', presupuesto_sin_iva: 30_000, cpvs: [] },
      { id: '2', nombre: 'Lote 2: Portátiles', presupuesto_sin_iva: 70_000, cpvs: [] },
    ],
  });
  contrato(db, 'p-3', [r('6', 30, 1)]);
  contrato(db, 'p-4', [r('3', 40, null)]);
  contrato(db, 'p-5', [r('3', 60, 0), r('8', 50, 2)]);
  contrato(db, 'p-6', [r('3', 400, 0)]);
  contrato(db, 'p-7', [r('4', 10, 0)]);
  contrato(db, 'p-8', [r('3', 10, 0)]);
  db.prepare("UPDATE licitaciones SET borrada_en = '2026-01-01T00:00:00Z' WHERE id = 'p-8'").run();

  const lista = resumen(db);

  assert.equal(lista.total, 4);
  assert.deepEqual(
    lista.items.map((i) => [i.id, i.que_paso, i.importe]),
    [
      ['p-1|', 'No se presentó nadie', 100_000],
      ['p-2|1', 'Se presentaron 2 y ninguna valió', 30_000],
      ['p-3|', 'Se presentó 1 y no valió', 100_000],
      ['p-4|', 'Sin dato de ofertas', 100_000],
    ],
  );
  const [primera, segunda] = lista.items;
  assert.equal(primera?.licitacion_id, 'p-1');
  assert.equal(primera?.lote, '');
  assert.equal(primera?.fecha, hace(10));
  assert.equal(primera?.organo, 'Cabildo de Isla Ejemplo');
  assert.equal(primera?.ofertas, 0);
  assert.equal(primera?.nombre_lote, null);
  assert.equal(segunda?.nombre_lote, 'Lote 1: Hojas de datos');
  assert.equal(segunda?.lote, '1');
  assert.equal(primera?.avisar, false);
  assert.equal(primera?.encontrada_id, null);
  assert.equal('vista_en' in (primera ?? {}), false, 'la hora en que se conoció es interna');
});

const CONTACTO = { telefono: '000 000 000', email: 'contratacion@example.com' };

test('should_give_each_row_the_contact_of_the_body_or_the_link_to_the_platform_when_it_has_none', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('3', 10, 0)], { organo: { ...ORGANO, contacto: CONTACTO }, url: 'https://example.com/p-1' });
  contrato(db, 'p-2', [r('3', 20, 0)], { url: 'https://example.com/p-2' });
  contrato(db, 'p-3', [r('3', 30, 0)], { organo: { ...ORGANO, contacto: { telefono: null, email: CONTACTO.email } } });
  contrato(db, 'p-4', [r('3', 40, 0)]);

  const filas = resumen(db).items.map((i) => [i.id, i.contacto, i.url]);

  assert.deepEqual(filas, [
    ['p-1|', CONTACTO, 'https://example.com/p-1'],
    ['p-2|', null, 'https://example.com/p-2'],
    ['p-3|', { telefono: null, email: CONTACTO.email }, null],
    ['p-4|', null, null],
  ]);
});

// Cuenta las lecturas de licitaciones que nombran esa columna: de serie `datos` (el JSON), que es lo caro de leer.
function contandoLecturas(db: Db, columna = /\bdatos\b/): { db: Db; lecturas: unknown[][] } {
  const lecturas: unknown[][] = [];
  const enlazada = (o: object, v: unknown) => (typeof v === 'function' ? v.bind(o) : v);
  const delegado = new Proxy(db, {
    get(destino, clave) {
      if (clave !== 'prepare') return enlazada(destino, Reflect.get(destino, clave));
      return (sql: string) => {
        const sentencia = destino.prepare(sql);
        // El perfil de empresa también se guarda en una columna `datos`, y es una sola fila.
        if (!columna.test(sql) || /\bperfil_empresa\b/.test(sql)) return sentencia;
        const contada: typeof sentencia = new Proxy(sentencia, {
          get(s, metodo) {
            const v = Reflect.get(s, metodo);
            // raw() devuelve la propia sentencia: sin esto, lo que se lea después no se contaría.
            if (metodo === 'raw') return () => (s.raw(), contada);
            if (metodo !== 'get' && metodo !== 'all') return enlazada(s, v);
            return (...args: unknown[]) => {
              lecturas.push(args);
              return (v as (...a: unknown[]) => unknown).apply(s, args);
            };
          },
        });
        return contada;
      };
    },
  });
  return { db: delegado, lecturas };
}

test('should_read_the_contact_only_of_the_rows_of_the_page_it_returns', () => {
  const { db } = base();
  for (let i = 1; i <= 6; i += 1)
    contrato(db, `p-${i}`, [r('3', i * 5, 0)], { organo: { ...ORGANO, contacto: CONTACTO } });
  const { db: observada, lecturas } = contandoLecturas(db);

  const pagina = listaDesiertas(observada, FiltroDesiertas.parse({ limite: '2', pagina: '2' }), AHORA);

  assert.equal(pagina.total, 6);
  assert.deepEqual(
    pagina.items.map((i) => i.id),
    ['p-3|', 'p-4|'],
  );
  assert.equal(lecturas.length, 2, 'solo las dos filas de la página');
  assert.deepEqual(
    lecturas.map((a) => a[0]),
    ['p-3', 'p-4'],
  );
  // La que se usa para el resumen por correo no lee `datos` de ninguna.
  lecturas.length = 0;
  desiertasQuePasan(observada, resumenFiltros(), { ahoraMs: AHORA });
  assert.equal(lecturas.length, 0);
});

test('should_not_fail_the_page_when_the_stored_data_of_a_row_cannot_be_read', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('3', 10, 0)], { organo: { ...ORGANO, contacto: CONTACTO } });
  db.prepare("UPDATE licitaciones SET datos = 'no es json' WHERE id = 'p-1'").run();
  contrato(db, 'p-2', [r('3', 20, 0)], { organo: { ...ORGANO, contacto: CONTACTO } });
  db.prepare('UPDATE licitaciones SET datos = \'{"organo":{"contacto":{"email":7}}}\' WHERE id = \'p-2\'').run();

  assert.deepEqual(
    resumen(db).items.map((i) => [i.id, i.contacto]),
    [
      ['p-1|', null],
      ['p-2|', null],
    ],
  );
});

test('should_not_send_the_contact_of_the_body_to_agents_nor_in_the_summary_rows', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('3', 10, 0)], { organo: { ...ORGANO, contacto: CONTACTO } });

  const delDetalle = detalle(db, 'p-1', new Date(AHORA), null).data!;
  const agente = JSON.stringify(detalleParaAgente(delDetalle, null, 'Europe/Madrid'));
  const delResumen = JSON.stringify(desiertasQuePasan(db, resumenFiltros(), { ahoraMs: AHORA }));

  assert.doesNotMatch(agente, /example\.com|000 000 000|contacto/);
  assert.match(agente, /Cabildo de Isla Ejemplo/, 'el órgano sí va');
  assert.doesNotMatch(delResumen, /example\.com|000 000 000|contacto/);
});

test('should_show_only_the_latest_result_of_a_lot_and_leave_out_future_typos', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('6', 30, 0), r('7', 10, 0)]);
  contrato(db, 'p-2', [r('3', -1, 0)]);
  contrato(db, 'p-3', [r('3', -2, 0)]);
  contrato(db, 'p-4', [r('3', -200, 0)]);

  const lista = resumen(db);

  assert.deepEqual(
    lista.items.map((i) => [i.id, i.fecha]),
    [
      ['p-2|', hace(-1)],
      ['p-1|', hace(10)],
    ],
    'mañana todavía cuenta (huso horario); más tarde, es una errata y no encabeza la lista',
  );
  assert.equal(lista.total, 2);
});

test('should_count_a_lot_as_not_deserted_when_the_same_lot_was_awarded_even_earlier', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('8', 80, 3), r('3', 20, 0)]);
  contrato(db, 'p-2', [r('8', 20, 3, '1'), r('3', 20, 0, '2')]);

  assert.deepEqual(
    resumen(db).items.map((i) => i.id),
    ['p-2|2'],
  );
});

test('should_filter_deserted_ones_like_the_prefilter', () => {
  const { db } = base();
  contrato(db, 'p-f', [r('3', 10, 0)], {
    titulo: 'Formación en hojas de cálculo',
    cpvs: ['80000000'],
    nuts: 'ES705',
    tipo_contrato: '2',
    presupuesto_sin_iva: 20_000,
  });
  contrato(db, 'p-s', [r('3', 20, 1, '1'), r('3', 20, 2, '2')], {
    titulo: 'Suministro de licencias',
    cpvs: ['48000000'],
    nuts: 'ES300',
    tipo_contrato: '1',
    presupuesto_sin_iva: 100_000,
    lotes: [
      { id: '1', nombre: 'Hojas de datos', presupuesto_sin_iva: 30_000, cpvs: ['48000000'] },
      { id: '2', nombre: 'Portátiles', presupuesto_sin_iva: 70_000, cpvs: ['30000000'] },
    ],
  });
  contrato(db, 'p-o', [r('3', 30, 0)], {
    titulo: 'Obra de la sede',
    expediente: 'OBR-2026-14',
    cpvs: ['45000000'],
    nuts: 'ES300',
    tipo_contrato: '3',
    presupuesto_sin_iva: 200_000,
  });

  const consultas: [string, string[]][] = [
    ['', ['p-f|', 'p-s|1', 'p-s|2', 'p-o|']],
    ['cpv=80', ['p-f|']],
    ['cpv=30', ['p-s|2']],
    ['palabras=hojas', ['p-f|', 'p-s|1']],
    ['excluir=obra', ['p-f|', 'p-s|1', 'p-s|2']],
    ['tipos=1', ['p-s|1', 'p-s|2']],
    ['comunidad=ES70', ['p-f|']],
    ['importe_max=50000', ['p-f|', 'p-s|1']],
    ['importe_min=50000', ['p-s|2', 'p-o|']],
    ['texto=isla hojas', ['p-f|', 'p-s|1']],
    ['texto=FORMACION calculo', ['p-f|']],
    ['texto=obr-2026-14', ['p-o|']],
    ['texto=portatiles', ['p-s|2']],
    ['texto=%21%21', ['p-f|', 'p-s|1', 'p-s|2', 'p-o|']],
    ['texto=inexistente', []],
  ];
  for (const [consulta, ids] of consultas)
    assert.deepEqual(
      resumen(db, consulta).items.map((i) => i.id),
      ids,
      consulta || 'sin filtros',
    );

  const pagina = resumen(db, 'limite=1&pagina=2');
  assert.equal(pagina.total, 4);
  assert.deepEqual(
    pagina.items.map((i) => i.id),
    ['p-s|1'],
  );
});

/** Una oferta presentada, para que haya algo con lo que comparar el tema. */
function presentada(db: Db, id: string, titulo: string, organo = ORGANO): void {
  guardarLicitacion(db, licitacionSintetica({ id, titulo, organo, cpvs: ['79310000'] }));
  db.prepare(
    "INSERT INTO propuestas (licitacion_id, lote, presentada_en, creada_en, actualizada_en) VALUES (?, '', '2026-04-01', 'x', 'x')",
  ).run(id);
}
/** Cuatro desiertas, de la más reciente a la más antigua: nada, a medias, lo nuestro y otra vez lo nuestro. */
function cuatroDesiertas(): Db {
  const { db } = base();
  const cpvs = ['45000000'];
  contrato(db, 'p-1', [r('3', 10, 0)], { titulo: 'Poda del arbolado', cpvs });
  contrato(db, 'p-2', [r('3', 20, 0)], { titulo: 'Encuestas y estudio de precios de alquiler', cpvs });
  contrato(db, 'p-3', [r('3', 30, 0)], { titulo: 'Encuestas de satisfacción a turistas', cpvs });
  contrato(db, 'p-4', [r('3', 40, 0)], { titulo: 'Servicio de encuestas de satisfacción a turistas', cpvs });
  return db;
}
const ids = (l: ReturnType<typeof resumen>) => l.items.map((i) => i.licitacion_id);

test('should_put_first_the_ones_closest_to_what_we_have_presented', () => {
  // Arrange
  const db = cuatroDesiertas();
  presentada(db, 'p-90', 'Encuestas de satisfacción a turistas');

  // Act
  const lista = resumen(db);

  // Assert: a igual afinidad, la más reciente; y cada fila dice a qué oferta se parece
  assert.equal(lista.orden, 'tematica');
  assert.deepEqual(ids(lista), ['p-3', 'p-4', 'p-2', 'p-1']);
  const valores = lista.items.map((i) => i.afinidad.valor!);
  assert.deepEqual([valores[0], valores[1], valores[3]], [60, 60, 0]);
  assert.ok(valores[2]! > 0 && valores[2]! < 60, String(valores[2]));
  assert.match(lista.items[0]!.afinidad.detalle, /«Encuestas de satisfacción a turistas»/);
});

test('should_order_the_deserted_ones_as_asked', () => {
  // Arrange
  const db = cuatroDesiertas();
  presentada(db, 'p-90', 'Encuestas de satisfacción a turistas');

  // Act y Assert
  assert.deepEqual(ids(resumen(db, 'orden=fecha.desc')), ['p-1', 'p-2', 'p-3', 'p-4']);
  assert.deepEqual(ids(resumen(db, 'orden=fecha.asc')), ['p-4', 'p-3', 'p-2', 'p-1']);
  assert.deepEqual(ids(resumen(db, 'orden=tematica.asc')), ['p-1', 'p-2', 'p-3', 'p-4']);
  assert.equal(resumen(db, 'orden=fecha.desc').orden, 'fecha');
  assert.equal(FiltroDesiertas.safeParse({ orden: 'importe.asc' }).success, false);
});

test('should_keep_the_order_of_the_whole_list_from_page_to_page', () => {
  // Arrange
  const db = cuatroDesiertas();
  presentada(db, 'p-90', 'Encuestas de satisfacción a turistas');

  // Act
  const paginas = ['1', '2'].flatMap((pagina) => ids(resumen(db, `limite=2&pagina=${pagina}`)));

  // Assert
  assert.deepEqual(paginas, ['p-3', 'p-4', 'p-2', 'p-1']);
});

test('should_leave_out_the_ones_under_the_minimum_affinity_and_count_the_rest', () => {
  // Arrange
  const db = cuatroDesiertas();
  presentada(db, 'p-90', 'Encuestas de satisfacción a turistas');

  // Act
  const lista = resumen(db, 'afinidad_min=60&limite=1');

  // Assert: el total es el de las que pasan, no el de la página
  assert.equal(lista.total, 2);
  assert.deepEqual(ids(lista), ['p-3']);
  assert.equal(resumen(db).total, 4, 'sin pedirlo, no filtra');
  for (const mal of ['0', '101', '3.5', 'x'])
    assert.equal(FiltroDesiertas.safeParse({ afinidad_min: mal }).success, false, mal);
});

test('should_put_last_the_ones_without_data_whatever_the_order_and_never_over_a_minimum', () => {
  // Arrange: la más reciente está en catalán y sin CPV, y todo lo presentado, en español
  const db = cuatroDesiertas();
  contrato(db, 'p-0', [r('3', 5, 0)], { titulo: 'Servei de manteniment dels ascensors de les escoles', cpvs: [] });
  presentada(db, 'p-90', 'Encuestas de satisfacción a turistas');

  // Act y Assert
  const deTodas = resumen(db);
  assert.equal(deTodas.items.at(-1)!.afinidad.valor, null);
  assert.deepEqual(ids(deTodas), ['p-3', 'p-4', 'p-2', 'p-1', 'p-0']);
  assert.deepEqual(ids(resumen(db, 'orden=tematica.asc')), ['p-1', 'p-2', 'p-3', 'p-4', 'p-0']);
  assert.deepEqual(ids(resumen(db, 'orden=fecha.desc')), ['p-0', 'p-1', 'p-2', 'p-3', 'p-4']);
  const conMinima = resumen(db, 'afinidad_min=1');
  assert.deepEqual([conMinima.total, ids(conMinima)], [3, ['p-3', 'p-4', 'p-2']]);
});

test('should_measure_only_the_page_when_it_goes_by_date', () => {
  // Arrange: el órgano de las que se miden se lee aparte, así que esa lectura dice cuántas son
  const db = cuatroDesiertas();
  presentada(db, 'p-90', 'Encuestas de satisfacción a turistas');
  const { db: observada, lecturas } = contandoLecturas(db, /^SELECT rowid, organo_norm\b/);
  const pide = (consulta: Record<string, string>) => {
    lecturas.length = 0;
    listaDesiertas(observada, FiltroDesiertas.parse({ limite: '1', ...consulta }), AHORA);
    return lecturas.map(([filas]) => (JSON.parse(String(filas)) as number[]).length);
  };

  // Act y Assert
  assert.deepEqual(pide({ orden: 'fecha.desc' }), [1], 'por fecha, solo la que se ve');
  assert.deepEqual(pide({ orden: 'fecha.desc', afinidad_min: '1' }), [4], 'con una mínima hay que medirlas todas');
  assert.deepEqual(pide({ orden: 'tematica.desc' }), [4], 'por temática, también');
});

// Con esta cantidad de títulos, lo que pesa cada palabra se guarda unas horas; con menos se calcula cada vez.
function conTitulosCorrientes(db: Db): void {
  const poner = db.prepare(
    "INSERT INTO licitaciones (id, atom_id, fuente, expediente, titulo, estado, actualizada_en, organo_nombre, cpvs, datos, vista_en) VALUES (?, ?, 'perfiles', ?, ?, 'RES', '2020-01-01', 'Órgano', '', '{}', '2020-01-01')",
  );
  db.transaction(() => {
    for (let i = 0; i < 5_000; i += 1) poner.run(`t-${i}`, `t-${i}`, `T-${i}`, `Mantenimiento de la sede ${i}`);
  })();
}

test('should_not_measure_again_what_has_not_changed', () => {
  // Arrange: la lista se recarga con cada filtro y cada aviso en vivo
  const db = cuatroDesiertas();
  presentada(db, 'p-90', 'Encuestas de satisfacción a turistas');
  conTitulosCorrientes(db);
  const { db: observada, lecturas } = contandoLecturas(db, /^SELECT rowid, organo_norm\b/);
  const medidas = () => {
    lecturas.length = 0;
    listaDesiertas(observada, FiltroDesiertas.parse({}), AHORA);
    return lecturas.map(([filas]) => (JSON.parse(String(filas)) as number[]).length);
  };

  // Act y Assert
  assert.deepEqual(medidas(), [4]);
  assert.deepEqual(medidas(), [], 'nada ha cambiado');
  db.prepare("UPDATE licitaciones SET titulo = 'Encuestas a turistas' WHERE id = 'p-1'").run();
  assert.deepEqual(medidas(), [1], 'solo la que ha cambiado');
});

test('should_measure_again_after_presenting_something_new', () => {
  // Arrange
  const db = cuatroDesiertas();
  presentada(db, 'p-90', 'Encuestas de satisfacción a turistas');
  conTitulosCorrientes(db);
  const afinidadDe = (id: string) => resumen(db).items.find((i) => i.licitacion_id === id)!.afinidad;
  const { titulo } = db.prepare("SELECT titulo FROM licitaciones WHERE id = 'p-1'").get() as { titulo: string };
  const antes = afinidadDe('p-1').valor!;

  // Act
  presentada(db, 'p-91', titulo);

  // Assert
  assert.ok(afinidadDe('p-1').valor! > antes, `antes ${antes}, después ${afinidadDe('p-1').valor}`);
});

test('should_go_by_date_when_there_is_nothing_to_compare_with', () => {
  // Arrange: ni perfil de empresa ni nada presentado
  const db = cuatroDesiertas();

  // Act
  const lista = resumen(db);

  // Assert
  assert.equal(lista.orden, 'fecha');
  assert.deepEqual(ids(lista), ['p-1', 'p-2', 'p-3', 'p-4']);
  assert.equal(lista.items[0]!.afinidad.valor, null);
});

test('should_measure_the_lot_that_was_deserted_and_not_the_others', () => {
  // Arrange: el contrato es de todo un poco y quedaron desiertos dos lotes
  const { db } = base();
  contrato(db, 'p-1', [r('3', 10, 0, '1'), r('3', 10, 0, '2')], {
    titulo: 'Asistencia para la feria',
    lotes: [
      { id: '1', nombre: 'Lote 1: Montaje de carpas y escenarios', presupuesto_sin_iva: 30_000, cpvs: ['45000000'] },
      {
        id: '2',
        nombre: 'Lote 2: Encuestas de satisfacción a turistas',
        presupuesto_sin_iva: 30_000,
        cpvs: ['45000000'],
      },
    ],
  });
  presentada(db, 'p-90', 'Encuestas de satisfacción a turistas');

  // Act y Assert
  assert.deepEqual(
    resumen(db).items.map((i) => [i.lote, i.afinidad.valor]),
    [
      ['2', 60],
      ['1', 0],
    ],
  );
});

test('should_not_take_the_town_as_the_subject_when_the_organ_is_a_post', () => {
  // Arrange: en las plataformas agregadas el órgano puede ser un cargo y el ayuntamiento, su superior
  const { db } = base();
  const alcaldia = { nombre: 'Alcaldía', nif: null, dir3: null, ciudad: null, superior: 'Ayuntamiento de Villaverde' };
  contrato(db, 'p-1', [r('3', 10, 0)], { titulo: 'Limpieza de Villaverde', organo: alcaldia, cpvs: ['45000000'] });
  presentada(db, 'p-90', 'Página web de Villaverde', { ...ORGANO, nombre: 'Ayuntamiento de Villaverde' });

  // Act y Assert
  assert.equal(resumen(db).items[0]!.afinidad.valor, 0);
});

test('should_not_take_the_town_as_the_subject_when_the_organ_depends_on_the_council', () => {
  // Arrange: el área no es un cargo, pero de qué ayuntamiento es solo lo dice su superior
  const { db } = base();
  const area = {
    nombre: 'Área de Cultura',
    nif: null,
    dir3: null,
    ciudad: null,
    superior: 'Ayuntamiento de Villaverde',
  };
  contrato(db, 'p-1', [r('3', 10, 0)], { titulo: 'Teatro de Villaverde', organo: area, cpvs: ['45000000'] });
  presentada(db, 'p-90', 'Página web de Villaverde', { ...ORGANO, nombre: 'Ayuntamiento de Villaverde' });

  // Act y Assert
  assert.equal(resumen(db).items[0]!.afinidad.valor, 0);
});

test('should_not_change_the_summary_by_mail', () => {
  // Arrange
  const db = cuatroDesiertas();
  const deCorreo = () =>
    desiertasQuePasan(db, { ...FILTROS_INICIALES, cpv_prefijos: [], palabras: [] }, { ahoraMs: AHORA });
  const antes = deCorreo();

  // Act
  presentada(db, 'p-90', 'Encuestas de satisfacción a turistas');

  // Assert: la más reciente primero, y sin la afinidad
  assert.deepEqual(deCorreo(), antes);
  assert.equal(antes[0]?.licitacion_id, 'p-1');
  assert.equal('afinidad' in antes[0]!, false);
});

test('should_apply_the_prefilter_rules_to_a_resolved_one_without_asking_for_a_deadline', () => {
  const x = {
    titulo: 'Análisis de datos',
    nombre_lote: null,
    tipo_contrato: '2',
    nuts: 'ES705',
    cpvs: ',72000000,',
    importe: 50_000,
  };
  assert.equal(pasaResuelto(FILTROS_INICIALES, x), true);
  assert.equal(pasaResuelto(FILTROS_INICIALES, { ...x, tipo_contrato: '1' }), false);
  assert.equal(pasaResuelto(FILTROS_INICIALES, { ...x, cpvs: ',45000000,', titulo: 'Obra' }), false);
  assert.equal(pasaResuelto(FILTROS_INICIALES, { ...x, cpvs: ',45000000,', nombre_lote: 'Cuadro de mando' }), true);
  assert.equal(pasaResuelto({ ...FILTROS_INICIALES, excluir_palabras: ['análisis'] }, x), false);
  assert.equal(pasaResuelto({ ...FILTROS_INICIALES, nuts_prefijos: ['ES30'] }, x), false);
  assert.equal(pasaResuelto({ ...FILTROS_INICIALES, importe_max: 10_000 }, x), false);
  assert.equal(pasaResuelto({ ...FILTROS_INICIALES, importe_max: 10_000 }, { ...x, importe: null }), true);
  const catalan = { ...x, titulo: 'Servei de manteniment i suport de la plataforma de dades' };
  assert.equal(pasaResuelto(FILTROS_INICIALES, catalan), true);
  assert.equal(pasaResuelto({ ...FILTROS_INICIALES, excluir_idiomas: ['ca'] }, catalan), false);
});

// Sin tema ni tipo: pasa cualquier desierta.
const resumenFiltros = () => ({ ...FILTROS_INICIALES, cpv_prefijos: [], palabras: [], tipos_contrato: [] });

test('should_keep_only_what_the_platform_knew_since_a_given_moment', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('3', 10, 0)]);
  contrato(db, 'p-2', [r('3', 12, 0)]);
  contrato(db, 'p-3', [r('3', 12, 0)]);
  const vista = (id: string, cuando: string | null) =>
    db.prepare('UPDATE adjudicaciones SET vista_en = ? WHERE licitacion_id = ?').run(cuando, id);
  vista('p-1', new Date(AHORA - 2 * DIA).toISOString());
  vista('p-2', new Date(AHORA - 11 * DIA).toISOString());
  vista('p-3', null);
  const desde = new Date(AHORA - 5 * DIA).toISOString();

  const nuevas = desiertasQuePasan(db, resumenFiltros(), { ahoraMs: AHORA, conocidaDesde: desde });

  assert.deepEqual(
    nuevas.map((i) => i.id),
    ['p-1|'],
    'p-3 no tiene hora vista y su día oficial es anterior',
  );
  assert.equal(desiertasQuePasan(db, resumenFiltros(), { ahoraMs: AHORA }).length, 3);
});

test('should_mark_the_ones_someone_asked_to_be_told_about', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('3', 10, 0)]);
  contrato(db, 'p-2', [r('3', 20, 0, '1')], {
    lotes: [{ id: '1', nombre: 'Uno', presupuesto_sin_iva: 5_000, cpvs: [] }],
  });
  contrato(db, 'p-3', [r('3', 30, 0)]);
  const seguir = db.prepare(
    `INSERT INTO desiertas_seguidas (licitacion_id, lote, desierta_en, usuario_id, creada_en, encontrada_id)
    VALUES (?, ?, ?, 1, ?, ?)`,
  );
  seguir.run('p-1', '', hace(10), new Date(AHORA).toISOString(), null);
  seguir.run('p-2', '1', hace(20), new Date(AHORA).toISOString(), 'p-nueva');

  assert.deepEqual(
    resumen(db).items.map((i) => [i.id, i.avisar, i.encontrada_id]),
    [
      ['p-1|', true, null],
      ['p-2|1', true, 'p-nueva'],
      ['p-3|', false, null],
    ],
  );
});

const HORA = 3_600_000;
// Para lo que depende de si dos búsquedas caen en el mismo día.
const MEDIODIA = Date.parse(`${hace(0)}T12:00:00Z`);
// Un reloj parado: la vuelta no llega a su tope de tiempo por lenta que vaya la máquina.
const PARADO = () => 0;
const TITULO = 'Cuadros de mando para la gestión del agua';
// Una licitación abierta del mismo órgano, publicada ayer, que cierra en 20 días y con el título de la desierta.
const sale = (db: Db, id: string, cambios: Parameters<typeof licitacionSintetica>[0] = {}) =>
  contrato(db, id, [], {
    estado: 'PUB',
    titulo: TITULO,
    publicada_en: hace(1),
    actualizada_en: `${hace(1)}T10:00:00Z`,
    fecha_limite: `${hace(-20)}T14:00:00`,
    ...cambios,
  });
const porRevisar = (db: Db, consulta: Record<string, string> = {}, ms = AHORA) =>
  listaRevision(db, FiltroRevision.parse(consulta), ms, null, false).items;

type Op = {
  estado: string;
  desierta_de: string | null;
  reaparecida_en: string | null;
  motivo_descarte: string | null;
  descarte_automatico: number;
};
const op = (db: Db, id: string) =>
  db
    .prepare(
      `SELECT estado, desierta_de, reaparecida_en, motivo_descarte, descarte_automatico FROM oportunidades
    WHERE licitacion_id = ?`,
    )
    .get(id) as Op | undefined;
const crearOp = (db: Db, id: string, estado = 'nueva') =>
  db
    .prepare(
      "INSERT INTO oportunidades (licitacion_id, estado, creada_en, actualizada_en) VALUES (?, ?, '2026-01-01T00:00:00.000Z', 'x')",
    )
    .run(id, estado);
const seguida = (db: Db, id: string) =>
  db
    .prepare(
      'SELECT desierta_en, usuario_id, buscada_en, encontrada_id, encontrada_en FROM desiertas_seguidas WHERE licitacion_id = ?',
    )
    .get(id) as {
    desierta_en: string;
    usuario_id: number | null;
    buscada_en: string | null;
    encontrada_id: string | null;
    encontrada_en: string | null;
  };
const reapariciones = (db: Db) =>
  (
    db.prepare("SELECT recurso, datos FROM eventos WHERE tipo = 'licitacion.desierta_reaparece' ORDER BY id").all() as {
      recurso: string;
      datos: string;
    }[]
  ).map((e) => [e.recurso, JSON.parse(e.datos) as unknown]);

test('should_bring_a_deserted_contract_back_to_review_when_it_is_published_again', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('3', 30, 0)], { titulo: TITULO });
  assert.equal(seguirDesierta(db, { licitacion_id: 'p-nada', lote: '' }, 1, AHORA).error?.code, 'not_found');
  assert.equal(seguirDesierta(db, { licitacion_id: 'p-1', lote: '' }, 1, AHORA).error, null);
  assert.equal(vueltaDesiertas(db, AHORA), 0, 'aún no ha salido');
  sale(db, 'p-2');
  sale(db, 'p-3', { titulo: 'Reparación de ascensores' });
  assert.equal(vueltaDesiertas(db, AHORA + 30 * 60_000), 0, 'se busca una vez por hora');
  assert.equal(vueltaDesiertas(db, AHORA + 2 * HORA), 1);
  // Entra aunque los filtros de la lista no la dejaran pasar.
  const lista = (ms: number) => porRevisar(db, { cpv: '45' }, ms);
  assert.deepEqual(
    lista(AHORA).map((x) => [x.id, x.desierta_de]),
    [['p-2', 'p-1']],
  );
  assert.deepEqual(lista(AHORA + 30 * DIA), [], 'cerrado el plazo, deja Por revisar');
  const [d] = listaDesiertas(db, FiltroDesiertas.parse({}), AHORA).items;
  assert.deepEqual([d!.avisar, d!.encontrada_id], [true, 'p-2']);

  assert.deepEqual(porRevisar(db, { valoracion: 'solo_precio' }), [], 'el filtro de qué puntúa sí se le aplica');
  assert.deepEqual(reapariciones(db), [['p-2', { de: 'p-1', lote: '' }]]);
  assert.deepEqual(
    db.prepare("SELECT motivo_prefiltro AS m, rescatada AS r FROM oportunidades WHERE licitacion_id = 'p-2'").get(),
    { m: 'quedó desierta antes', r: 1 },
  );
});

test('should_follow_a_deserted_contract_once_and_stop_when_asked', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('6', 60, 1), r('7', 30, 0)], { titulo: TITULO });
  contrato(db, 'p-2', [r('8', 30, 2)]);
  contrato(db, 'p-3', [r('3', 400, 0)]);
  contrato(db, 'p-4', [r('3', 30, 0)]);
  db.prepare("UPDATE licitaciones SET borrada_en = '2026-01-01T00:00:00Z' WHERE id = 'p-4'").run();
  contrato(db, 'p-5', [r('3', 30, 0)], { organo: { nombre: '', nif: null, dir3: null, ciudad: null } });
  const una = { licitacion_id: 'p-1', lote: '' };

  for (const id of ['p-2', 'p-3', 'p-4'])
    assert.equal(seguirDesierta(db, { licitacion_id: id, lote: '' }, 1, AHORA).error?.code, 'not_found', id);
  assert.equal(seguirDesierta(db, { ...una, lote: '9' }, 1, AHORA).error?.code, 'not_found', 'ese lote no');
  assert.equal(seguirDesierta(db, { licitacion_id: 'p-5', lote: '' }, 1, AHORA).error?.code, 'invalid_input');
  assert.deepEqual(seguirDesierta(db, una, 7, AHORA).data, { seguida: true });
  assert.deepEqual(seguirDesierta(db, una, 8, AHORA).data, { seguida: true });

  assert.equal(seguida(db, 'p-1').desierta_en, hace(30), 'la fecha de la lista');
  assert.equal(seguida(db, 'p-1').usuario_id, 7);
  assert.deepEqual(dejarDeSeguirDesierta(db, una).data, { seguida: false });
  assert.equal(dejarDeSeguirDesierta(db, una).error?.code, 'not_found');
  sale(db, 'p-6');
  assert.equal(vueltaDesiertas(db, AHORA), 0);
});

test('should_keep_looking_after_a_match_that_may_be_wrong', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('3', 30, 0)], { titulo: TITULO });
  seguirDesierta(db, { licitacion_id: 'p-1', lote: '' }, 1, AHORA);
  sale(db, 'p-2');
  assert.equal(vueltaDesiertas(db, AHORA), 1);
  assert.equal(seguida(db, 'p-1').encontrada_id, 'p-2');

  sale(db, 'p-3', { publicada_en: hace(0), actualizada_en: `${hace(0)}T10:00:00Z` });
  assert.equal(vueltaDesiertas(db, AHORA + 3 * HORA), 1);

  assert.deepEqual([op(db, 'p-2')?.desierta_de, op(db, 'p-3')?.desierta_de], ['p-1', 'p-1']);
  assert.equal(seguida(db, 'p-1').encontrada_id, 'p-3');
  assert.equal(reapariciones(db).length, 2, 'una vez por licitación, no en cada vuelta');

  // La búsqueda solo mira lo visto desde la anterior: si ahí solo está la más antigua, no sustituye a la reciente.
  db.prepare("UPDATE licitaciones SET vista_en = ? WHERE id = 'p-2'").run(new Date(AHORA + 3 * HORA).toISOString());
  assert.equal(vueltaDesiertas(db, AHORA + 5 * HORA), 0);
  assert.equal(seguida(db, 'p-1').encontrada_id, 'p-3');
});

test('should_undo_what_hermes_discarded_but_not_what_a_person_decided', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('3', 30, 0)], { titulo: TITULO });
  for (const id of ['p-2', 'p-3', 'p-4']) {
    sale(db, id);
    crearOp(db, id);
  }
  db.prepare("UPDATE licitaciones SET vista_en = ? WHERE id <> 'p-1'").run(new Date(AHORA - 20 * DIA).toISOString());
  db.prepare(
    "UPDATE oportunidades SET veredicto_ia = 'descartar', responsable_id = 5, solo_precio_en = 'a', sin_memoria_en = 'b', notas = 'n'",
  ).run();
  assert.equal(descartarSola(db, 'p-2', 'Fuera de rango', 'filtros'), true);
  cambiarOportunidad(db, 'p-3', { estado: 'descartada', motivo_descarte: 'No nos interesa' }, 'Persona A');
  cambiarOportunidad(db, 'p-4', { estado: 'en_preparacion' }, 'Persona A');
  const antes = [op(db, 'p-3'), op(db, 'p-4')];
  seguirDesierta(db, { licitacion_id: 'p-1', lote: '' }, 1, AHORA);

  assert.equal(vueltaDesiertas(db, AHORA), 3);

  assert.deepEqual(op(db, 'p-2'), {
    estado: 'nueva',
    desierta_de: 'p-1',
    reaparecida_en: new Date(AHORA).toISOString(),
    motivo_descarte: null,
    descarte_automatico: 0,
  });
  assert.deepEqual(
    [op(db, 'p-3'), op(db, 'p-4')],
    antes.map((x) => ({ ...x, desierta_de: 'p-1' })),
    'lo que decidió una persona solo gana la marca',
  );
  assert.deepEqual(
    historialDescartes(db, 'p-2')
      .map((h) => h.accion)
      .sort(),
    ['descartada', 'recuperada'],
  );
  assert.equal(historialDescartes(db, 'p-3').length, 1);
  assert.deepEqual(
    db
      .prepare(
        "SELECT responsable_id, solo_precio_en, sin_memoria_en, notas FROM oportunidades WHERE licitacion_id = 'p-2'",
      )
      .get(),
    { responsable_id: 5, solo_precio_en: 'a', sin_memoria_en: 'b', notas: 'n' },
  );

  assert.equal(descartarSola(db, 'p-2', 'Fuera de rango', 'filtros'), false);
  assert.deepEqual(
    porRevisar(db).map((x) => [x.id, x.apagada]),
    [['p-2', false]],
  );

  // Si después la descarta una persona, se queda descartada.
  cambiarOportunidad(db, 'p-2', { estado: 'descartada', motivo_descarte: 'Ahora no' }, 'Persona A');
  db.prepare('UPDATE desiertas_seguidas SET buscada_en = NULL').run();
  assert.equal(vueltaDesiertas(db, AHORA), 0);
  assert.equal(op(db, 'p-2')?.estado, 'descartada');
});

test('should_not_let_any_automatic_discard_hide_a_reappeared_one', () => {
  const { db } = base();
  const catalan = 'Servei de manteniment i suport de la plataforma de dades';
  contrato(db, 'p-1', [r('3', 30, 0)], { titulo: catalan });
  // p-3, con el mismo título y sin la marca: los mismos descartes sí la alcanzan.
  const testigo = (id: string) => {
    sale(db, id, { titulo: catalan, presupuesto_sin_iva: 900_000 });
    crearOp(db, id);
  };
  sale(db, 'p-2', { titulo: catalan, presupuesto_sin_iva: 900_000 });
  crearOp(db, 'p-2', 'candidata');
  const [lote] = crearLotes(db, 10);
  seguirDesierta(db, { licitacion_id: 'p-1', lote: '' }, 1, AHORA);
  assert.equal(vueltaDesiertas(db, AHORA), 1);
  assert.equal(op(db, 'p-2')?.estado, 'nueva', 'sale de Sin cribar');

  const veredicto = { id: 'p-2', veredicto: 'descartar' as const, motivo: 'Fuera de sector', confianza: 0.9 };
  assert.equal(aplicarCriba(db, { lote: lote!, veredictos: [veredicto] }).error, null);
  assert.equal(op(db, 'p-2')?.estado, 'nueva', 'la criba que ya estaba en marcha');

  testigo('p-3');
  guardarFiltros(db, { ...FILTROS_INICIALES, excluir_idiomas: ['ca'] });
  assert.equal(descartarPorIdioma(db), 1, 'idioma');
  testigo('p-4');
  guardarFiltros(db, { ...FILTROS_INICIALES, importe_max: 500_000 });
  assert.equal(descartarPorImporte(db), 1, 'importe');
  assert.equal(exigirTotal(db, 'p-2', 'Hay que ir a todos los lotes', 'placsp'), false, 'total');
  testigo('p-5');
  assert.equal(descartarSinPliegos(db), 1, 'sin pliegos');
  assert.deepEqual(
    ['p-2', 'p-3', 'p-4', 'p-5'].map((id) => op(db, id)?.estado),
    ['nueva', 'descartada', 'descartada', 'descartada'],
  );
});

test('should_give_the_same_opinion_in_the_record_and_in_the_list', async () => {
  const { db } = base();
  contrato(db, 'p-1', [r('3', 30, 0)], { titulo: TITULO });
  sale(db, 'p-2');
  crearOp(db, 'p-2');
  db.prepare("UPDATE oportunidades SET veredicto_ia = 'descartar'").run();
  const ficha = {
    id: 'p-2',
    resumen: 'Servicio de cuadros de mando para la gestión del agua durante dos años.',
    requisitos: [],
    criterios: [],
    documentacion: [],
    hitos: [],
    garantias: [],
    penalizaciones: [],
    riesgos: [],
    recomendacion: { decision: 'go' as const, motivo: 'Encaja con lo que hace la empresa.' },
  };
  assert.equal((await proponerFicha(db, ficha, 'hermes')).error, null);
  seguirDesierta(db, { licitacion_id: 'p-1', lote: '' }, 1, AHORA);
  assert.equal(vueltaDesiertas(db, AHORA), 1);

  const [enLista] = porRevisar(db);
  const tematica = (e: { componentes: { clave: string; valor: number | null }[] } | null | undefined) =>
    e?.componentes.find((c) => c.clave === 'tematica')?.valor;

  assert.equal(enLista?.opinion, 'interesa', 'manda la ficha, no la criba que la descartó');
  assert.equal(tematica(detalle(db, 'p-2', new Date(AHORA), null).data?.encaje), tematica(enLista?.encaje));
});

test('should_stop_looking_after_twelve_months', () => {
  const { db } = base();
  // p-1 se siguió cuando aún no tenía 12 meses; p-2 sigue dentro.
  contrato(db, 'p-1', [r('3', 395, 0)], { titulo: TITULO });
  contrato(db, 'p-2', [r('3', 330, 0)], { titulo: 'Reparación de ascensores' });
  for (const id of ['p-1', 'p-2'])
    assert.equal(seguirDesierta(db, { licitacion_id: id, lote: '' }, 1, AHORA - 60 * DIA).error, null);
  sale(db, 'p-3');
  sale(db, 'p-4', { titulo: 'Reparación de ascensores' });

  assert.equal(vueltaDesiertas(db, AHORA, PARADO), 1);

  assert.deepEqual([op(db, 'p-3'), op(db, 'p-4')?.desierta_de], [undefined, 'p-2']);
});

test('should_not_look_while_a_later_version_says_it_was_awarded', () => {
  const { db } = base();
  const version = (codigo: string, dias: number) =>
    contrato(db, 'p-1', [r(codigo, 30, 0)], { titulo: TITULO, actualizada_en: `${hace(dias)}T10:00:00Z` });
  version('3', 30);
  seguirDesierta(db, { licitacion_id: 'p-1', lote: '' }, 1, AHORA);
  version('8', 20);
  sale(db, 'p-2');

  assert.equal(vueltaDesiertas(db, MEDIODIA), 0);
  assert.equal(op(db, 'p-2'), undefined);
  assert.equal(seguida(db, 'p-1').buscada_en, new Date(MEDIODIA).toISOString(), 'se apunta y se conserva');

  version('3', 10);
  assert.equal(vueltaDesiertas(db, MEDIODIA + DIA), 1, 'vuelve a ser desierta');
});

test('should_find_the_next_day_what_was_already_known_and_starts_to_match', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('3', 30, 0)], { titulo: TITULO });
  seguirDesierta(db, { licitacion_id: 'p-1', lote: '' }, 1, AHORA);
  sale(db, 'p-previo', { estado: 'PRE', publicada_en: null, actualizada_en: `${hace(40)}T10:00:00Z` });
  sale(db, 'p-titulo', { titulo: 'Reparación de ascensores' });
  sale(db, 'p-retirada');
  db.prepare("UPDATE licitaciones SET borrada_en = 'x' WHERE id = 'p-retirada'").run();
  db.prepare('UPDATE licitaciones SET vista_en = ?').run(`${hace(40)}T10:00:00.000Z`);
  assert.equal(vueltaDesiertas(db, MEDIODIA), 0);

  for (const id of ['p-previo', 'p-titulo', 'p-retirada']) sale(db, id, { actualizada_en: `${hace(0)}T10:00:00Z` });

  assert.equal(vueltaDesiertas(db, MEDIODIA + 2 * HORA), 0, 'el resto del día solo se mira lo recién visto');
  assert.equal(vueltaDesiertas(db, MEDIODIA + DIA), 3);
  assert.equal(vueltaDesiertas(db, MEDIODIA + 2 * DIA), 0, 'ni marca ni evento repetidos');
  assert.deepEqual(
    reapariciones(db)
      .map(([id]) => id)
      .sort(),
    ['p-previo', 'p-retirada', 'p-titulo'],
  );
});

test('should_not_count_as_open_what_is_past_its_deadline', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('3', 30, 0)], { titulo: TITULO });
  seguirDesierta(db, { licitacion_id: 'p-1', lote: '' }, 1, AHORA);
  sale(db, 'p-2', { fecha_limite: `${hace(2)}T14:00:00` });

  assert.equal(vueltaDesiertas(db, MEDIODIA), 0);
  assert.deepEqual([op(db, 'p-2'), reapariciones(db), seguida(db, 'p-1').encontrada_id], [undefined, [], null]);

  sale(db, 'p-2', { actualizada_en: `${hace(0)}T10:00:00Z` });
  assert.equal(vueltaDesiertas(db, MEDIODIA + DIA), 1, 'le amplían el plazo');
});

test('should_point_to_one_still_open_when_the_previous_match_was_withdrawn', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('3', 30, 0)], { titulo: TITULO });
  seguirDesierta(db, { licitacion_id: 'p-1', lote: '' }, 1, AHORA);
  sale(db, 'p-2');
  assert.equal(vueltaDesiertas(db, MEDIODIA), 1);
  db.prepare("UPDATE licitaciones SET borrada_en = 'x' WHERE id = 'p-2'").run();
  assert.equal(vueltaDesiertas(db, MEDIODIA + DIA), 0);
  assert.equal(seguida(db, 'p-1').encontrada_id, 'p-2', 'sin otra, se queda');

  sale(db, 'p-3');
  assert.equal(vueltaDesiertas(db, MEDIODIA + 2 * DIA), 1);
  assert.equal(seguida(db, 'p-1').encontrada_id, 'p-3', 'de la misma fecha, pero abierta');
});

test('should_keep_the_date_it_was_found_when_it_goes_back_to_one_already_known', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('3', 30, 0)], { titulo: TITULO });
  seguirDesierta(db, { licitacion_id: 'p-1', lote: '' }, 1, AHORA);
  const en = (ms: number) => new Date(ms).toISOString();
  const encontrada = () => [seguida(db, 'p-1').encontrada_id, seguida(db, 'p-1').encontrada_en];
  sale(db, 'p-b');
  assert.equal(vueltaDesiertas(db, MEDIODIA), 1);
  assert.deepEqual(encontrada(), ['p-b', en(MEDIODIA)]);
  sale(db, 'p-a', { publicada_en: hace(0), actualizada_en: `${hace(0)}T10:00:00Z` });
  assert.equal(vueltaDesiertas(db, MEDIODIA + DIA), 1);
  assert.deepEqual(encontrada(), ['p-a', en(MEDIODIA + DIA)], 'la nueva sí cambia la fecha');

  db.prepare("UPDATE licitaciones SET estado = 'EV' WHERE id = 'p-a'").run();

  assert.equal(vueltaDesiertas(db, MEDIODIA + 2 * DIA), 0);
  assert.deepEqual(encontrada(), ['p-b', en(MEDIODIA + DIA)], 'ya se conocía: no es un hallazgo de hoy');
});

test('should_point_to_one_still_open_when_the_previous_match_is_past_its_deadline', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('3', 30, 0)], { titulo: TITULO });
  seguirDesierta(db, { licitacion_id: 'p-1', lote: '' }, 1, AHORA);
  sale(db, 'p-b');
  // La más reciente, que cierra mañana.
  sale(db, 'p-a', {
    publicada_en: hace(0),
    actualizada_en: `${hace(0)}T10:00:00Z`,
    fecha_limite: `${hace(-1)}T14:00:00`,
  });
  assert.equal(vueltaDesiertas(db, MEDIODIA), 2);
  assert.equal(seguida(db, 'p-1').encontrada_id, 'p-a');

  assert.equal(vueltaDesiertas(db, MEDIODIA + 2 * DIA), 0);

  assert.equal(seguida(db, 'p-1').encontrada_id, 'p-b', 'sigue PUB, pero ya no se puede presentar oferta');
});

test('should_bring_back_a_marked_one_that_an_older_version_discarded_by_itself', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('3', 30, 0)], { titulo: TITULO });
  seguirDesierta(db, { licitacion_id: 'p-1', lote: '' }, 1, AHORA);
  for (const id of ['p-2', 'p-3']) sale(db, id);
  assert.equal(vueltaDesiertas(db, MEDIODIA), 2);
  // Esa versión no conoce la marca: descarta p-2 sola. p-3 la descarta una persona.
  db.prepare(
    `UPDATE oportunidades SET estado = 'descartada', descarte_automatico = 1, motivo_descarte = 'Fuera de rango'
    WHERE licitacion_id = 'p-2'`,
  ).run();
  cambiarOportunidad(db, 'p-3', { estado: 'descartada', motivo_descarte: 'No nos interesa' }, 'Persona A');
  const deLaPersona = op(db, 'p-3');

  assert.equal(vueltaDesiertas(db, MEDIODIA + DIA), 0, 'no es un hallazgo nuevo');

  assert.deepEqual(op(db, 'p-2'), {
    estado: 'nueva',
    desierta_de: 'p-1',
    reaparecida_en: new Date(MEDIODIA + DIA).toISOString(),
    motivo_descarte: null,
    descarte_automatico: 0,
  });
  assert.equal(historialDescartes(db, 'p-2')[0]?.accion, 'recuperada');
  assert.deepEqual(op(db, 'p-3'), deLaPersona, 'lo que decidió una persona no se toca');
  assert.equal(reapariciones(db).length, 2, 'sin repetir el evento');
});

test('should_spread_the_search_over_several_rounds_without_leaving_any_out', () => {
  const { db } = base();
  const temas = [
    'Cuadros de mando',
    'Reparación de ascensores',
    'Vigilancia nocturna',
    'Seguro de flota',
    'Jardinería',
  ];
  temas.forEach((titulo, i) => {
    contrato(db, `p-d${i}`, [r('3', 30, 0)], { titulo });
    seguirDesierta(db, { licitacion_id: `p-d${i}`, lote: '' }, 1, AHORA);
    sale(db, `p-v${i}`, { titulo });
  });
  // La última ya se buscó ayer: va detrás de las que no se han buscado nunca.
  db.prepare("UPDATE desiertas_seguidas SET buscada_en = ? WHERE licitacion_id = 'p-d0'").run(
    new Date(MEDIODIA - DIA).toISOString(),
  );
  // Cada vez que se mira el reloj han pasado 200 ms: caben dos por vuelta.
  let ms = 0;
  const lento = () => (ms += 200);

  const vueltas = [0, 1, 2, 3].map((n) => vueltaDesiertas(db, MEDIODIA + n * 60_000, lento));

  assert.deepEqual(vueltas, [2, 2, 1, 0]);
  assert.equal(reapariciones(db).at(-1)?.[0], 'p-v0');
  // Aunque una sola ya pase del tope, en cada vuelta se hace una.
  const lentisimo = () => (ms += 10_000);
  vueltaDesiertas(db, MEDIODIA + DIA, lentisimo);
  const hechas = db
    .prepare('SELECT COUNT(*) AS n FROM desiertas_seguidas WHERE buscada_en = ?')
    .get(new Date(MEDIODIA + DIA).toISOString()) as { n: number };
  assert.equal(hechas.n, 1);
});

test('should_find_the_lot_by_its_own_name', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('3', 30, 0, '2')], {
    titulo: 'Servicios varios',
    cpvs: ['45000000'],
    presupuesto_sin_iva: 900_000,
    lotes: [
      { id: '1', nombre: 'Reparación de ascensores', presupuesto_sin_iva: 870_000, cpvs: [] },
      { id: '2', nombre: 'Formación en hojas de cálculo', presupuesto_sin_iva: 30_000, cpvs: ['80500000'] },
    ],
  });
  assert.equal(seguirDesierta(db, { licitacion_id: 'p-1', lote: '2' }, 1, AHORA).error, null);
  sale(db, 'p-2', { titulo: 'Formación en hojas de cálculo', cpvs: ['80500000'], presupuesto_sin_iva: 30_000 });
  // Solo se parece: cuenta porque el importe y el CPV son los del lote, no los del contrato.
  sale(db, 'p-3', {
    titulo: 'Formación avanzada en hojas de cálculo',
    cpvs: ['80500000'],
    presupuesto_sin_iva: 25_000,
  });
  sale(db, 'p-4', { titulo: 'Reparación de ascensores' });

  assert.equal(vueltaDesiertas(db, AHORA), 2);

  assert.deepEqual(
    reapariciones(db)
      .map(([id, datos]) => [id, datos])
      .sort(),
    [
      ['p-2', { de: 'p-1', lote: '2' }],
      ['p-3', { de: 'p-1', lote: '2' }],
    ],
  );
  assert.equal(op(db, 'p-4'), undefined);
});

test('should_look_only_at_what_the_body_has_open_since_it_was_deserted', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('3', 30, 0)], { titulo: TITULO });
  seguirDesierta(db, { licitacion_id: 'p-1', lote: '' }, 1, AHORA);
  sale(db, 'p-otro', { organo: { nombre: 'Otro', nif: 'Q0000001H', dir3: null, ciudad: null } });
  sale(db, 'p-antes', { publicada_en: hace(31) });
  sale(db, 'p-cerrada', { estado: 'EV' });
  sale(db, 'p-borrada');
  db.prepare("UPDATE licitaciones SET borrada_en = 'x' WHERE id = 'p-borrada'").run();
  assert.equal(vueltaDesiertas(db, AHORA), 0);
  sale(db, 'p-previo', { estado: 'PRE', publicada_en: null, fecha_limite: null });
  assert.equal(vueltaDesiertas(db, AHORA + 2 * HORA), 1);
  assert.deepEqual(
    porRevisar(db).map((x) => x.id),
    ['p-previo'],
    'sin plazo publicado también se enseña',
  );
});

test('should_go_on_with_the_next_one_when_one_fails', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('3', 30, 0)], { titulo: TITULO });
  contrato(db, 'p-2', [r('3', 30, 0)], { titulo: 'Reparación de ascensores' });
  seguirDesierta(db, { licitacion_id: 'p-1', lote: '' }, 1, AHORA - HORA);
  seguirDesierta(db, { licitacion_id: 'p-2', lote: '' }, 1, AHORA);
  sale(db, 'p-3');
  sale(db, 'p-4', { titulo: 'Reparación de ascensores' });
  db.exec(`CREATE TEMP TRIGGER falla BEFORE INSERT ON main.oportunidades WHEN NEW.desierta_de = 'p-1'
    BEGIN SELECT RAISE(ABORT, 'fallo de prueba'); END`);
  // Solo cabe una por vuelta, y la que falla es la primera.
  let ms = 0;
  const lento = () => (ms += 10_000);

  assert.equal(vueltaDesiertas(db, MEDIODIA, lento), 0);
  assert.equal(seguida(db, 'p-1').buscada_en, new Date(MEDIODIA).toISOString(), 'no se pone otra vez la primera');
  assert.equal(vueltaDesiertas(db, MEDIODIA + 60_000, lento), 1);
  assert.deepEqual([op(db, 'p-3'), op(db, 'p-4')?.desierta_de], [undefined, 'p-2']);

  // Arreglado el fallo, la primera búsqueda del día siguiente recoge lo que se perdió.
  db.exec('DROP TRIGGER falla');
  db.prepare('UPDATE licitaciones SET vista_en = ?').run(`${hace(40)}T10:00:00.000Z`);
  assert.equal(vueltaDesiertas(db, MEDIODIA + DIA, PARADO), 1);
  assert.equal(op(db, 'p-3')?.desierta_de, 'p-1');
});

test('should_go_on_even_when_the_failure_cannot_be_written_down', () => {
  const { db } = base();
  contrato(db, 'p-1', [r('3', 30, 0)], { titulo: TITULO });
  contrato(db, 'p-2', [r('3', 30, 0)], { titulo: 'Reparación de ascensores' });
  for (const id of ['p-1', 'p-2']) seguirDesierta(db, { licitacion_id: id, lote: '' }, 1, AHORA);
  sale(db, 'p-4', { titulo: 'Reparación de ascensores' });
  db.exec(`CREATE TEMP TRIGGER falla BEFORE UPDATE ON main.desiertas_seguidas WHEN NEW.licitacion_id = 'p-1'
    BEGIN SELECT RAISE(ABORT, 'fallo de prueba'); END`);

  assert.equal(vueltaDesiertas(db, AHORA, PARADO), 1);
  assert.equal(op(db, 'p-4')?.desierta_de, 'p-2');
});

test('should_leave_followed_renewals_out_once_closed', () => {
  const { db } = base();
  sale(db, 'p-abierta');
  sale(db, 'p-vencida', { fecha_limite: `${hace(2)}T14:00:00` });
  sale(db, 'p-resuelta', { estado: 'ADJ' });
  sale(db, 'p-retirada');
  for (const id of ['p-abierta', 'p-vencida', 'p-resuelta', 'p-retirada']) crearOp(db, id);
  db.prepare("UPDATE oportunidades SET renovacion_de = 'p-x'").run();
  db.prepare("UPDATE licitaciones SET borrada_en = 'x' WHERE id = 'p-retirada'").run();

  assert.deepEqual(
    porRevisar(db, { cpv: '45' }).map((x) => x.id),
    ['p-abierta'],
  );
});

describe('GET /api/licitaciones/desiertas', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'desiertas-ruta-'));
  process.env.PLATAFORMA_DATA_DIR = path.join(tmp, 'datos');
  process.env.LICITACIONES_ACTIVO = '0';
  process.env.NODE_ENV = 'test';
  let server: http.Server;
  let url = '';
  let cerrar: () => void = () => undefined;

  before(async () => {
    const express = (await import('express')).default;
    const { iniciarNucleo, cerrarNucleo } = await import('../../src/nucleo/contexto.js');
    const { dbLicitaciones, cerrarDbLicitaciones } = await import('../../src/dominios/licitaciones/db.js');
    const { rutasLicitaciones } = await import('../../src/dominios/licitaciones/rutas.js');
    iniciarNucleo();
    contrato(dbLicitaciones(), 'p-1', [r('3', 10, 0)]);
    const app = express();
    app.use('/api/licitaciones', rutasLicitaciones());
    server = escucharLocal(http.createServer(app));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/licitaciones/desiertas`;
    cerrar = () => {
      server.close();
      cerrarDbLicitaciones();
      cerrarNucleo();
    };
  });
  after(() => {
    cerrar();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  test('should_serve_the_deserted_list_and_reject_a_bad_query_with_400', async () => {
    const buena = await fetch(`${url}?limite=10`);
    const cuerpo = (await buena.json()) as { total: number; items: { id: string }[] };
    assert.equal(buena.status, 200);
    assert.equal(cuerpo.total, 1);
    assert.equal(cuerpo.items[0]?.id, 'p-1|');
    for (const mala of ['limite=0', 'limite=1001', 'comunidad=Canarias', 'cpv=abc', 'importe_min=-1', 'pagina=x'])
      assert.equal((await fetch(`${url}?${mala}`)).status, 400, mala);
  });
});
