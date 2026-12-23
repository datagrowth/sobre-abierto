// Rendimiento de Oportunidades con miles de oportunidades que ya tienen ficha y lotes: el filtro por lo que puntúa lee
// los criterios y las fichas de cada una, y mientras calcula el servidor no atiende nada (SQLite es síncrono).
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { abrirNucleo } from '../../src/nucleo/db.js';
import { csvOportunidades } from '../../src/dominios/licitaciones/exportar.js';
import { FichaDatos, type FichaDatosData } from '../../src/dominios/licitaciones/ficha.js';
import { FiltroRevision, listaRevision } from '../../src/dominios/licitaciones/revision.js';
import { abrirLicitaciones, guardarLicitacion, type Db } from '../../src/dominios/licitaciones/store.js';
import { medirMediana as medir } from '../helpers/medirTiempo.js';
import { licitacion } from '../helpers/sinteticas.js';

const N = 2_000;
const LOTES = 8;
const PRESENTADAS = 300;
const AHORA = Date.parse('2026-10-22T08:00:00Z');
const DESDE = '2026-10-20T00:00:00.000Z';
// Holgado para no fallar en una máquina lenta; lo medido en local va en el diagnóstico.
const MAX_MS = 2_000;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'revision-rend-'));
let db: Db;

const LOTES_SINTETICOS = Array.from({ length: LOTES }, (_, i) => ({
  id: String(i + 1),
  nombre: `Lote ${i + 1}: servicio de la zona ${i + 1}`,
  importe: 10_000,
}));

// Un tercio es solo precio desde que sale; en otro faltan puntos por publicar y lo aclara la ficha (hay que recorrer su
// historia entera), y en el tercero hay memoria técnica.
const PRECIO_60 = { tipo: 'OBJ', subtipo: '1', descripcion: 'Precio', peso: 60, lote: null };
const CRITERIOS_PLACSP: object[][] = [
  [{ ...PRECIO_60, peso: 100 }],
  [PRECIO_60],
  [PRECIO_60, { tipo: 'SUBJ', subtipo: '99', descripcion: 'Otros aspectos', peso: 40, lote: null }],
];

// La ficha pesa unos 15 KB, como las de los casos de las comprobaciones: los requisitos con su cita son casi todo.
const REQUISITOS = Array.from({ length: 20 }, (_, i) => ({
  tipo: 'otro',
  descripcion: `Requisito ${i}: ${'x'.repeat(300)}`,
  excluyente: false,
  cumple: 'si',
  justificacion: 'Lo tenemos.',
  cita: 'y'.repeat(300),
}));
function ficha(i: number): string {
  const datos: FichaDatosData = FichaDatos.parse({
    titulo_corto: `Contrato ${i}`,
    resumen: 'Servicio de datos por lotes.',
    requisitos: REQUISITOS,
    criterios: [
      { descripcion: 'Precio', tipo: 'formula', peso: 60 },
      { descripcion: 'Otros aspectos', tipo: i % 3 === 2 ? 'juicio_valor' : 'formula', peso: 40 },
    ],
    documentacion: [],
    hitos: [],
    garantias: [],
    penalizaciones: [],
    riesgos: [],
    recomendacion: { decision: 'go', motivo: 'Encaja' },
    presentacion_lotes: { regla: 'uno_o_varios' },
  });
  return JSON.stringify(datos);
}

