/** Lo que pide cada lote. Si es lo mismo en todos, vale para el contrato y va una sola vez. */
export function porLote<T extends object>(suyos: { lote: string | null; xs: T[] }[]): (T & { lote: string | null })[] {
  const comun = new Set(suyos.map((s) => JSON.stringify(s.xs))).size <= 1;
  return (comun ? suyos.slice(0, 1).map((s) => ({ ...s, lote: null })) : suyos).flatMap(({ lote, xs }) =>
    xs.map((x) => ({ ...x, lote })),
  );
}
