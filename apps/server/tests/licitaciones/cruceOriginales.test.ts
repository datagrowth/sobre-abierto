// Lo que aporta leer directamente una plataforma autonómica: qué falta en la PLACSP y cuánto antes llega.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { abrirNucleo } from '../../src/nucleo/db.js';
import { cruceOriginal } from '../../src/dominios/licitaciones/cruceOriginales.js';
import { guardarDeFuente } from '../../src/dominios/licitaciones/observaciones.js';
import { abrirLicitaciones, type Db } from '../../src/dominios/licitaciones/store.js';
import { licitacion } from '../helpers/sinteticas.js';

const AHORA = Date.parse('2026-12-22T12:00:00Z');
const hace = (horas: number) => new Date(AHORA - horas * 3_600_000).toISOString();
const ficha = (n: number) => `https://contratos-publicos.comunidad.madrid/contrato-publico/servicio-${n}`;

function base(t: TestContext): Db {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'originales-'));
  abrirNucleo(dir).close();
  const db = abrirLicitaciones(dir);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return db;
}

type Caso = { n: number; limite?: string | null };
/** La licitación n tal como la trae cada fuente, vista por primera vez hace `horas`. */
function llega(db: Db, fuente: 'madrid' | 'agregadas', horas: number, { n, limite = '2027-01-15T14:00:00' }: Caso) {
  const l = licitacion({ titulo: `Servicio ${n}`, publicada: '2026-12-15', limite });
  const letra = fuente === 'madrid' ? 'm' : 'a';
  const { id } = guardarDeFuente(db, { ...l, id: `${letra}-${n}`, atom_id: `${letra}:${n}`, fuente, url: ficha(n) });
  db.prepare('UPDATE licitacion_fuentes SET primera_en = ? WHERE id_externo = ?').run(hace(horas), `${letra}:${n}`);
  if (id.startsWith(letra)) db.prepare('UPDATE licitaciones SET vista_en = ? WHERE id = ?').run(hace(horas), id);
}
function comparada(db: Db, horas: number, { n, limite = '2027-01-15T14:00:00' }: Caso, estado = 'PUB'): void {
  db.prepare("INSERT INTO fuentes_comparadas VALUES ('madrid', ?, ?, ?, 'Consejería de Ejemplo', ?, ?, ?, ?)").run(
    `m-${n}`,
    `madrid:servicio-${n}`,
    `Servicio ${n}`,
    ficha(n),
    estado,
    limite,
    hace(horas),
  );
}

test('should_tell_what_an_active_source_adds_and_how_much_earlier_it_arrives', (t) => {
  const db = base(t);
  llega(db, 'madrid', 100, { n: 1 });
  llega(db, 'agregadas', 80, { n: 1 });
  llega(db, 'agregadas', 200, { n: 2 });
  llega(db, 'madrid', 100, { n: 2 });
  llega(db, 'madrid', 60, { n: 3 });
  llega(db, 'madrid', 5, { n: 4, limite: '2027-01-08T14:00:00' });
  llega(db, 'madrid', 24 * 40, { n: 5 });
  llega(db, 'madrid', 60, { n: 6, limite: '2026-12-20T14:00:00' });

  const { en_plazo, ...r } = cruceOriginal(db, 'madrid', 'activa', AHORA);
  assert.deepEqual(r, {
    desde: hace(24 * 30),
    licitaciones: 5,
    en_placsp: 2,
    recientes: 1,
    solo_aqui: 2,
    adelanto: { licitaciones: 1, horas: 20 },
  });
  assert.deepEqual(
    [en_plazo.total, en_plazo.items.map((x) => x.id)],
    [2, ['m-4', 'm-3']],
    'primero lo que antes vence',
  );
  assert.equal(en_plazo.items[0]!.url, ficha(4));
});

test('should_give_the_same_figures_while_the_source_is_only_compared', (t) => {
  const db = base(t);
  comparada(db, 100, { n: 1 });
  llega(db, 'agregadas', 90, { n: 1 });
  comparada(db, 60, { n: 2 });
  comparada(db, 60, { n: 3 }, 'ADJ');

  const r = cruceOriginal(db, 'madrid', 'comparar', AHORA);
  assert.deepEqual([r.licitaciones, r.en_placsp, r.recientes, r.solo_aqui], [3, 1, 0, 2]);
  assert.deepEqual(r.adelanto, { licitaciones: 1, horas: 10 });
  assert.deepEqual(
    r.en_plazo.items.map((x) => [x.id, x.organo]),
    [['m-2', 'Consejería de Ejemplo']],
  );
});

test('should_remember_when_each_source_brought_a_tender_first', (t) => {
  const db = base(t);
  const primera = () =>
    db.prepare('SELECT primera_en FROM licitacion_fuentes WHERE id_externo = ?').pluck().get('a:1') as string;
  llega(db, 'agregadas', 300, { n: 1 });
  llega(db, 'madrid', 100, { n: 1 });
  assert.equal(primera(), hace(300), 'la de la PLACSP, que ya estaba');
  const l = licitacion({ titulo: 'Servicio 1', publicada: '2026-12-16', limite: '2027-01-20T14:00:00' });
  guardarDeFuente(db, { ...l, id: 'a-1', atom_id: 'a:1', fuente: 'agregadas', url: ficha(1) });
  assert.equal(primera(), hace(300), 'una versión nueva no la cambia');
});
