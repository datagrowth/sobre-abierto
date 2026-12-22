// Lo que traería una fuente que solo se está comparando: se apunta aparte, sin guardar ninguna licitación.
import { claveOrigen } from './claves.js';
import type { FuenteOriginal } from './fuentes.js';
import type { LicitacionData } from './placsp/mapper.js';
import type { Db } from './store.js';

export function apuntarComparadas(db: Db, altas: LicitacionData[]): void {
  const apuntar = db.prepare(
    `INSERT INTO fuentes_comparadas (fuente, id, clave, titulo, organo, url, estado, fecha_limite, primera_en)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(fuente, id) DO UPDATE SET clave = excluded.clave,
      titulo = excluded.titulo, organo = excluded.organo, url = excluded.url, estado = excluded.estado,
      fecha_limite = excluded.fecha_limite`,
  );
  const cuando = new Date().toISOString();
  for (const l of altas)
    apuntar.run(l.fuente, l.id, claveOrigen(l.url), l.titulo, l.organo.nombre, l.url, l.estado, l.fecha_limite, cuando);
}

/** ¿Hay licitaciones que solo se compararon? Al activar la fuente hay que volver a leerlas para guardarlas. */
export const hayComparadas = (db: Db, fuente: FuenteOriginal): boolean =>
  db.prepare('SELECT 1 FROM fuentes_comparadas WHERE fuente = ? LIMIT 1').get(fuente) !== undefined;

export function olvidarComparadas(db: Db, fuente: FuenteOriginal): void {
  db.prepare('DELETE FROM fuentes_comparadas WHERE fuente = ?').run(fuente);
}
