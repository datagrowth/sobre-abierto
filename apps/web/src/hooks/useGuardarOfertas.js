// Guarda en la sección «precio» algo que no es el precio (el coste estimado, la fórmula de los puntos). No toca nada de
// lo ya hecho, así que no pasa por «Qué cambia».
import { useState } from 'react';
import { decisionesAlDia } from '../lib/decisionesRecientes';
import { licitacionesApi } from '../lib/licitacionesApi';

const ERROR_CONFLICTO = 'No se guardó: otra persona guardó decisiones antes que tú.';

/** guardar(conCambio): conCambio recibe las ofertas guardadas y devuelve las nuevas. Dice si se guardó. */
export default function useGuardarOfertas({ id, decisiones, onGuardado, alGuardar }) {
  const [estado, setEstado] = useState({ ocupado: false, error: null });
  const guardar = async (conCambio) => {
    setEstado({ ocupado: true, error: null });
    try {
      // Como el precio: sobre lo último guardado si la oferta aún no se recargó.
      const d = decisionesAlDia(id, decisiones);
      const datos = conCambio(d?.datos?.ofertas ?? []);
      const res = await licitacionesApi.guardarSeccionDecisiones(id, 'precio', { datos, version: d?.version ?? 1 });
      setEstado({ ocupado: false, error: null });
      alGuardar?.(res?.version);
      onGuardado?.();
      return true;
    } catch (e) {
      setEstado({ ocupado: false, error: e?.code === 'conflicto' ? ERROR_CONFLICTO : e.message });
      return false;
    }
  };
  return { ...estado, guardar, setError: (error) => setEstado((s) => ({ ...s, error })) };
}
