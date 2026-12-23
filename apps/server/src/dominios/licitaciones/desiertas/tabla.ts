// Tablas de las desiertas que se siguen y de lo hablado con su órgano, y la condición de «desierta». Aparte, para que store.ts
// las use sin importar la lista.
import { RESULTADOS_DESIERTOS } from '../placsp/codigos.js';

// Una persona pide «Avisarme si vuelve a salir» de una desierta (licitación y lote). desierta_en es la fecha oficial
// de la desierta: solo cuenta lo que se publique después. encontrada_id es la nueva licitación y buscada_en, la última
// vez que se la buscó.
export const SQL_DESIERTAS = `
CREATE TABLE IF NOT EXISTS desiertas_seguidas (
  licitacion_id TEXT NOT NULL, lote TEXT NOT NULL DEFAULT '', desierta_en TEXT NOT NULL, usuario_id INTEGER,
  creada_en TEXT NOT NULL, buscada_en TEXT, encontrada_id TEXT, encontrada_en TEXT, PRIMARY KEY (licitacion_id, lote));
-- Cómo va el contacto con el órgano (contacto.ts): el último cambio, quién lo hizo y cuándo. Sin fila, sin contactar.
-- contactado_en y contactado_por: la última vez que se habló con él, que no se pierde al descartarla.
CREATE TABLE IF NOT EXISTS desiertas_contactos (
  licitacion_id TEXT NOT NULL, lote TEXT NOT NULL DEFAULT '', estado TEXT NOT NULL, nota TEXT NOT NULL DEFAULT '',
  usuario_id INTEGER, actualizada_en TEXT NOT NULL, contactado_en TEXT, contactado_por INTEGER,
  PRIMARY KEY (licitacion_id, lote));
`;

/**
 * «El resultado es desierto», con los códigos escritos en la propia condición: el índice parcial
 * `adjudicaciones_desiertas` y la consulta de la lista la comparten, y con parámetros SQLite no usaría el índice.
 * `alias` (con su punto) es un texto fijo del código, nunca de fuera.
 */
export function condicionDesierta(alias = ''): string {
  return `${alias}resultado IN (${[...RESULTADOS_DESIERTOS].map((c) => `'${c}'`).join(',')})`;
}
