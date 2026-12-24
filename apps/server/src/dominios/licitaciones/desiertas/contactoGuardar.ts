// Apuntar cómo va el contacto con el órgano de una desierta de la lista.
import { emitir } from '../../../nucleo/eventos.js';
import { fail, ok, type Result } from '../../../nucleo/result.js';
import type { Db } from '../store.js';
import { contactosApuntados, HABLADO, type CambioContactoData, type SeguimientoContacto } from './contacto.js';
import { fechaDesierta } from './lista.js';

export function guardarContacto(
  db: Db,
  c: CambioContactoData,
  usuarioId: number | null,
  ahoraMs = Date.now(),
): Result<SeguimientoContacto> {
  if (fechaDesierta(db, c, ahoraMs) === null)
    return fail('not_found', 'Esa licitación y ese lote no están entre lo que quedó desierto en los últimos 12 meses.');
  const antes = contactosApuntados(db).de(c);
  if (antes.cuando !== c.visto)
    return fail(
      'conflicto',
      `${antes.quien ?? 'Otra persona'} lo ha cambiado mientras lo tenías abierto. Mira cómo está antes de guardar.`,
    );
  // Sin contactar y sin nota es como no haber apuntado nada.
  if (c.estado === 'sin_contactar' && !c.nota)
    db.prepare('DELETE FROM desiertas_contactos WHERE licitacion_id = ? AND lote = ?').run(c.licitacion_id, c.lote);
  else {
    const ahora = new Date(ahoraMs).toISOString();
    const hablado = HABLADO.includes(c.estado);
    // Descartarla no borra que ya se habló con el órgano: las demás tienen que seguir avisándolo.
    db.prepare(
      `INSERT INTO desiertas_contactos (licitacion_id, lote, estado, nota, usuario_id, actualizada_en, contactado_en, contactado_por)
      VALUES (@licitacion_id, @lote, @estado, @nota, @usuarioId, @ahora, @contactadoEn, @contactadoPor)
      ON CONFLICT(licitacion_id, lote) DO UPDATE SET estado = excluded.estado, nota = excluded.nota,
      usuario_id = excluded.usuario_id, actualizada_en = excluded.actualizada_en,
      contactado_en = CASE excluded.estado WHEN 'descartada' THEN contactado_en ELSE excluded.contactado_en END,
      contactado_por = CASE excluded.estado WHEN 'descartada' THEN contactado_por ELSE excluded.contactado_por END`,
    ).run({
      ...{ licitacion_id: c.licitacion_id, lote: c.lote, estado: c.estado, nota: c.nota, usuarioId, ahora },
      ...{ contactadoEn: hablado ? ahora : null, contactadoPor: hablado ? usuarioId : null },
    });
  }
  // Solo dice que algo ha cambiado, para que quien tenga la lista abierta lo vea: los eventos también los puede leer Hermes.
  emitir(db, {
    tipo: 'licitaciones.desierta',
    dominio: 'licitaciones',
    recurso: c.licitacion_id,
    datos: {},
  });
  return ok(contactosApuntados(db).de(c));
}
