// El precio de un lote fijado en su fila de las comprobaciones, sin abrir cajones. Al
// teclear se ven la baja y el umbral; «Usar» una sugerencia solo rellena el campo (sigue sin
// guardar). Guardar pasa por «Qué cambia» y escribe solo la sección «precio» de las decisiones:
// un problema en el equipo no impide fijar el precio. El precio no va a ningún agente. En las
// comprobaciones y en el cajón lleva debajo el contexto del órgano y el coste estimado (ContextoPrecio).
import { useMemo, useState } from 'react';
import { TINTA, TINTA_2, RIESGO, OK_TEXTO, TIPO } from '../../../lib/tema';
import { licitacionesApi } from '../../../lib/licitacionesApi';
import { decisionesAlDia } from '../../../lib/decisionesRecientes';
import { numeroONulo } from '../../../lib/formato';
import { hayCambios, importeFormulario, lineasOfertadas, referenciaPrecio } from '../../../lib/ofertaFormato';
import {
  ETIQUETA_ESTADO_PRECIO,
  bajaEnVivo,
  causaSinSugerencia,
  estadoPrecio,
  filaInicial,
  guardadoDeLote,
  leerPreciosLote,
  ofertasConLote,
  quitarAjuste,
  resolverDescuadre,
  sugerenciasUnicas,
  textoSugerencia,
  textoUmbral,
  umbralBaja,
} from '../../../lib/precioEnLinea';
import {
  conAjuste,
  descuadreDe,
  preciosDerivados,
  textoDerivados,
  textoDescuadre,
  textoTotal,
  totalDe,
} from '../../../lib/desglosePrecio';
import { impuestoDe, leerPorcentaje, textoIngresos, textoLimites } from '../../../lib/porcentajeOferta';
import { eurosPorUnidad } from '../../../lib/preciosFormato';
import { precioLote } from '../../../lib/idsPrueba';
import useGuardarConImpacto from '../../../hooks/useGuardarConImpacto';
import { Aviso, Boton } from '../../ui';
import { Enlace } from '../../comun/listas';
import { PanelImpacto } from './QueCambia';
import ContextoPrecio from './ContextoPrecio';
import PuntosPrecio from './PuntosPrecio';

const COLOR_ESTADO = { decidido: OK_TEXTO, sugerido: TINTA_2, pendiente: RIESGO };

// «Usar» una sugerencia pone su importe en el primer precio (o en el total) y nada más: no guarda.
const conPrimerPrecio = (fila, n) =>
  fila.unitarios.length
    ? { ...fila, unitarios: fila.unitarios.map((u, i) => (i === 0 ? { ...u, precio: importeFormulario(n) } : u)) }
    : { ...fila, importe: importeFormulario(n) };

// Lo tecleado vive aparte de lo guardado: si llega otra base sin cambios, se adopta; con
// cambios, se respeta lo que se está escribiendo (salvo que sea justo lo que llega: lo recién guardado).
function useBorrador(base) {
  const [s, setS] = useState({ fila: base, base });
  const sucio = hayCambios(s.fila, s.base);
  if (hayCambios(base, s.base) && (!sucio || !hayCambios(s.fila, base))) setS({ fila: base, base });
  return { fila: s.fila, sucio, poner: (fila) => setS((p) => ({ ...p, fila })) };
}

function Linea({ testid, foco, etiqueta, valor, onCambio, maximo, unidad, umbral }) {
  const baja = bajaEnVivo(numeroONulo(valor), maximo, { unidad, umbral });
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      <span style={{ fontSize: TIPO.texto, color: TINTA, flex: '0 1 220px' }}>{etiqueta}</span>
      <input
        className="input-field"
        inputMode="decimal"
        value={valor}
        onChange={(e) => onCambio(e.target.value)}
        placeholder={unidad ? 'p. ej. 1,50' : 'p. ej. 95.000'}
        aria-label={etiqueta}
        data-testid={testid}
        data-foco={foco ?? undefined}
        style={{ width: 140 }}
      />
      {baja && (
        <span
          data-testid={`${testid}-baja`}
          style={{ fontSize: TIPO.pequeno, color: baja.pasa || baja.baja < 0 ? RIESGO : TINTA_2 }}
        >
          {baja.texto}
        </span>
      )}
    </div>
  );
}

