// Una «versión» que sube con los eventos de una licitación, agrupados, para recargar lo que cuelga de ella.
import { useEffect, useState } from 'react';
import { agrupar, ESPERA_EVENTOS_MS } from '../lib/agrupar';
import useEventosLicitacion from './useEventosLicitacion';

export default function useVersionEventos(id) {
  const [version, setVersion] = useState(0);
  const [avisos] = useState(() => agrupar(() => setVersion((v) => v + 1), ESPERA_EVENTOS_MS));
  useEventosLicitacion(id, avisos.pedir);
  useEffect(() => avisos.cancelar, [avisos]);
  return version;
}
