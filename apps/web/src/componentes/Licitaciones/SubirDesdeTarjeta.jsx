// Subir la memoria presentada desde la tarjeta del Pipeline, con el mismo panel que en la pestaña Oferta. Si el pliego pide
// una memoria por lote, primero se elige el lote.
import { useState } from 'react';
import useCarga from '../../hooks/useCarga';
import { licitacionesApi } from '../../lib/licitacionesApi';
import { memoriaPresentada } from '../../lib/memoriaPresentadaFormato';
import { Aviso, Campo, Dialogo, Esqueleto, Selector } from '../ui';
import { PanelSubirPresentada } from './Oferta/SubirMemoriaPresentada';

// Vale para todos los lotes, y se sube sin decir ninguno.
const COMUN = 'comun';

function Subida({ id, o, onHecho, onCerrar }) {
  const lotes = o.memoria_lotes ?? [];
  const [elegido, setElegido] = useState(lotes.length ? '' : COMUN);
  const lote = elegido === COMUN ? null : elegido;
  const yaHay = elegido && memoriaPresentada((o.memorias ?? []).filter((m) => (m.lote ?? null) === lote));
  return (
    <>
      {lotes.length > 0 && (
        <Campo etiqueta="Lote" ayuda="El pliego pide una memoria para cada lote.">
          <Selector value={elegido} onChange={(e) => setElegido(e.target.value)}>
            <option value="" disabled>
              Elige el lote
            </option>
            {lotes.map((l) => (
              <option key={l} value={l}>
                Lote {l}
              </option>
            ))}
            <option value={COMUN}>Una común a todos los lotes</option>
          </Selector>
        </Campo>
      )}
      {yaHay && (
        <Aviso tono="aviso">
          Ya hay una presentada (v{yaHay.version}). Si subes otra, la sustituye y la anterior queda en el historial.
        </Aviso>
      )}
      {/* Con otro lote se empieza de cero: el archivo elegido era para el anterior. */}
      {elegido && <PanelSubirPresentada key={elegido} id={id} lote={lote} onCambio={onHecho} onCerrar={onCerrar} />}
    </>
  );
}

/** tarjeta: la del tablero. onHecho: tras subirla. */
export default function SubirDesdeTarjeta({ tarjeta, onHecho, onCerrar }) {
  const carga = useCarga(() => licitacionesApi.oferta(tarjeta.id), [tarjeta.id]);
  return (
    <Dialogo
      abierto
      titulo={`Subir la memoria presentada · ${tarjeta.expediente}`}
      onCerrar={onCerrar}
      ancho={560}
      testid="subir-presentada-tarjeta"
    >
      <div className="max-h-[70vh] overflow-auto">
        {carga.kind === 'loading' && <Esqueleto lineas={3} etiqueta="Cargando la oferta…" />}
        {carga.kind === 'error' && <Aviso tono="error">No se pudo cargar la oferta: {carga.message}</Aviso>}
        {carga.kind === 'ready' && (
          <Subida
            id={tarjeta.id}
            o={carga.data ?? {}}
            onHecho={() => {
              carga.recargar();
              onHecho();
            }}
            onCerrar={onCerrar}
          />
        )}
      </div>
    </Dialogo>
  );
}