function Lineas({ lote, oe, fila, poner, umbral }) {
  const lineas = lineasOfertadas(oe);
  const testid = (i) => (i === 0 ? precioLote(lote) : `${precioLote(lote)}-linea-${i}`);
  if (!lineas.length) {
    return (
      <Linea
        testid={testid(0)}
        foco={`precio.${lote}`}
        etiqueta={
          oe?.importe_global
            ? 'Importe único para todo'
            : oe?.partes_fijas?.length
              ? 'Importe que ofertas'
              : 'Importe total'
        }
        valor={fila.importe}
        onCambio={(v) => poner({ ...fila, importe: v })}
        maximo={referenciaPrecio(oe).base}
        unidad={null}
        umbral={umbral}
      />
    );
  }
  const cambiar = (i, precio) =>
    poner({ ...fila, unitarios: fila.unitarios.map((u, j) => (j === i ? { ...u, precio } : u)) });
  return fila.unitarios.map((u, i) => (
    <Linea
      key={u.concepto}
      testid={testid(i)}
      foco={i === 0 ? `precio.${lote}` : null}
      valor={u.precio}
      onCambio={(v) => cambiar(i, v)}
      maximo={lineas[i]?.maximo}
      unidad={lineas[i]?.unidad}
      umbral={umbral}
      etiqueta={`${u.concepto} (por ${lineas[i]?.unidad ?? 'unidad'}${lineas[i]?.cantidad != null ? ` × ${lineas[i].cantidad}` : ''})`}
    />
  ));
}

// Lo que se oferta es un porcentaje: ni baja, ni umbral, ni sugerido, ni total en euros. Los ingresos son solo para
// quien decide: no salen en ningún documento.
function Porcentaje({ lote, oe, fila, poner, decisiones }) {
  const p = oe.porcentaje;
  const { data } = leerPorcentaje(fila.porcentaje, p);
  const ingresos = textoIngresos(data, p, impuestoDe(decisiones?.datos?.datos_anexo ?? null, oe));
  return (
    <>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ fontSize: TIPO.texto, color: TINTA, flex: '0 1 220px' }}>{p.concepto}</span>
        <input
          className="input-field"
          inputMode="decimal"
          value={fila.porcentaje}
          onChange={(e) => poner({ ...fila, porcentaje: e.target.value })}
          placeholder="p. ej. 2"
          aria-label={`${p.concepto}, en porcentaje`}
          data-testid={precioLote(lote)}
          data-foco={`precio.${lote}`}
          style={{ width: 140 }}
        />
        <span style={{ fontSize: TIPO.texto, color: TINTA }}>%</span>
      </div>
      {ingresos && (
        <div
          className="tabular-nums"
          data-testid={`${precioLote(lote)}-ingresos`}
          style={{ fontSize: TIPO.pequeno, color: TINTA }}
        >
          {ingresos}
        </div>
      )}
      <div data-testid={`${precioLote(lote)}-limites`} style={{ fontSize: TIPO.pequeno, color: TINTA_2 }}>
        {textoLimites(p)}
      </div>
    </>
  );
}

// Solo con un precio por lote: con varios conceptos, la sugerencia (del total) no dice cuál.
function Sugerencias({ lote, oe, sugerido, onUsar }) {
  if (lineasOfertadas(oe).length > 1) return null;
  const causa = causaSinSugerencia(oe, lote, sugerido);
  if (causa)
    return (
      <div data-testid={`${precioLote(lote)}-sin-sugerencia`} style={{ fontSize: TIPO.pequeno, color: TINTA_2 }}>
        {causa}
      </div>
    );
  return (
    <div
      data-testid={`${precioLote(lote)}-sugerido`}
      style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: TIPO.pequeno, color: TINTA_2 }}
    >
      {sugerenciasUnicas(sugerido).map((s) => (
        <div key={s.clave} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="tabular-nums">Sugerido, sin guardar · {textoSugerencia(s, sugerido.unidad)}</span>
          <Enlace onClick={() => onUsar(s.opcion.importe)}>Usar</Enlace>
        </div>
      ))}
    </div>
  );
}

