// Hasta cuándo se puede entrar en una licitación: el plazo de la oferta o, mientras no se publique, el de la solicitud de
// participación. En un procedimiento en dos fases solo presenta oferta quien pidió participar a tiempo.
export const plazoDeEntrada = (l: { fecha_limite: string | null; fecha_solicitud: string | null }): string | null =>
  l.fecha_limite ?? l.fecha_solicitud;

/** Lo mismo en SQL, con `licitaciones l`. */
export const SQL_PLAZO_DE_ENTRADA = 'COALESCE(l.fecha_limite, l.fecha_solicitud)';

/** Lo primero que vence: la solicitud de participación mientras siga abierta; si no, la oferta. `ahora`: hora peninsular. */
export function proximoPlazo(
  l: { fecha_limite: string | null; fecha_solicitud: string | null },
  ahora: string,
): { plazo: string | null; solicitud: boolean } {
  // Una solicitud leída de la ficha puede traer solo el día: sigue abierta hasta que acaba, como en la web.
  const abierta = l.fecha_solicitud && l.fecha_solicitud >= ahora.slice(0, l.fecha_solicitud.length);
  if (abierta) return { plazo: l.fecha_solicitud, solicitud: true };
  return { plazo: l.fecha_limite, solicitud: false };
}
