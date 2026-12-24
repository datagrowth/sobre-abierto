// Las tablas de lo que una persona decide sobre dos licitaciones que parecen la misma (duplicadas.ts), aparte y sin importar
// nada: store.ts las crea.

// licitaciones_unidas: la que se quitó (de) y la que quedó (a), para que un enlace antiguo siga llevando a algún sitio.
// licitaciones_distintas: ya se miró y no son la misma; las dos en orden alfabético.
export const SQL_DUPLICADAS = `
CREATE TABLE IF NOT EXISTS licitaciones_unidas (de TEXT PRIMARY KEY, a TEXT NOT NULL, unida_en TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS licitaciones_distintas (
  una TEXT NOT NULL, otra TEXT NOT NULL, decidido_en TEXT NOT NULL, PRIMARY KEY (una, otra)) WITHOUT ROWID;
`;