// Falta una parte del presupuesto: o la pone el pliego o también se oferta. Cada botón rellena la fila con la
// diferencia ya calculada; no guarda. Lo que sobra no se resuelve aquí: hay que mirar las cifras en el pliego.
function Resolver({ lote, oeGuion, fila, poner }) {
  const { ajuste } = fila;
  if (ajuste)
    return (
      <div
        data-testid={`${precioLote(lote)}-ajuste`}
        style={{
          display: 'flex',
          gap: 8,
          alignItems: 'center',
          flexWrap: 'wrap',
          fontSize: TIPO.pequeno,
          color: TINTA_2,
        }}
      >
        <span className="tabular-nums">
          {ajuste.tipo === 'fija'
            ? `Los ${eurosPorUnidad(ajuste.importe)} que faltaban los pone el pliego: se suman al total.`
            : `Los ${eurosPorUnidad(ajuste.importe)} que faltaban también se ofertan, dentro del importe único.`}
        </span>
        <Enlace onClick={() => poner(quitarAjuste(fila, oeGuion))}>Deshacer</Enlace>
      </div>
    );
  const d = descuadreDe(oeGuion);
  if (!d) return null;
  return (
    <>
      <Aviso tono="aviso" testid={`${precioLote(lote)}-descuadre`}>
        {textoDescuadre(d)}
      </Aviso>
      {d.diferencia > 0 && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Boton
            escribe
            testid={`${precioLote(lote)}-parte-fija`}
            onClick={() => poner(resolverDescuadre(fila, oeGuion, 'fija'))}
          >
            La pone el pliego, no se oferta
          </Boton>
          <Boton
            escribe
            testid={`${precioLote(lote)}-parte-ofertada`}
            onClick={() => poner(resolverDescuadre(fila, oeGuion, 'ofertada'))}
          >
            También la ofertamos, con la misma baja
          </Boton>
        </div>
      )}
    </>
  );
}

// El total de lo tecleado, sin y con impuesto: el mismo que saldrá en los documentos.
function Total({ lote, oe, oeGuion, fila, decisiones }) {
  const { data } = leerPreciosLote(fila, oeGuion);
  const total = textoTotal(totalDe(data, oe, decisiones?.datos?.datos_anexo ?? null));
  const derivados = textoDerivados(preciosDerivados(data?.importe, oe));
  if (!total) return null;
  return (
    <div className="tabular-nums" style={{ fontSize: TIPO.pequeno, color: TINTA }}>
      <div data-testid={`${precioLote(lote)}-total`}>{total}</div>
      {derivados && (
        <div data-testid={`${precioLote(lote)}-derivados`} style={{ color: TINTA_2 }}>
          {derivados}
        </div>
      )}
    </div>
  );
}

function EnEuros({ lote, oe, oeGuion, fila, poner, decisiones, sugerido, conSugerencias }) {
  return (
    <>
      <Lineas lote={lote} oe={oe} fila={fila} poner={poner} umbral={umbralBaja(sugerido, oe)} />
      <Total lote={lote} oe={oe} oeGuion={oeGuion} fila={fila} decisiones={decisiones} />
      <Resolver lote={lote} oeGuion={oeGuion} fila={fila} poner={poner} />
      <div data-testid={`${precioLote(lote)}-umbral`} style={{ fontSize: TIPO.pequeno, color: TINTA_2 }}>
        {textoUmbral(sugerido, oe)}
      </div>
      {conSugerencias && (
        <Sugerencias lote={lote} oe={oe} sugerido={sugerido} onUsar={(n) => poner(conPrimerPrecio(fila, n))} />
      )}
    </>
  );
}

// Lo que dijo el PATCH vale hasta que llega la oferta recargada (si se recarga tarde, el estado
// no vuelve a «Pendiente» después de guardar).
function useGuardado(decisiones, lote) {
  const [recien, setRecien] = useState(null);
  const guardado =
    recien && recien.de === decisiones ? recien.oferta : guardadoDeLote(decisiones?.datos?.ofertas ?? [], lote);
  return { guardado, apuntar: (oferta) => setRecien({ de: decisiones, oferta }) };
}

function useGuardarPrecio({ id, lote, oe, decisiones, fila, apuntar, onGuardado, alGuardar }) {
  // El cálculo de «Qué cambia» no admite importes: solo qué lote cambia. El mismo va a «Actualizar los apartados afectados».
  const cambio = useMemo(() => ({ decisiones: { precio: { lote } } }), [lote]);
  const [otras, setOtras] = useState([]);
  const guardar = async () => {
    const r = leerPreciosLote(fila, oe);
    if (r.error) throw new Error(r.error);
    // Con lo que devolvió el último guardado si la oferta aún no se recargó: su versión y los precios de los demás lotes.
    const d = decisionesAlDia(id, decisiones);
    const res = await licitacionesApi.guardarSeccionDecisiones(id, 'precio', {
      datos: ofertasConLote(d?.datos?.ofertas ?? [], r.data),
      version: d?.version ?? 1,
    });
    apuntar(r.data);
    setOtras(res?.problemas_otras ?? []);
    alGuardar?.(res?.version);
    onGuardado?.();
  };
  const g = useGuardarConImpacto(id, { cambio, guardar });
  return { g, otras, cambio };
}

