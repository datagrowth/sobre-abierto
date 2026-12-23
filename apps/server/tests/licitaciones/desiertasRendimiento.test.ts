// Rendimiento de la lista de desiertas con 20.000 del último año y 100.000 adjudicaciones más, y filas de licitaciones
// anchas (como las reales, con su JSON): la consulta debe ir por el índice parcial de las desiertas y leer de
// licitaciones solo lo que hace falta. Y de la vuelta que busca si vuelven a salir, con varios órganos de 20.000
// licitaciones: por mucho que se siga, una vuelta no para el servidor más que su tope y la búsqueda que estaba en marcha.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { abrirNucleo, type Db as DbNucleo } from '../../src/nucleo/db.js';
import { abrirLicitaciones, type Db } from '../../src/dominios/licitaciones/store.js';
import { FILTROS_INICIALES } from '../../src/dominios/licitaciones/prefiltro.js';
import {
  desiertasQuePasan,
  FiltroDesiertas,
  listaDesiertas,
  SQL_BORRADAS,
  SQL_ORGANOS,
  sqlDesiertas,
} from '../../src/dominios/licitaciones/desiertas/lista.js';
import { seguirDesierta, vueltaDesiertas } from '../../src/dominios/licitaciones/desiertas/seguimiento.js';
import { medirMediana as medir } from '../helpers/medirTiempo.js';

const DESIERTAS = 20_000;
const OTRAS = 100_000;
const PRESENTADAS = 300;
const AHORA = Date.parse('2026-12-17T10:00:00Z');
const DIA = 86_400_000;
// Holgado para no fallar en una máquina lenta; lo medido en local va en el diagnóstico.
const MAX_MS = 2_000;
const SIN_FILTROS = { ...FILTROS_INICIALES, cpv_prefijos: [], palabras: [], tipos_contrato: [] };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'desiertas-rend-'));
let nucleo: DbNucleo;
let db: Db;

function aleatorio(semilla: number): () => number {
  let s = semilla;
  return () => {
    s = (s * 16_807) % 2_147_483_647;
    return s / 2_147_483_647;
  };
}

const fecha = (dias: number) => new Date(AHORA - dias * DIA).toISOString().slice(0, 10);

// Títulos como los reales: de 6 a 13 palabras, unas pocas muy repetidas y el resto de un vocabulario amplio.
const CORRIENTES = [
  'datos',
  'mantenimiento',
  'desarrollo',
  'gestión',
  'plataforma',
  'formación',
  'analítica',
  'redacción',
];
const SILABAS = ['ba', 'ce', 'di', 'fo', 'gu', 'la', 'me', 'ni', 'po', 'ru', 'sa', 'te', 'vi', 'zo', 'cha', 'llo'];
const rara = (n: number) => [n % 16, (n >> 4) % 16, (n >> 8) % 16].map((i) => SILABAS[i]).join('');
function tituloDe(azar: () => number): string {
  const palabras = Array.from({ length: 6 + Math.floor(azar() * 8) }, () =>
    azar() < 0.4 ? CORRIENTES[Math.floor(azar() * CORRIENTES.length)] : rara(Math.floor(azar() * 4096)),
  );
  return `Servicio de ${palabras.join(' ')}`;
}

