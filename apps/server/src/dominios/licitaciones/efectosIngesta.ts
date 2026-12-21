import Database from 'better-sqlite3';
import { fail, ok, type Result } from '../../nucleo/result.js';
import { prefiltrar, revisarTodosLosLotes } from './prefiltro.js';
import type { Db } from './store.js';

const TAMANO_TANDA = 100;

// Dentro de la transacción de la página. Ambos efectos consultan el estado vigente,
// así que basta una sola tarea aunque lleguen varias versiones antes de despacharla.
export function encolarEfectoIngesta(db: Db, id: string): void {
  db.prepare(
    'INSERT INTO ingesta_efectos_pendientes (licitacion_id) VALUES (?) ON CONFLICT(licitacion_id) DO NOTHING',
  ).run(id);
}

type Tanda = { candidatas: number; quedan: boolean; fallo?: { cantidad: number; causa: string } };

// Los mensajes de parseo pueden contener texto de la licitación o de los filtros.
export function causaFalloPrefiltro(err: unknown): string {
  if (err instanceof Database.SqliteError) return err.code;
  if (err instanceof SyntaxError) return 'datos del prefiltro no válidos';
  return 'error al aplicar el prefiltro o revisar lotes';
}

// Ante un bloqueo o un fallo de disco hay que ceder, no repetir la operación por cada fila.
function aislable(db: Db, err: unknown): boolean {
  return db.inTransaction && (!(err instanceof Database.SqliteError) || err.code.startsWith('SQLITE_CONSTRAINT'));
}

/** Un fallo al revisar los lotes o al retirar el pendiente revierte también el prefiltro. */
export function aplicarEfectosIngesta(db: Db, ahoraMs = Date.now(), omitidas = 0): Result<Tanda> {
  try {
    const tanda = db.transaction(() => {
      const ids = db
        .prepare('SELECT licitacion_id FROM ingesta_efectos_pendientes ORDER BY rowid LIMIT ? OFFSET ?')
        .pluck()
        .all(TAMANO_TANDA + 1, omitidas) as string[];
      if (!ids.length) return { candidatas: 0, quedan: false };
      const quedan = ids.length > TAMANO_TANDA;
      if (quedan) ids.pop();
      const retirar = db.prepare('DELETE FROM ingesta_efectos_pendientes WHERE licitacion_id = ?');
      const aplicar = db.transaction((grupo: string[]) => {
        const candidatas = prefiltrar(db, grupo, ahoraMs);
        revisarTodosLosLotes(db, grupo);
        for (const id of grupo) retirar.run(id);
        return candidatas;
      });
      try {
        return { candidatas: aplicar(ids), quedan };
      } catch (err) {
        if (!aislable(db, err) || ids.length === 1) throw err;
        // El savepoint ha deshecho la tanda. Aislamos la fila defectuosa para que
        // las demás (incluso las de otra fuente) se puedan confirmar en esta vuelta.
        let candidatas = 0;
        let cantidad = 0;
        for (const id of ids) {
          try {
            candidatas += aplicar([id]);
          } catch (fallo) {
            if (!aislable(db, fallo)) throw fallo;
            cantidad++;
          }
        }
        if (cantidad === ids.length && !quedan) throw err;
        return { candidatas, quedan, fallo: { cantidad, causa: causaFalloPrefiltro(err) } };
      }
    });
    return ok(tanda.immediate());
  } catch (err) {
    return fail('efectos_ingesta_fallidos', causaFalloPrefiltro(err));
  }
}