/**
 * id: la licitación; lote: el del bloqueo; oe: su oferta económica del guion, sin ajustar; sugerido: el de
 * precios_sugeridos; puntuacion: la fórmula de los puntos, de puntuacion_precio; decisiones: las guardadas
 * (o.decisiones, con su versión); onGuardado: recargar.
 * conContexto: los puntos y, debajo, el contexto del órgano y el coste estimado (la Mesa no lo enseña: es un vistazo).
 * alGuardar(version): la versión que devolvió el guardado, para el formulario que la lleva (Decisiones).
 */
export default function PrecioEnLinea({
  id,
  lote,
  oe: oeGuion,
  sugerido: delServidor = null,
  puntuacion = null,
  decisiones = null,
  onGuardado,
  conContexto = false,
  alGuardar = null,
}) {
  const { guardado, apuntar } = useGuardado(decisiones, lote);
  const base = useMemo(() => filaInicial(oeGuion, lote, guardado), [oeGuion, lote, guardado]);
  const { fila, sucio, poner } = useBorrador(base);
  const oe = conAjuste(oeGuion, fila.ajuste);
  // El servidor sugiere sobre lo guardado: con la parte que faltaba sin guardar, su importe es de otra base.
  const sinRecalcular = fila.ajuste?.tipo !== base.ajuste?.tipo;
  const sugerido = sinRecalcular ? null : delServidor;
  const [error, setError] = useState(null);
  const { g, otras, cambio } = useGuardarPrecio({
    id,
    lote,
    oe: oeGuion,
    decisiones,
    fila,
    apuntar,
    onGuardado,
    alGuardar,
  });
  const estado = estadoPrecio({ guardado, borrador: fila, sugerido });
  const pedirGuardar = () => {
    const r = leerPreciosLote(fila, oeGuion);
    setError(r.error);
    if (!r.error) g.iniciar();
  };
  return (
    <div data-testid={`${precioLote(lote)}-fila`} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: TIPO.pequeno }}>
        <span
          data-testid={`${precioLote(lote)}-estado`}
          data-estado={estado}
          style={{ fontWeight: 600, color: COLOR_ESTADO[estado] }}
        >
          {ETIQUETA_ESTADO_PRECIO[estado]}
        </span>
        {sucio && <span style={{ color: RIESGO }}>● sin guardar</span>}
      </div>
      {oe?.porcentaje ? (
        <Porcentaje lote={lote} oe={oe} fila={fila} poner={poner} decisiones={decisiones} />
      ) : (
        <EnEuros {...{ lote, oe, oeGuion, fila, poner, decisiones, sugerido }} conSugerencias={!sinRecalcular} />
      )}
      {conContexto && (
        <PuntosPrecio
          {...{ id, lote, oe, decisiones, onGuardado, alGuardar }}
          vigente={puntuacion}
          sugerido={delServidor}
          oferta={leerPreciosLote(fila, oeGuion).data}
        />
      )}
      <div>
        <Boton
          variante="principal"
          escribe
          testid={`${precioLote(lote)}-guardar`}
          disabled={!sucio}
          cargando={g.ocupado}
          onClick={pedirGuardar}
        >
          Guardar precio
        </Boton>
      </div>
      {error && <Aviso tono="error">{error}</Aviso>}
      <PanelImpacto g={g} textoRehacer="Guardar el precio" soloApartados id={id} cambio={cambio} />
      {otras.length > 0 && (
        <Aviso tono="aviso">Precio guardado. Sigue pendiente en otras partes: {otras.join(' ')}</Aviso>
      )}
      {conContexto && !oe?.porcentaje && (
        <ContextoPrecio
          id={id}
          lote={lote}
          oe={oe}
          decisiones={decisiones}
          onGuardado={onGuardado}
          alGuardar={alGuardar}
        />
      )}
    </div>
  );
}