before(() => {
  const dir = path.join(tmp, 'datos');
  abrirNucleo(dir).close();
  db = abrirLicitaciones(dir);
  const oportunidad = db.prepare(
    `INSERT INTO oportunidades (licitacion_id, estado, veredicto_ia, lotes_interes, creada_en, actualizada_en)
     VALUES (?, 'nueva', 'interesa', ?, '2026-10-01T10:00:00.000Z', 'x')`,
  );
  const nuevaFicha = db.prepare(
    `INSERT INTO fichas (licitacion_id, estado, datos, agente, creada_en, actualizada_en, revisada_en)
     VALUES (?, 'aprobada', ?, 'hermes', ?, ?, ?)`,
  );
  const ponerCriterios = db.prepare(
    "UPDATE licitaciones SET datos = json_set(datos, '$.criterios', json(?), '$.relleno', ?) WHERE id = ?",
  );
  db.transaction(() => {
    for (let i = 0; i < N; i += 1) {
      const l = licitacion({
        titulo: `Servicio de datos ${i}`,
        publicada: '2026-10-01',
        limite: '2026-11-10T14:00:00',
        lotes: LOTES_SINTETICOS,
      });
      guardarLicitacion(db, l);
      ponerCriterios.run(JSON.stringify(CRITERIOS_PLACSP[i % 3]), 'x'.repeat(1500), l.id);
      oportunidad.run(l.id, JSON.stringify([{ id: '1', motivo: 'Encaja' }]));
      // Dos por licitación: la primera y la que Hermes regenera, una de cada cuatro ya después de DESDE.
      for (const ts of ['2026-10-02T10:00:00.000Z', `2026-10-${i % 4 ? '10' : '21'}T10:00:00.000Z`])
        nuevaFicha.run(l.id, ficha(i), ts, ts, ts);
    }
    const propuesta = db.prepare(
      "INSERT INTO propuestas (licitacion_id, lote, presentada_en, creada_en, actualizada_en) VALUES (?, '', '2026-04-01', 'x', 'x')",
    );
    for (let i = 0; i < PRESENTADAS; i += 1) {
      const l = licitacion({
        titulo: `Servicio de datos de la zona ${i} con su mantenimiento`,
        publicada: '2026-03-01',
      });
      guardarLicitacion(db, l);
      propuesta.run(l.id);
    }
  })();
});

after(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('should_filter_by_what_scores_quickly_with_thousands_of_fichas', (t) => {
  const lista = (q: Record<string, string>) => medir(() => listaRevision(db, FiltroRevision.parse(q), AHORA));

  const sinFiltro = lista({});
  const conFiltro = lista({ valoracion: 'sin_memoria' });
  const nuevas = lista({ valoracion: 'sin_memoria', creada_desde: DESDE });

  t.diagnostic(
    `${N} oportunidades · sin filtro ${sinFiltro.ms} ms · con valoracion ${conFiltro.ms} ms · con valoracion y creada_desde ${nuevas.ms} ms`,
  );
  assert.equal(sinFiltro.valor.total, N);
  assert.equal(conFiltro.valor.total, Math.ceil((N * 2) / 3), 'todas menos las que llevan memoria');
  assert.equal(nuevas.valor.total, 0, 'la ficha regenerada no las hace nuevas');
  for (const [que, m] of Object.entries({ sinFiltro, conFiltro, nuevas }))
    assert.ok(m.ms < MAX_MS, `${que}: ${m.ms} ms`);
});

test('should_order_by_fit_or_subject_quickly_with_hundreds_of_presented_offers', (t) => {
  const lista = (orden: string) => medir(() => listaRevision(db, FiltroRevision.parse({ orden }), AHORA));

  const medidas = { encaje: lista('encaje.desc'), tematica: lista('tematica.desc') };

  t.diagnostic(
    `${PRESENTADAS} presentadas · por encaje ${medidas.encaje.ms} ms · por temática ${medidas.tematica.ms} ms`,
  );
  assert.ok(medidas.tematica.valor.items[0]!.afinidad.valor! > 0);
  for (const [que, m] of Object.entries(medidas)) assert.ok(m.ms < MAX_MS, `${que}: ${m.ms} ms`);
});

test('should_export_the_filtered_list_without_rebuilding_it_for_each_page', (t) => {
  const inicio = performance.now();
  const csv = csvOportunidades(db, FiltroRevision.parse({ valoracion: 'sin_memoria' }), AHORA);
  const ms = Math.round(performance.now() - inicio);

  t.diagnostic(`CSV con valoracion ${ms} ms`);
  assert.equal(csv.trim().split('\r\n').length, 1 + Math.ceil((N * 2) / 3));
  assert.ok(ms < 2 * MAX_MS, `CSV: ${ms} ms`);
});
