// Cuántas veces se prepara en una base una consulta que casa con el patrón: para comprobar que algo caro no se repite.
import type { TestContext } from 'node:test';

export function contarConsultas(t: TestContext, db: { prepare: unknown }, patron: RegExp): () => number {
  const espia = t.mock.method(db as { prepare: (sql: string) => unknown }, 'prepare');
  return () => espia.mock.calls.filter((c) => patron.test(String(c.arguments[0]))).length;
}
