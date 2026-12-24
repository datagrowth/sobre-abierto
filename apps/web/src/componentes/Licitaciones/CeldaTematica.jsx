// La columna «Temática» de Oportunidades y de Desiertas: cuánto se parece el tema a lo que hemos presentado (0-100). Al pasar
// el ratón dice a qué contrato y qué pone el CPV.
export default function CeldaTematica({ id, afinidad }) {
  const valor = afinidad?.valor ?? null;
  return (
    <span
      className={valor === null ? 'text-tinta-2' : 'tabular-nums'}
      title={afinidad?.detalle}
      data-testid={`tematica-${id}`}
    >
      {valor ?? '—'}
    </span>
  );
}
