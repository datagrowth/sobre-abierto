import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { abrirNucleo } from '../../src/nucleo/db.js';
import { fusionar, type Version } from '../../src/dominios/licitaciones/fusion.js';
import { guardarDeFuente } from '../../src/dominios/licitaciones/observaciones.js';
import type { LicitacionData } from '../../src/dominios/licitaciones/placsp/mapper.js';
import { paradaDesde } from '../../src/dominios/licitaciones/relevo.js';
import { conRelevo, type ResultadoSync } from '../../src/dominios/licitaciones/sincronizar.js';
import {
  abrirLicitaciones,
  guardarSyncEstado,
  obtenerLicitacion,
  syncEstado,
  type Db,
} from '../../src/dominios/licitaciones/store.js';
import { licitacion } from '../helpers/sinteticas.js';

const HORA = 3_600_000;
const hace = (horas: number) => new Date(Date.now() - horas * HORA).toISOString();

function entrada(fuente: 'madrid' | 'agregadas' | 'boe', horas: number, cambios: Partial<LicitacionData> = {}) {
  const l = licitacion({ titulo: `Servicio (${fuente})`, publicada: '2026-12-01', limite: '2099-01-10T14:00:00' });
  const id = { madrid: 'm-1', agregadas: 'a-1', boe: 'b-1' }[fuente];
  const url = 'https://contratos-publicos.comunidad.madrid/contrato-publico/servicio-1';
  return { ...l, id, atom_id: `atom:${id}`, fuente, url, actualizada_en: hace(horas), ...cambios };
}
const AMPLIADO = { fecha_limite: '2099-01-20T14:00:00' };

function base(t: TestContext): Db {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relevo-'));
  abrirNucleo(dir).close();
  const db = abrirLicitaciones(dir);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return db;
}
/** Hace cuántas horas se leyó bien Madrid por última vez y de cuándo era lo último que publicó. */
function leida(db: Db, horas: number, ultima = horas): void {
  guardarSyncEstado(db, {
    ...syncEstado(db, 'madrid'),
    hasta: hace(ultima),
    hasta_observado: hace(ultima),
    ultima_consulta_exitosa: hace(horas),
  });
}
const limite = (db: Db) => obtenerLicitacion(db, 'm-1')?.fecha_limite;
const vuelta =
  (error: string | null, hacer: () => void = () => {}) =>
  async (): Promise<ResultadoSync> => {
    hacer();
    return { cambiadas: [], paginas: 0, entradas: 0, errores: 0, error };
  };

test('should_let_a_later_copy_lead_only_while_the_original_is_stopped', () => {
  const v = (l: LicitacionData): Version => ({ l, baja: null, mapper: 1 });
  const original = v(entrada('madrid', 40, { valor_estimado: 900, nuts: null }));
  const copia = v(entrada('agregadas', 5, { ...AMPLIADO, valor_estimado: null }));
  const boletin = v(entrada('boe', 1, { fecha_limite: '2099-01-12T14:00:00' }));
  const con = (parada: string | null) => fusionar([original, copia, boletin], [], parada).l;

  assert.deepEqual([con(null).titulo, con(null).fecha_limite], ['Servicio (madrid)', '2099-01-12T14:00:00']);
  assert.equal(con(hace(2)).titulo, 'Servicio (madrid)', 'la copia es anterior a la última lectura buena');
  const relevada = con(hace(30));
  assert.deepEqual(
    [relevada.titulo, relevada.fecha_limite, relevada.valor_estimado],
    ['Servicio (agregadas)', AMPLIADO.fecha_limite, 900],
    'y el original completa lo que la copia no trae',
  );
  assert.equal(
    fusionar([original, boletin], [], hace(30)).l.titulo,
    'Servicio (madrid)',
    'un boletín no releva a nadie',
  );
});

test('should_tell_a_stopped_source_from_a_quiet_one', (t) => {
  const db = base(t);
  assert.equal(paradaDesde(db, 'madrid'), null, 'nunca se ha leído');
  leida(db, 1, 60);
  assert.equal(paradaDesde(db, 'madrid'), null, 'un puente sin novedades');
  leida(db, 13);
  assert.equal(paradaDesde(db, 'madrid'), syncEstado(db, 'madrid').ultima_consulta_exitosa);
  leida(db, 1, 80);
  assert.equal(paradaDesde(db, 'madrid'), syncEstado(db, 'madrid').hasta_observado, 'responde, pero no publica');
  assert.equal(paradaDesde(db, 'perfiles'), null);
});

test('should_follow_the_copy_while_the_original_is_down_and_go_back_when_it_returns', async (t) => {
  const db = base(t);
  guardarDeFuente(db, entrada('madrid', 40));
  leida(db, 30);
  guardarDeFuente(db, entrada('agregadas', 5, AMPLIADO));
  assert.equal(limite(db), AMPLIADO.fecha_limite, 'la ampliación llega aunque el portal no responda');

  const r = await conRelevo(
    db,
    'madrid',
    vuelta(null, () => leida(db, 0)),
  );
  assert.deepEqual(r.cambiadas, ['m-1']);
  assert.equal(limite(db), '2099-01-10T14:00:00', 'de vuelta, manda lo que él dice');
  assert.equal(db.prepare('SELECT COUNT(*) FROM ingesta_efectos_pendientes').pluck().get(), 1);
});

test('should_review_the_copies_that_arrived_before_the_original_was_given_up', async (t) => {
  const db = base(t);
  guardarDeFuente(db, entrada('madrid', 40));
  leida(db, 6);
  guardarDeFuente(db, entrada('agregadas', 5, AMPLIADO));
  assert.equal(limite(db), '2099-01-10T14:00:00', 'seis horas no son una parada');
  assert.deepEqual((await conRelevo(db, 'madrid', vuelta('madrid_http_503: x'))).cambiadas, []);

  guardarSyncEstado(db, { ...syncEstado(db, 'madrid'), ultima_consulta_exitosa: hace(13) });
  const r = await conRelevo(db, 'madrid', vuelta('madrid_http_503: x'));
  assert.deepEqual([r.error, r.cambiadas], ['madrid_http_503: x', ['m-1']]);
  assert.equal(limite(db), AMPLIADO.fecha_limite);
  assert.deepEqual((await conRelevo(db, 'madrid', vuelta('madrid_http_503: x'))).cambiadas, [], 'una sola vez');
});
