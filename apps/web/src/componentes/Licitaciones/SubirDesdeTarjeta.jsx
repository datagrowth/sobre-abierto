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

// Antes de subirla: a cuál sustituye o, si la oferta sigue en preparación, que no es el sitio de los borradores.
function Antes({ o, yaHay }) {
  if (yaHay)
    return (
      <Aviso tono="aviso">
        Ya hay una presentada (v{yaHay.version}). Si subes otra, la sustituye y la anterior queda en el historial.
      </Aviso>
    );
  if (o.presentada_o_vencida) return null;
  return (
    <Aviso tono="aviso">
      Aún no consta como presentada. Súbela solo si es la que se entregó: las versiones de trabajo se descartan. Si es
      un borrador, súbelo en la pestaña Oferta de la ficha.
    </Aviso>
  );
}

function Subida({ id, o, fase, onFase, onHecho, onCerrar }) {
  const lotes = o.memoria_lotes ?? [];
  const [elegido, setElegido] = useState(lotes.length ? '' : COMUN);
  const lote = elegido === COMUN ? null : elegido;
  const yaHay = elegido && memoriaPresentada((o.memorias ?? []).filter((m) => (m.lote ?? null) === lote));
  return (
    <>
      {lotes.length > 0 && (
        <Campo etiqueta="Lote" ayuda="El pliego pide una memoria para cada lote.">
          <Selector
            value={elegido}
            disabled={fase === 'subiendo'}
            onChange={(e) => {
              setElegido(e.target.value);
              onFase(null);
            }}
          >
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
      {elegido && fase !== 'subida' && <Antes o={o} yaHay={yaHay} />}
      {/* Con otro lote se empieza de cero: el archivo elegido era para el anterior. */}
      {elegido && <PanelSubirPresentada key={elegido} {...{ id, lote, onCerrar, onFase }} onCambio={onHecho} />}
    </>
  );
}

/** tarjeta: la del tablero. onHecho: tras subirla. */
export default function SubirDesdeTarjeta({ tarjeta, onHecho, onCerrar }) {
  const carga = useCarga(() => licitacionesApi.oferta(tarjeta.id), [tarjeta.id]);
  const [fase, setFase] = useState(null);
  const cerrar = () => fase !== 'subiendo' && onCerrar();
  return (
    <Dialogo
      abierto
      titulo={`Subir la memoria presentada · ${tarjeta.expediente}`}
      onCerrar={cerrar}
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
            fase={fase}
            onFase={setFase}
            onHecho={() => {
              carga.recargar();
              onHecho();
            }}
            onCerrar={cerrar}
          />
        )}
      </div>
    </Dialogo>
  );
}
