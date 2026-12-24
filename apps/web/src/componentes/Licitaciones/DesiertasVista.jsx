// Oportunidades › Desiertas: lo que quedó desierto en los últimos 12 meses, con los filtros de Oportunidades, y
// «Avisarme» si el órgano lo vuelve a publicar: la nueva entra en Por revisar como «quedó desierta antes».
import { useState } from 'react';
import { licitacionesApi } from '../../lib/licitacionesApi';
import { euros, fechaCorta } from '../../lib/formato';
import { contratoDesierta, MAX_FILAS, ordenALaVista, textoPieDesiertas } from '../../lib/oportunidadesFormato';
import { textoEncaje } from '../../lib/encajeFormato';
import useFilasVistas from '../../hooks/useFilasVistas';
import { Aviso, Boton, Dialogo, Esqueleto, Tabla, Vacio } from '../ui';
import CeldaTematica from './CeldaTematica';
import { ContactoOrgano, DialogoContacto, EstadoContacto, YaContactado } from './ContactoDesierta';
import { ComoSaleElEncaje } from './EncajeDesglose';

const AVISO_SEGUIDA = 'Si el órgano la vuelve a publicar, entrará en Por revisar como «quedó desierta antes».';
const AVISO_DEJADA = 'Ya no te avisamos de esta desierta.';
const AVISO_CONTACTO = 'Apuntado cómo va el contacto con el órgano.';

// Las acciones de la fila no abren la ficha.
const parar = (e) => e.stopPropagation();

function CeldaAviso({ d, onAvisar, ocupada, onVerLicitacion, onVerContacto }) {
  const contrato = contratoDesierta(d);
  return (
    <span className="grid gap-1 justify-items-start" onClick={parar} onKeyDown={parar} role="presentation">
      <Boton
        tamano="pequeno"
        escribe
        variante={d.avisar ? 'texto' : undefined}
        cargando={ocupada}
        testid={`avisar-desierta-${claveTestid(d)}`}
        etiqueta={
          d.avisar ? `Avisando de ${contrato}: pulsa para quitar el aviso` : `Avisarme si vuelve a salir: ${contrato}`
        }
        onClick={() => onAvisar(d)}
      >
        {d.avisar ? 'Avisando' : 'Avisarme'}
      </Boton>
      {d.encontrada_id && (
        <Boton
          variante="texto"
          tamano="pequeno"
          etiqueta={`Ver la nueva licitación de ${contrato}`}
          onClick={() => onVerLicitacion(d.encontrada_id)}
        >
          Ver la nueva
        </Boton>
      )}
      <EstadoContacto d={d} clave={claveTestid(d)} onVer={onVerContacto} />
    </span>
  );
}

const claveTestid = (d) => `${d.licitacion_id}-${d.lote || 'contrato'}`;

// El encaje que tendríamos. El número abre cómo sale: en un título al pasar el ratón no se leería en el móvil ni con teclado.
function CeldaEncaje({ d, onVerEncaje }) {
  const e = d.encaje;
  if (!e || e.valor === null)
    return (
      <span className="text-tinta-2" title="Faltan datos para el encaje" data-testid={`encaje-${claveTestid(d)}`}>
        —
      </span>
    );
  return (
    <span className="grid justify-items-end" data-testid={`encaje-${claveTestid(d)}`}>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={`Encaje ${e.valor} de ${contratoDesierta(d)}: ver cómo sale`}
        className="-mx-2 -my-1 px-2 py-1 font-bold text-tinta underline decoration-dotted underline-offset-2 bg-transparent border-0 cursor-pointer"
        onClick={(ev) => {
          parar(ev);
          onVerEncaje(d);
        }}
      >
        {e.valor}
      </button>
      {!e.elegible && <small className="text-leyenda text-impide whitespace-nowrap">no elegible</small>}
    </span>
  );
}

