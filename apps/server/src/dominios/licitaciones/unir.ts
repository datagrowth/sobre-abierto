// Dejar en una sola la licitación añadida a mano y la misma que ha traído una fuente, cuando una persona dice que lo son.
import { cancelarTrabajosDe } from '../../nucleo/colaRelanzado.js';
import { emitir } from '../../nucleo/eventos.js';
import { logger } from '../../nucleo/log.js';
import { fail, ok, type Result } from '../../nucleo/result.js';
import { posiblesDuplicadas, yaNoSeParecen } from './duplicadas.js';
import { encolarEfectoIngesta } from './efectosIngesta.js';
import { SOLO_A_MANO } from './fuentes.js';
import { anotarDescarte } from './gonogo.js';
import { pasarFuentes, volverAComponer } from './observaciones.js';
import { quitarTexto } from './buscador.js';
import type { Db } from './store.js';

const log = logger('licitaciones.unir');

// Queda la que tenga trabajo de una persona, con su id, y la otra se quita: lo que dijeron sus fuentes, sus pliegos y su ficha
// pasan a la que queda, y lo demás se rehace. Con trabajo en las dos no se une ninguna, porque habría que tirar el de una.

// Lo que la aplicación llena sola a partir de las fuentes y los pliegos. Cualquier otra tabla con filas de la licitación
// cuenta como trabajo: así, una tabla nueva que no se apunte aquí impide unir, pero no se pierde.
const SE_REHACE = [
  'actas_mercado',
  'adjudicaciones',
  'calidad_incidencias',
  'contratos',
  'descartes_historial',
  'documentos_licitacion',
  'expedientes_placsp',
  'fichas',
  'ingesta_efectos_pendientes',
  'licitacion_claves',
  'licitacion_cpv',
  'licitacion_fuentes',
  'lotes',
  'oportunidades',
  'participaciones',
  'pliegos',
  'revisiones_usuario',
  'telemetria_tareas',
];

// Lo que pone una persona en esas mismas tablas, y los comentarios, que son del núcleo.
const DE_UNA_PERSONA = [
  `oportunidades WHERE licitacion_id = @id AND (estado NOT IN ('candidata', 'nueva', 'descartada') OR trim(COALESCE(notas, '')) <> '' OR responsable_id IS NOT NULL)`,
  "pliegos WHERE licitacion_id = @id AND origen = 'manual'",
  'descartes_historial WHERE licitacion_id = @id AND automatico = 0',
  "comentarios WHERE dominio = 'licitaciones' AND recurso = @id",
];

function conTrabajo(db: Db, id: string): boolean {
  if (DE_UNA_PERSONA.some((donde) => db.prepare(`SELECT 1 FROM ${donde} LIMIT 1`).get({ id }))) return true;
  const otras = db
    .prepare(
      `SELECT m.name FROM main.sqlite_master m JOIN pragma_table_info(m.name) c
      WHERE m.type = 'table' AND c.name = 'licitacion_id' AND m.name NOT IN (${SE_REHACE.map(() => '?').join(',')})`,
    )
    .pluck()
    .all(...SE_REHACE) as string[];
  return otras.some((t) => db.prepare(`SELECT 1 FROM "${t}" WHERE licitacion_id = ? LIMIT 1`).get(id));
}

function quitar(db: Db, sobra: string, queda: string): void {
  // Los pliegos ya bajados llevan su ruta: no hace falta bajarlos otra vez.
  db.prepare('UPDATE OR IGNORE pliegos SET licitacion_id = ? WHERE licitacion_id = ?').run(queda, sobra);
  // Pedir otra ficha a Hermes cuesta, y con la oferta en marcha no se pide sola.
  if (!db.prepare("SELECT 1 FROM fichas WHERE licitacion_id = ? AND estado = 'aprobada'").get(queda))
    db.prepare('UPDATE fichas SET licitacion_id = ? WHERE licitacion_id = ?').run(queda, sobra);
  // Lo que apunta a la que se quita pasa a apuntar a la que queda.
  for (const t of ['renovaciones_seguidas', 'desiertas_seguidas'])
    db.prepare(`UPDATE ${t} SET encontrada_id = ? WHERE encontrada_id = ?`).run(queda, sobra);
  for (const de of ['renovacion_de', 'desierta_de'])
    db.prepare(`UPDATE oportunidades SET ${de} = ? WHERE ${de} = ?`).run(queda, sobra);
  db.prepare(
    `UPDATE oportunidades SET renovacion_de = COALESCE(oportunidades.renovacion_de, x.renovacion_de),
    desierta_de = COALESCE(oportunidades.desierta_de, x.desierta_de)
    FROM oportunidades x WHERE oportunidades.licitacion_id = ? AND x.licitacion_id = ?`,
  ).run(queda, sobra);
  quitarTexto(db, sobra);
  for (const t of SE_REHACE) db.prepare(`DELETE FROM ${t} WHERE licitacion_id = ?`).run(sobra);
  db.prepare('DELETE FROM licitaciones WHERE id = ?').run(sobra);
  db.prepare('UPDATE licitaciones_unidas SET a = ? WHERE a = ?').run(queda, sobra);
  db.prepare('INSERT INTO licitaciones_unidas (de, a, unida_en) VALUES (?, ?, ?)').run(
    sobra,
    queda,
    new Date().toISOString(),
  );
}

