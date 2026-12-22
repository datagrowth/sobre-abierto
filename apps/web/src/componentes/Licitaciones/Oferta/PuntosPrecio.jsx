// Los puntos que da el precio que se está escribiendo, dentro de su fila. Exactos si la fórmula no mira a los demás; si
// los mira, por supuestos y dicho así. Si no se sabe la fórmula o no casa con el texto del pliego, se elige aquí: se
// guarda con el precio (ofertas[].puntuacion). Los puntos no salen de esta pantalla.
import { useState } from 'react';
import { TINTA, TINTA_2, TIPO } from '../../../lib/tema';
import { precioLote } from '../../../lib/idsPrueba';
import {
  avisoParteFija,
  formasDe,
  formularioFormula,
  leerFormula,
  motivoSinPuntos,
  ofertasConFormula,
  puntosConRival,
  puntosDelPrecio,
  textoFormula,
  textoPuntos,
} from '../../../lib/puntosPrecio';
import useGuardarOfertas from '../../../hooks/useGuardarOfertas';
import { Aviso, Boton, Selector } from '../../ui';
import { Enlace } from '../../comun/listas';

const linea = { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' };

function Rival({ testid, puntuacion, comparado }) {
  const [texto, setTexto] = useState('');
  const puntos = puntosConRival(texto, puntuacion, comparado);
  const unidad = comparado.unidad === '%' ? '%' : comparado.unidad ? `€ por ${comparado.unidad}` : '€';
  return (
    <div style={linea}>
      <span>Si la mejor rival oferta</span>
      <input
        className="input-field"
        inputMode="decimal"
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        aria-label={`Lo que oferta la mejor rival, en ${unidad}`}
        data-testid={`${testid}-rival`}
        style={{ width: 110 }}
      />
      <span>
        {unidad}
        {puntos === null ? '' : `: ${textoPuntos(puntos, puntuacion.puntos)}`}
      </span>
    </div>
  );
}

function Cuenta({ testid, puntuacion, r }) {
  if (r.exactos !== null || !r.supuestos.length)
    return (
      <div data-testid={`${testid}-exactos`}>
        <b>Puntos del precio: {textoPuntos(r.exactos, r.maximo)}</b>. No dependen de lo que oferten los demás.
      </div>
    );
  return (
    <>
      <b>Puntos del precio, según lo que oferten los demás:</b>
      <ul style={{ margin: 0, paddingLeft: 18 }}>
        {r.supuestos.map((s) => (
          <li key={s.clave} data-testid={`${testid}-${s.clave}`}>
            {s.texto}: {textoPuntos(s.puntos, r.maximo)}
          </li>
        ))}
      </ul>
      <Rival testid={testid} puntuacion={puntuacion} comparado={r.comparado} />
      {r.aviso && (
        <span data-testid={`${testid}-aviso`} style={{ color: TINTA_2 }}>
          {r.aviso}
        </span>
      )}
      {r.supuestos.length > 1 && (
        <span style={{ color: TINTA_2 }}>
          Habitual y fuerte son la mediana y el percentil 80 de las bajas que ganaron contratos parecidos. La que gana
          no siempre es la más alta.
        </span>
      )}
    </>
  );
}

function ElegirFormula({ testid, lote, oe, vigente, guardado, onHecho }) {
  const [campos, setCampos] = useState(() => formularioFormula(vigente, oe));
  const poner = (k) => (e) => setCampos((c) => ({ ...c, [k]: e.target.value }));
  const enviar = async () => {
    const r = leerFormula(campos, oe.formula);
    if (r.error) return guardado.setError(r.error);
    if (await guardado.guardar((ofertas) => ofertasConFormula(ofertas, lote, r.data))) onHecho();
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span style={{ color: TINTA_2, whiteSpace: 'pre-wrap' }}>En el pliego: «{oe.formula}»</span>
      <div style={linea}>
        <Selector
          className="max-w-xs"
          aria-label="Forma de la fórmula"
          data-testid={`${testid}-forma`}
          opciones={formasDe(oe)}
          value={campos.forma}
          onChange={poner('forma')}
        />
        <input
          className="input-field"
          inputMode="decimal"
          value={campos.puntos}
          onChange={poner('puntos')}
          aria-label="Puntos máximos del precio"
          data-testid={`${testid}-maximo`}
          style={{ width: 80 }}
        />
        <span>puntos como mucho</span>
        {campos.forma === 'tope_de_baja' && (
          <>
            <input
              className="input-field"
              inputMode="decimal"
              value={campos.tope}
              onChange={poner('tope')}
              aria-label="Baja que da todos los puntos, en porcentaje"
              data-testid={`${testid}-tope`}
              style={{ width: 80 }}
            />
            <span>% de baja da todos los puntos</span>
          </>
        )}
      </div>
      <div style={linea}>
        <Boton escribe testid={`${testid}-guardar-formula`} cargando={guardado.ocupado} onClick={enviar}>
          Guardar fórmula
        </Boton>
        <Enlace onClick={onHecho}>Cancelar</Enlace>
      </div>
      {guardado.error && <Aviso tono="error">{guardado.error}</Aviso>}
    </div>
  );
}

/**
 * vigente: la de puntuacion_precio (servidor); oferta: lo que hay en la fila, leído (null si aún no vale); oe: la oferta
 * económica del guion con el ajuste de la fila; sugerido: el de precios_sugeridos. Lo demás, como en ContextoPrecio.
 */
export default function PuntosPrecio({ id, lote, oe, oferta, vigente, sugerido, decisiones, onGuardado, alGuardar }) {
  const [eligiendo, setEligiendo] = useState(false);
  const guardado = useGuardarOfertas({ id, decisiones, onGuardado, alGuardar });
  if (!vigente || !oe) return null;
  const testid = `${precioLote(lote)}-puntos`;
  const motivo = motivoSinPuntos(vigente, oe, oferta);
  const r = motivo ? null : puntosDelPrecio({ puntuacion: vigente.puntuacion, oferta, oe, sugerido });
  return (
    <div
      className="tabular-nums"
      data-testid={testid}
      style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: TIPO.pequeno, color: TINTA }}
    >
      {motivo && <span data-testid={`${testid}-motivo`}>{motivo}</span>}
      {r && <Cuenta testid={testid} puntuacion={vigente.puntuacion} r={r} />}
      {r && avisoParteFija(oe) && <span style={{ color: TINTA_2 }}>{avisoParteFija(oe)}</span>}
      {eligiendo ? (
        <ElegirFormula {...{ testid, lote, oe, vigente, guardado }} onHecho={() => setEligiendo(false)} />
      ) : (
        <div style={{ ...linea, color: TINTA_2 }}>
          {vigente.puntuacion && <span>{textoFormula(vigente.puntuacion)}</span>}
          <Enlace onClick={() => setEligiendo(true)}>
            {vigente.puntuacion ? 'Cambiar la fórmula' : 'Elegir la fórmula'}
          </Enlace>
        </div>
      )}
    </div>
  );
}