function DialogoEncaje({ d, onCerrar }) {
  return (
    <Dialogo abierto titulo={textoEncaje(d.encaje)} onCerrar={onCerrar} ancho={560} testid="desierta-encaje">
      <div className="max-h-[70vh] overflow-auto">
        <p className="m-0 mb-3 text-tabla text-tinta-2">
          <b className="text-tinta">{contratoDesierta(d)}</b>. Es el que tendríamos con nuestros datos de hoy y lo que
          pedía este contrato; el de su ficha se calcula de otra forma. Si lo vuelven a publicar, puede pedir otra cosa.
        </p>
        <ComoSaleElEncaje encaje={d.encaje} />
      </div>
    </Dialogo>
  );
}

function columnas({ onAvisar, ocupado, onVerLicitacion, onVerEncaje, onVerContacto }) {
  return [
    {
      clave: 'titulo',
      titulo: 'Contrato',
      celda: (d) => (
        <span className="grid">
          <button
            type="button"
            className="text-left font-medium text-cuerpo text-tinta bg-transparent border-0 p-0 cursor-pointer hover:underline"
            onClick={(e) => {
              parar(e);
              onVerLicitacion(d.licitacion_id);
            }}
            title={d.titulo}
          >
            {d.titulo_corto}
          </button>
          {d.lote && (
            <span className="text-leyenda text-tinta">
              Lote {d.lote}
              {d.nombre_lote ? ` · ${d.nombre_lote}` : ''}
            </span>
          )}
          <span className="text-leyenda text-tinta-2">{d.organo}</span>
          <ContactoOrgano d={d} />
          <YaContactado d={d} clave={claveTestid(d)} />
        </span>
      ),
    },
    // Lo que se puede ordenar lleva la clave con que lo pide GET /desiertas.
    {
      clave: 'tematica',
      titulo: 'Temática',
      alinear: 'derecha',
      ordenable: true,
      primero: 'desc',
      celda: (d) => <CeldaTematica id={claveTestid(d)} afinidad={d.afinidad} />,
      ancho: 90,
    },
    {
      clave: 'encaje',
      titulo: 'Encaje',
      alinear: 'derecha',
      celda: (d) => <CeldaEncaje d={d} onVerEncaje={onVerEncaje} />,
      ancho: 80,
    },
    {
      clave: 'fecha',
      titulo: 'Fecha',
      ordenable: true,
      primero: 'desc',
      celda: (d) => <span className="whitespace-nowrap">{fechaCorta(d.fecha)}</span>,
    },
    { clave: 'importe', titulo: 'Importe', alinear: 'derecha', celda: (d) => euros(d.importe), ancho: 90 },
    { clave: 'que_paso', titulo: 'Qué pasó', celda: (d) => d.que_paso },
    {
      clave: 'avisar',
      titulo: <span className="sr-only">Aviso y contacto</span>,
      nitida: true,
      ancho: 120,
      celda: (d) => (
        <CeldaAviso
          d={d}
          onAvisar={onAvisar}
          ocupada={ocupado.has(d.id)}
          onVerLicitacion={onVerLicitacion}
          onVerContacto={onVerContacto}
        />
      ),
    },
  ];
}

/**
 * consulta: la de GET /desiertas (consultaDesiertas), que ya lleva el orden; orden, onOrden: el que ha elegido la persona, o
 * null; onVerLicitacion(id): abre la ficha. Se monta al abrir la pestaña: al volver a ella empieza de la primera página.
 */
