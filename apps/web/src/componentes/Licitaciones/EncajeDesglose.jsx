// «Encaje · cómo sale»: el número con su desglose, nunca solo. La elegibilidad no puntúa, solo pone un tope; cada criterio,
// con sus puntos sobre el máximo, su barra (en lavanda si lleva la opinión de Hermes) y de dónde sale. Abajo, el total y por
// qué da ese encaje. En la ficha va en una tarjeta; en Desiertas, en un diálogo.
import { filasEncaje, pieEncaje, textoEncaje, totalEncaje } from '../../lib/encajeFormato';
import { clases } from '../../lib/uiFormato';
import { Chip, Tarjeta } from '../ui';

function Barra({ valor, deHermes }) {
  return (
    <span className="block h-2 rounded-full bg-superficie-2 overflow-hidden" aria-hidden="true">
      <span
        className={clases('block h-full rounded-full', deHermes ? 'bg-hermes' : 'bg-accion')}
        style={{ width: `${valor}%` }}
      />
    </span>
  );
}

export function ComoSaleElEncaje({ encaje }) {
  const total = totalEncaje(encaje);
  const deHermes = encaje.componentes.some((c) => c.de_hermes);
  return (
    <>
      <div className="grid gap-2 text-tabla text-tinta">
        {filasEncaje(encaje).map((f) => (
          <div
            key={f.clave}
            className="grid items-center gap-x-3 gap-y-0.5"
            style={{ gridTemplateColumns: 'minmax(110px, 1.2fr) minmax(48px, 2fr) 112px' }}
            title={f.detalle ?? undefined}
          >
            <span>{f.etiqueta}</span>
            {f.chip ? <span /> : <Barra valor={f.valor} deHermes={f.de_hermes} />}
            <span className="text-right tabular-nums">
              {f.chip ? <Chip tono={f.chip.tono}>{f.chip.texto}</Chip> : <b>{f.puntos}</b>}
            </span>
            {f.detalle && (
              <small className="text-leyenda text-tinta-2" style={{ gridColumn: '1 / -1' }}>
                {f.detalle}
              </small>
            )}
          </div>
        ))}
        {total && (
          <div className="flex justify-between gap-3 border-t border-borde pt-2 font-bold" data-testid="encaje-total">
            <span>Total</span>
            <span className="tabular-nums">{total}</span>
          </div>
        )}
      </div>
      <p className="m-0 mt-3 text-leyenda text-tinta-2">
        {pieEncaje(encaje).join(' ')}
        {deHermes && ' En lavanda, lo que lleva la opinión de Hermes; el resto lo calcula el código.'}
      </p>
    </>
  );
}

export default function EncajeDesglose({ encaje }) {
  if (!encaje) return null;
  return (
    <Tarjeta titulo={textoEncaje(encaje) ?? 'Encaje: faltan datos'} subtitulo="cómo sale" testid="encaje-desglose">
      <ComoSaleElEncaje encaje={encaje} />
    </Tarjeta>
  );
}