function poblar(): void {
  const azar = aleatorio(11);
  // Más de una página de disco: la fila se desborda y leer lo que va detrás de `datos` cuesta.
  // Con el contacto del órgano, como el de los perfiles: solo se lee el de las filas de la página.
  const contacto = { telefono: '000 000 000', email: 'contratacion@example.com' };
  const datos = JSON.stringify({ lotes: [], organo: { nombre: 'Órgano', contacto }, relleno: 'x'.repeat(6000) });
  const cpvs = [',72000000,', ',48000000,', ',45000000,', ',80000000,'];
  const lic =
    db.prepare(`INSERT INTO licitaciones (id, atom_id, fuente, expediente, titulo, estado, actualizada_en, organo_nombre, organo_nif,
    tipo_contrato, presupuesto_sin_iva, cpvs, nuts, datos, organo_norm, vista_en) VALUES (?, ?, 'perfiles', ?, ?, 'RES', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const adj =
    db.prepare(`INSERT INTO adjudicaciones (licitacion_id, lote, resultado, fecha, ofertas, adjudicatario_nif, adjudicatario_nombre,
    importe_sin_iva, presupuesto_sin_iva, ord, organo_nif, cpvs, nuts, fecha_ref, vista_en) VALUES (?, '', ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`);
  db.transaction(() => {
    for (let i = 0; i < DESIERTAS + OTRAS; i += 1) {
      const desierta = i < DESIERTAS;
      const dias = Math.floor(azar() * 360);
      const dia = fecha(dias);
      const organo = `Q${String(Math.floor(azar() * 3000)).padStart(8, '0')}`;
      const cpv = cpvs[Math.floor(azar() * cpvs.length)] ?? '';
      const presupuesto = 5_000 + Math.floor(azar() * 495_000);
      const nuts = i % 3 === 0 ? 'ES705' : 'ES300';
      lic.run(
        `p-${i}`,
        `a-${i}`,
        `E-${i}`,
        tituloDe(azar),
        `${dia}T10:00:00Z`,
        `Órgano ${organo}`,
        organo,
        i % 2 === 0 ? '2' : '1',
        presupuesto,
        cpv,
        nuts,
        datos,
        `organo ${organo} | ayuntamiento de ejemplo`,
        `${dia}T10:00:00.000Z`,
      );
      adj.run(
        `p-${i}`,
        desierta ? '3' : '8',
        dia,
        Math.floor(azar() * 5),
        desierta ? null : 'B00000001',
        desierta ? null : 'Empresa',
        desierta ? null : presupuesto * 0.9,
        presupuesto,
        organo,
        cpv,
        nuts,
        dia,
        `${dia}T12:00:00.000Z`,
      );
    }
    // Retiradas, ninguna de las desiertas: las que la lista tiene que conocer sin leerlas una a una.
    db.prepare("UPDATE licitaciones SET borrada_en = 'x' WHERE rowid > ?").run(DESIERTAS + OTRAS - 2_000);
  })();
}

before(() => {
  const dir = path.join(tmp, 'datos');
  nucleo = abrirNucleo(dir);
  db = abrirLicitaciones(dir);
  poblar();
});

after(() => {
  db.close();
  nucleo.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('should_list_20k_deserted_ones_in_under_two_seconds_with_and_without_filters', (t) => {
  const conFiltros = medir(() => desiertasQuePasan(db, FILTROS_INICIALES, { ahoraMs: AHORA }));
  const sinFiltros = medir(() => listaDesiertas(db, FiltroDesiertas.parse({}), AHORA));

  t.diagnostic(
    `${conFiltros.valor.length} con los filtros iniciales: ${conFiltros.ms} ms · ${sinFiltros.valor.total} sin filtros: ${sinFiltros.ms} ms`,
  );
  assert.ok(conFiltros.valor.length > 1_000 && conFiltros.valor.length < DESIERTAS);
  assert.equal(sinFiltros.valor.total, DESIERTAS);
  assert.equal(sinFiltros.valor.items.length, 50);
  assert.ok(sinFiltros.valor.items.every((i) => i.contacto?.email === 'contratacion@example.com'));
  assert.ok(conFiltros.ms < MAX_MS, `con los filtros iniciales: ${conFiltros.ms} ms`);
  assert.ok(sinFiltros.ms < MAX_MS, `sin filtros: ${sinFiltros.ms} ms`);
});

test('should_list_the_deserted_ones_known_since_a_date_in_under_two_seconds', (t) => {
  // El resumen por correo: lo conocido desde el último, con los filtros de la empresa.
  const conocidaDesde = new Date(AHORA - 7 * DIA).toISOString();
  const nuevas = medir(() => desiertasQuePasan(db, FILTROS_INICIALES, { ahoraMs: AHORA, conocidaDesde }));

  t.diagnostic(`${nuevas.valor.length} conocidas en los últimos 7 días: ${nuevas.ms} ms`);
  assert.ok(nuevas.valor.length > 0 && nuevas.valor.length < DESIERTAS);
  assert.ok(nuevas.ms < MAX_MS, `conocidas desde hace 7 días: ${nuevas.ms} ms`);
});

test('should_list_them_in_under_two_seconds_when_all_are_known_since_then', (t) => {
  // El peor resumen: todas las desiertas se han conocido dentro del periodo.
  const conocidaDesde = new Date(AHORA - 400 * DIA).toISOString();
  const todas = medir(() => desiertasQuePasan(db, SIN_FILTROS, { ahoraMs: AHORA, conocidaDesde }));

  t.diagnostic(`${todas.valor.length} conocidas en el periodo: ${todas.ms} ms`);
  assert.equal(todas.valor.length, DESIERTAS);
  assert.ok(todas.ms < MAX_MS, `todas dentro del periodo: ${todas.ms} ms`);
});

test('should_not_stop_the_server_with_the_longest_lists_of_words', (t) => {
  // El máximo de palabras que admite la consulta, y ninguna está en los títulos: se comparan todas con cada fila.
  const lista = (tema: string) => Array.from({ length: 200 }, (_, i) => `${tema} número ${i}`).join(',');
  const f = FiltroDesiertas.parse({ palabras: lista('señalización'), excluir: lista('jardinería') });
  const ninguna = medir(() => listaDesiertas(db, f, AHORA));

  t.diagnostic(`200 palabras y 200 que descartan, sin que case ninguna: ${ninguna.ms} ms`);
  assert.equal(ninguna.valor.total, 0);
  assert.ok(ninguna.ms < MAX_MS, `200 + 200 palabras: ${ninguna.ms} ms`);
});

// Medir las 20.000 desde cero pasa cada pocas horas y al presentar algo nuevo (unos 0,9 s en local): el límite deja margen
// para una máquina más de tres veces más lenta. Las demás veces vale el de siempre.
const MAX_PRIMERA_MS = 3_000;

test('should_order_20k_by_affinity_in_under_two_seconds_and_in_three_the_first_time', (t) => {
  // Arrange: trescientas ofertas, que comparten alguna palabra con casi todas las desiertas
  const presentar = db.prepare(
    "INSERT INTO propuestas (licitacion_id, lote, presentada_en, creada_en, actualizada_en) VALUES (?, '', '2026-04-01', 'x', 'x')",
  );
  db.transaction(() => {
    for (let i = 0; i < PRESENTADAS; i += 1) presentar.run(`p-${DESIERTAS + i}`);
  })();
  const f = FiltroDesiertas.parse({});

  // Act: la primera de cada día, cuando ya ha caducado lo que pesa cada palabra y hay que volver a calcularlo
  let dia = AHORA;
  const primera = medir(() => listaDesiertas(db, f, (dia += DIA)));
  const siguientes = medir(() => listaDesiertas(db, f, dia));
  const porFecha = medir(() => listaDesiertas(db, FiltroDesiertas.parse({ orden: 'fecha.desc' }), dia));

  // Assert
  t.diagnostic(
    `por afinidad con ${PRESENTADAS} presentadas: la primera vez ${primera.ms} ms; después, ${siguientes.ms} ms; por fecha, ${porFecha.ms} ms`,
  );
  assert.equal(primera.valor.orden, 'tematica');
  assert.ok(primera.valor.total > DESIERTAS * 0.95, 'casi todas siguen dentro de los 12 meses');
  assert.ok(primera.ms < MAX_PRIMERA_MS, `la primera vez: ${primera.ms} ms`);
  assert.ok(siguientes.ms < MAX_MS, `después: ${siguientes.ms} ms`);
});

test('should_give_a_thousand_rows_with_their_contact_in_one_request_in_under_two_seconds', (t) => {
  // Lo que pide la pestaña tras pulsar «Ver más» hasta el final: todas las filas vistas de una vez.
  const mil = medir(() => listaDesiertas(db, FiltroDesiertas.parse({ limite: '1000' }), AHORA));

  t.diagnostic(`1.000 filas con su contacto y su encaje: ${mil.ms} ms`);
  assert.equal(mil.valor.items.length, 1000);
  assert.ok(mil.valor.items.every((i) => i.contacto?.email === 'contratacion@example.com' && i.encaje !== null));
  assert.ok(mil.ms < MAX_MS, `1.000 filas: ${mil.ms} ms`);
});

test('should_read_the_deserted_ones_by_their_partial_index', () => {
  const plan = (
    db.prepare(`EXPLAIN QUERY PLAN ${sqlDesiertas(false)}`).all({ minimo: '2025-12-17', maximo: '2026-12-18' }) as {
      detail: string;
    }[]
  )
    .map((p) => p.detail)
    .join(' | ');
  assert.match(plan, /USING (COVERING )?INDEX adjudicaciones_desiertas/);
});

test('should_check_one_deserted_lot_without_reading_the_rest', () => {
  const plan = (
    db
      .prepare(`EXPLAIN QUERY PLAN ${sqlDesiertas(false, true)}`)
      .all({ minimo: '2025-12-17', maximo: '2026-12-18', id: 'p-1', lote: '' }) as { detail: string }[]
  )
    .map((p) => p.detail)
    .join(' | ');
  assert.match(plan, /SEARCH a USING INDEX sqlite_autoindex_adjudicaciones_1 \(licitacion_id=\?\)/);
});

test('should_read_the_bodies_from_the_index_without_opening_the_rows', () => {
  const plan = (db.prepare(`EXPLAIN QUERY PLAN ${SQL_ORGANOS}`).all('[1]') as { detail: string }[]).map(
    (p) => p.detail,
  );
  assert.match(plan.join(' | '), /USING COVERING INDEX licitaciones_organo_norm/);
});

test('should_know_which_ones_were_withdrawn_by_their_partial_index', () => {
  const plan = (db.prepare(`EXPLAIN QUERY PLAN ${SQL_BORRADAS}`).all() as { detail: string }[]).map((p) => p.detail);
  assert.match(plan.join(' | '), /USING (COVERING )?INDEX licitaciones_borradas/);
});

// El tope de la vuelta es de 0,3 s y la búsqueda que lo rebasa lee un órgano grande entero (unos 0,3 s en local): el
// límite deja margen para una máquina más de tres veces más lenta.
const MAX_VUELTA_MS = 3_000;

test('should_not_make_a_round_longer_however_many_are_followed', (t) => {
  const GRANDES = ['Q9999991Z', 'Q9999992Z', 'Q9999993Z'];
  const SEGUIDAS = 300;
  const TITULO = 'Cuadros de mando del agua';
  const datos = JSON.stringify({ lotes: [], relleno: 'x'.repeat(1500) });
  const objetos = ['Limpieza de colegios', 'Vigilancia de dependencias', TITULO, 'Seguro de flota'];
  const lic =
    db.prepare(`INSERT INTO licitaciones (id, atom_id, fuente, expediente, titulo, estado, actualizada_en, organo_nombre, organo_nif,
    tipo_contrato, presupuesto_sin_iva, cpvs, datos, vista_en) VALUES (?, ?, 'perfiles', ?, ?, ?, ?, 'Grande', ?, '2', 100000, ',72000000,', ?, ?)`);
  const deUnGrande = (nif: string) => (id: string, titulo: string, estado: string, dias: number) =>
    lic.run(id, id, id, titulo, estado, `${fecha(dias)}T10:00:00Z`, nif, datos, `${fecha(dias)}T10:00:00.000Z`);
  const aGrande = db.prepare('UPDATE licitaciones SET organo_nif = ?, titulo = ? WHERE id = ?');
  db.transaction(() => {
    for (const nif of GRANDES) {
      const una = deUnGrande(nif);
      for (let i = 0; i < 20_000; i += 1)
        una(`${nif}-${i}`, `${objetos[i % objetos.length]} zona ${i % 500}`, 'RES', 20 + (i % 3000));
      for (let i = 0; i < 100; i += 1) una(`${nif}-abierta-${i}`, `${objetos[i % 2]} edificio ${i}`, 'PUB', 3);
      una(`${nif}-vuelve`, TITULO, 'PUB', 2);
    }
    // Todo lo que se sigue es de un órgano grande, repartido entre ellos.
    for (let i = 0; i < SEGUIDAS; i += 1) aGrande.run(GRANDES[i % GRANDES.length], TITULO, `p-${i}`);
  })();
  for (let i = 0; i < SEGUIDAS; i += 1)
    assert.equal(seguirDesierta(db, { licitacion_id: `p-${i}`, lote: '' }, 1, AHORA).error, null);
  db.prepare("UPDATE desiertas_seguidas SET desierta_en = '2026-06-01'").run();
  const sinBuscar = db.prepare('UPDATE desiertas_seguidas SET buscada_en = NULL');
  const buscadas = () =>
    (
      db.prepare('SELECT COUNT(*) AS n FROM desiertas_seguidas WHERE buscada_en IS NOT NULL').get() as {
        n: number;
      }
    ).n;

  // Lo más caro: la primera búsqueda del día de todas, que mira todo lo abierto.
  const primera = medir(() => {
    sinBuscar.run();
    vueltaDesiertas(db, AHORA);
    return buscadas();
  });
  // El resto del día, sin nada nuevo que mirar.
  const dos = new Date(AHORA - 2 * 3_600_000).toISOString();
  const siguiente = medir(() => {
    db.prepare('UPDATE desiertas_seguidas SET buscada_en = ?').run(dos);
    return vueltaDesiertas(db, AHORA);
  });

  t.diagnostic(
    `${SEGUIDAS} seguidas de ${GRANDES.length} órganos grandes: una vuelta ${primera.ms} ms (${primera.valor} buscadas) · sin nada nuevo ${siguiente.ms} ms`,
  );
  assert.ok(primera.valor >= 1 && primera.valor < SEGUIDAS, `el tope corta la vuelta: ${primera.valor} buscadas`);
  assert.ok(primera.ms < MAX_VUELTA_MS, `una vuelta: ${primera.ms} ms`);
  assert.ok(siguiente.ms < MAX_VUELTA_MS, `sin nada nuevo: ${siguiente.ms} ms`);
});