export default function DesiertasVista({ consulta, version, orden, onOrden, onVerLicitacion }) {
  const lista = useFilasVistas(licitacionesApi.desiertas, consulta, version);
  const { alDia, cargar, verMas } = lista;
  // Mientras llega otra consulta se siguen viendo las filas de la anterior, apagadas para que no parezcan las nuevas: sin la
  // tabla, quien ordena con el teclado perdería la cabecera que acaba de pulsar.
  const carga = alDia || lista.carga.data?.total > 0 ? lista.carga : { kind: 'loading' };
  // Cada fila con su aviso en marcha; y el resultado de un aviso se enseña junto a la lista de su consulta. Si falló, con
  // cualquiera: nadie más le dice a la persona que el aviso no se ha guardado.
  const [ocupado, setOcupado] = useState(() => new Set());
  const [resultado, setResultado] = useState(null);
  const [conEncaje, setConEncaje] = useState(null);
  const [conContacto, setConContacto] = useState(null);
  const marcar = (id, en) =>
    setOcupado((antes) => {
      const ahora = new Set(antes);
      if (en) ahora.add(id);
      else ahora.delete(id);
      return ahora;
    });
  const avisar = async (d) => {
    marcar(d.id, true);
    try {
      await licitacionesApi.avisarDesierta({ licitacion_id: d.licitacion_id, lote: d.lote }, !d.avisar);
      setResultado({ tono: 'ok', texto: d.avisar ? AVISO_DEJADA : AVISO_SEGUIDA, consulta });
      await cargar();
    } catch (e) {
      setResultado({ tono: 'error', texto: e.message, consulta });
    } finally {
      marcar(d.id, false);
    }
  };
  const guardarContacto = async (cambio) => {
    try {
      await licitacionesApi.contactoDesierta(cambio);
    } catch (e) {
      // Otra persona lo cambió antes: el diálogo enseña lo suyo, aunque con los filtros puestos la fila ya no salga.
      if (e.code === 'conflicto') {
        const [seguimiento] = await Promise.all([licitacionesApi.verContactoDesierta(cambio), cargar()]);
        setConContacto((c) => c && { ...c, seguimiento });
      }
      throw e;
    }
    setConContacto(null);
    setResultado({ tono: 'ok', texto: AVISO_CONTACTO, consulta });
    await cargar();
  };
  const aviso = resultado?.tono === 'error' || resultado?.consulta === consulta ? resultado : null;
  const datos = carga.kind === 'ready' ? carga.data : null;
  return (
    <div className="grid gap-1.5 min-w-0" data-testid="desiertas">
      {aviso && <Aviso tono={aviso.tono}>{aviso.texto}</Aviso>}
      {carga.kind === 'loading' && <Esqueleto lineas={5} etiqueta="Cargando desiertas…" />}
      {carga.kind === 'error' && <Aviso tono="error">{carga.message}</Aviso>}
      {datos && carga.fallo && <Aviso tono="error">{carga.fallo}</Aviso>}
      {datos && datos.total === 0 && (
        <Vacio
          titulo="Ninguna desierta en los últimos 12 meses"
          texto="Con estos filtros no queda ninguna. Quita algún filtro o ajusta tus CPV en Ajustes."
        />
      )}
      {datos && datos.total > 0 && (
        <div
          aria-busy={!alDia}
          className={`grid gap-1.5 min-w-0 transition-opacity motion-reduce:transition-none ${alDia ? '' : 'opacity-60'}`}
        >
          <Tabla
            columnas={columnas({
              ...{ onAvisar: avisar, ocupado, onVerLicitacion },
              ...{ onVerEncaje: setConEncaje, onVerContacto: setConContacto },
            })}
            filas={datos.items}
            orden={ordenALaVista(orden, datos.orden)}
            onOrden={onOrden}
            yaOrdenadas
            onFila={(d) => onVerLicitacion(d.licitacion_id)}
            etiqueta="Oportunidades: Desiertas"
            testid="tabla-desiertas"
          />
          <div className="flex flex-wrap items-center gap-3">
            {/* role="status": al pulsar «Ver más», un lector de pantalla dice cuántas hay ya, sin releer la tabla. */}
            <p role="status" data-testid="lista-pie" className="m-0 text-leyenda text-tinta-2">
              {textoPieDesiertas(datos.items.length, datos.total)}
            </p>
            {datos.items.length < Math.min(datos.total, MAX_FILAS) && (
              <Boton tamano="pequeno" onClick={verMas} testid="lista-ver-mas">
                Ver {Math.min(50, datos.total - datos.items.length)} más
              </Boton>
            )}
          </div>
        </div>
      )}
      {conEncaje && <DialogoEncaje d={conEncaje} onCerrar={() => setConEncaje(null)} />}
      {conContacto && (
        <DialogoContacto
          d={datos?.items.find((d) => d.id === conContacto.id) ?? conContacto}
          onGuardar={guardarContacto}
          onCerrar={() => setConContacto(null)}
        />
      )}
    </div>
  );
}
