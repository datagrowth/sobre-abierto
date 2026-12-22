// Hasta cuándo se puede entrar en una licitación: el plazo de la oferta o, mientras no se publique, el de la solicitud de
// participación. En un procedimiento en dos fases solo presenta oferta quien pidió participar a tiempo.
export const plazoDeEntrada = (l: { fecha_limite: string | null; fecha_solicitud: string | null }): string | null =>
  l.fecha_limite ?? l.fecha_solicitud;

/** Lo mismo en SQL, con `licitaciones l`. */
export const SQL_PLAZO_DE_ENTRADA = 'COALESCE(l.fecha_limite, l.fecha_solicitud)';