// La persona la añadió porque la quería: si a la oficial la habían dejado fuera los filtros o Hermes, vuelve a Por revisar.
function ponerEnPorRevisar(db: Db, id: string, quien: string | null): void {
  const ts = new Date().toISOString();
  const descarte = db
    .prepare("SELECT motivo_descarte AS motivo FROM oportunidades WHERE licitacion_id = ? AND estado = 'descartada'")
    .get(id) as { motivo: string | null } | undefined;
  if (descarte)
    anotarDescarte(db, id, {
      accion: 'recuperada',
      categoria: null,
      motivo: descarte.motivo,
      automatico: false,
      quien,
      ts,
    });
  db.prepare(
    `INSERT INTO oportunidades (licitacion_id, estado, motivo_prefiltro, rescatada, cambiada_a_mano, creada_en, actualizada_en)
    VALUES (@id, 'nueva', 'añadida a mano', 1, 1, @ts, @ts) ON CONFLICT(licitacion_id) DO UPDATE SET estado = 'nueva',
      motivo_descarte = NULL, descarte_automatico = 0, rescatada = 1, cambiada_a_mano = 1, actualizada_en = @ts`,
  ).run({ id, ts });
}

const SQL_TIPOS_EN_CURSO = `SELECT DISTINCT tipo FROM trabajos_ia
  WHERE estado IN ('pendiente', 'lanzado') AND json_extract(payload, '$.id') = ?`;

/** Une dos con aviso de posible duplicada. Devuelve el id con el que sigue. */
export function unir(db: Db, id: string, otra: string, quien: string | null = null): Result<{ id: string }> {
  const r = db
    .transaction((): Result<{ queda: string; sobra: string }> => {
      const existe = db.prepare('SELECT 1 FROM licitaciones WHERE id = ?');
      if (!existe.get(id) || !existe.get(otra)) return fail('not_found', 'Una de las dos ya no está guardada.');
      if (!posiblesDuplicadas(db, id).some((x) => x.id === otra)) return yaNoSeParecen();
      const aMano = db.prepare(`SELECT 1 FROM licitaciones l WHERE l.id = ? AND ${SOLO_A_MANO}`);
      const [manual, oficial] = aMano.get(id) ? [id, otra] : [otra, id];
      const enLaManual = conTrabajo(db, manual);
      if (enLaManual && conTrabajo(db, oficial))
        return fail(
          'conflicto',
          'Hay trabajo hecho en las dos y al unirlas se perdería el de una. Sigue en la que prefieras y descarta la otra.',
        );
      const [queda, sobra] = enLaManual ? [manual, oficial] : [oficial, manual];
      pasarFuentes(db, sobra, queda);
      quitar(db, sobra, queda);
      volverAComponer(db, queda);
      if (!enLaManual) ponerEnPorRevisar(db, queda, quien);
      encolarEfectoIngesta(db, queda);
      return ok({ queda, sobra });
    })
    .immediate();
  if (r.error) return r;
  const { queda, sobra } = r.data;
  // Lo que Hermes estuviera haciendo con la que se quita ya no tiene dónde guardarse.
  for (const tipo of db.prepare(SQL_TIPOS_EN_CURSO).pluck().all(sobra) as string[]) cancelarTrabajosDe(db, tipo, sobra);
  // Con las dos: quien tenga abierta la que se quita también se entera.
  for (const recurso of [queda, sobra])
    emitir(db, { tipo: 'licitacion.unida', dominio: 'licitaciones', recurso, datos: { queda } });
  log.info('dos licitaciones unidas', { queda, sobra });
  return ok({ id: queda });
}
