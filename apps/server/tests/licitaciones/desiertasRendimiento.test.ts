// Rendimiento de la lista de desiertas con 20.000 del último año y 100.000 adjudicaciones más, y filas de licitaciones
// anchas (como las reales, con su JSON): la consulta debe ir por el índice parcial de las desiertas y leer de
// licitaciones solo lo que hace falta.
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
  sqlDesiertas,
} from '../../src/dominios/licitaciones/desiertas/lista.js';
import { medirMediana as medir } from '../helpers/medirTiempo.js';

const DESIERTAS = 20_000;
const OTRAS = 100_000;
const AHORA = Date.parse('2026-12-17T10:00:00Z');
const DIA = 86_400_000;
// Holgado para no fallar en una máquina lenta; lo medido en local va en el diagnóstico.
const MAX_MS = 2_000;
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

function poblar(): void {
  const azar = aleatorio(11);
  // Más de una página de disco: la fila se desborda y leer lo que va detrás de `datos` cuesta.
  const datos = JSON.stringify({ lotes: [], relleno: 'x'.repeat(6000) });
  const cpvs = [',72000000,', ',48000000,', ',45000000,', ',80000000,'];
  const lic =
    db.prepare(`INSERT INTO licitaciones (id, atom_id, fuente, expediente, titulo, estado, actualizada_en, organo_nombre, organo_nif,
    tipo_contrato, presupuesto_sin_iva, cpvs, nuts, datos, vista_en) VALUES (?, ?, 'perfiles', ?, ?, 'RES', ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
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
        `Contrato ${i} de datos`,
        `${dia}T10:00:00Z`,
        `Órgano ${organo}`,
        organo,
        i % 2 === 0 ? '2' : '1',
        presupuesto,
        cpv,
        nuts,
        datos,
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
  assert.ok(conFiltros.ms < MAX_MS, `con los filtros iniciales: ${conFiltros.ms} ms`);
  assert.ok(sinFiltros.ms < MAX_MS, `sin filtros: ${sinFiltros.ms} ms`);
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
