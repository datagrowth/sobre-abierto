// Oportunidades › Desiertas: lo que quedó desierto en los últimos 12 meses, con los filtros de Oportunidades, y
// «Avisarme» si el órgano lo vuelve a publicar: la nueva entra en Por revisar como «quedó desierta antes».
import { useCallback, useEffect, useRef, useState } from 'react';
import { licitacionesApi } from '../../lib/licitacionesApi';
import { euros, fechaCorta, urlEnlazable } from '../../lib/formato';
import {
  conFilasVistas,
  contratoDesierta,
  enlaceCorreo,
  enlaceTelefono,
  MAX_DESIERTAS,
  textoPieDesiertas,
} from '../../lib/oportunidadesFormato';
import usePeticionVigente from '../../hooks/usePeticionVigente';
import { Aviso, Boton, Esqueleto, Tabla, Vacio } from '../ui';

const AVISO_SEGUIDA = 'Si el órgano la vuelve a publicar, entrará en Por revisar como «quedó desierta antes».';
const AVISO_DEJADA = 'Ya no te avisamos de esta desierta.';

// Las páginas vistas se recargan juntas (un evento o «Avisarme» no devuelven a las 50 primeras) y en una sola petición,
// porque el servidor calcula la lista entera en cada una; otra consulta (un filtro, la búsqueda) vuelve a la primera.
// `cargar` y `verMas` van siempre con la consulta y las páginas vigentes, aunque quien los llame sea un cierre de un
// render anterior (el POST de avisar tarda), y una petición de una consulta que ya no es la vigente no quita el turno a
// la buena. Un fallo conserva las filas de esa consulta.
function useDesiertas(consulta, version) {
  const [carga, setCarga] = useState({ kind: 'loading', consulta });
  const quiero = useRef(1); // páginas pedidas
  const vistas = useRef({ consulta: null, n: 1 }); // páginas que se ven
  const actual = useRef(null); // la consulta vigente y su `pedir`
  const nuevaPeticion = usePeticionVigente();
  const pedir = useCallback(
    (n) => {
      if (actual.current?.consulta !== consulta) return Promise.resolve();
      const vigente = nuevaPeticion();
      quiero.current = n;
      return licitacionesApi.desiertas(conFilasVistas(consulta, n)).then(
        (data) => {
          if (!vigente()) return;
          vistas.current = { consulta, n };
          setCarga({ kind: 'ready', data, consulta });
        },
        (e) => {
          if (!vigente()) return;
          quiero.current = vistas.current.consulta === consulta ? vistas.current.n : 1;
          setCarga((previa) =>
            previa.kind === 'ready' && previa.consulta === consulta
              ? { ...previa, fallo: e.message }
              : { kind: 'error', message: e.message, consulta },
          );
        },
      );
    },
    [consulta, nuevaPeticion],
  );
  useEffect(() => {
    // Con otra consulta empieza de la primera página.
    const otra = actual.current?.consulta !== consulta;
    actual.current = { consulta, pedir };
    pedir(otra ? 1 : quiero.current);
  }, [pedir, consulta, version]);
  const cargar = useCallback(() => actual.current?.pedir(quiero.current), []);
  const verMas = useCallback(() => actual.current?.pedir(quiero.current + 1), []);
  // Con otra consulta no se enseña lo de la anterior mientras llega la nueva.
  return { carga: carga.consulta === consulta ? carga : { kind: 'loading' }, cargar, verMas };
}

// Las acciones de la fila no abren la ficha.
const parar = (e) => e.stopPropagation();

const ENLACE = 'text-tinta underline';

// Cómo preguntar al órgano si volverá a publicarla: su teléfono y su correo (mailto sin asunto) o, si el feed no los
// trae, la ficha en la plataforma que publica, donde puede estar. Los enlaces no abren la ficha de la fila.
function ContactoOrgano({ d }) {
  const tel = enlaceTelefono(d.contacto?.telefono);
  const correo = enlaceCorreo(d.contacto?.email);
  if (!tel && !correo) {
    const url = urlEnlazable(d.url);
    return (
      url && (
        <a href={url} target="_blank" rel="noopener noreferrer" onClick={parar} className={`text-leyenda ${ENLACE}`}>
          Ver contacto en la plataforma
        </a>
      )
    );
  }
  return (
    <span data-testid="contacto-desierta" className="text-leyenda text-tinta-2 [overflow-wrap:anywhere]">
      {tel && (
        <a href={tel} onClick={parar} aria-label={`Llamar a ${d.organo}: ${d.contacto.telefono}`} className={ENLACE}>
          {d.contacto.telefono}
        </a>
      )}
      {tel && correo && ' · '}
      {correo && (
        <a href={correo} onClick={parar} aria-label={`Escribir a ${d.organo}: ${d.contacto.email}`} className={ENLACE}>
          {d.contacto.email}
        </a>
      )}
    </span>
  );
}

function CeldaAviso({ d, onAvisar, ocupada, onVerLicitacion }) {
  const contrato = contratoDesierta(d);
  return (
    <span className="grid gap-1 justify-items-start" onClick={parar} onKeyDown={parar} role="presentation">
      <Boton
        tamano="pequeno"
        escribe
        variante={d.avisar ? 'texto' : undefined}
        cargando={ocupada}
        testid={`avisar-desierta-${d.licitacion_id}-${d.lote || 'contrato'}`}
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
    </span>
  );
}

function columnas(onAvisar, ocupado, onVerLicitacion) {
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
        </span>
      ),
    },
    { clave: 'fecha', titulo: 'Fecha', celda: (d) => <span className="whitespace-nowrap">{fechaCorta(d.fecha)}</span> },
    { clave: 'importe', titulo: 'Importe', alinear: 'derecha', celda: (d) => euros(d.importe), ancho: 110 },
    { clave: 'que_paso', titulo: 'Qué pasó', celda: (d) => d.que_paso },
    {
      clave: 'avisar',
      titulo: <span className="sr-only">Aviso</span>,
      nitida: true,
      ancho: 150,
      celda: (d) => (
        <CeldaAviso d={d} onAvisar={onAvisar} ocupada={ocupado.has(d.id)} onVerLicitacion={onVerLicitacion} />
      ),
    },
  ];
}

/**
 * consulta: la de GET /desiertas (consultaDesiertas); onVerLicitacion(id): abre la ficha. Se monta al abrir la pestaña:
 * al volver a ella empieza de la primera página.
 */
export default function DesiertasVista({ consulta, version, onVerLicitacion }) {
  const { carga, cargar, verMas } = useDesiertas(consulta, version);
  // Cada fila con su aviso en marcha; y el resultado de un aviso se enseña junto a la lista de su consulta. Si falló, con
  // cualquiera: nadie más le dice a la persona que el aviso no se ha guardado.
  const [ocupado, setOcupado] = useState(() => new Set());
  const [resultado, setResultado] = useState(null);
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
        <>
          <Tabla
            columnas={columnas(avisar, ocupado, onVerLicitacion)}
            filas={datos.items}
            onFila={(d) => onVerLicitacion(d.licitacion_id)}
            etiqueta="Oportunidades: Desiertas"
            testid="tabla-desiertas"
          />
          <div className="flex flex-wrap items-center gap-3">
            {/* role="status": al pulsar «Ver más», un lector de pantalla dice cuántas hay ya, sin releer la tabla. */}
            <p role="status" data-testid="lista-pie" className="m-0 text-leyenda text-tinta-2">
              {textoPieDesiertas(datos.items.length, datos.total)}
            </p>
            {datos.items.length < Math.min(datos.total, MAX_DESIERTAS) && (
              <Boton tamano="pequeno" onClick={verMas} testid="lista-ver-mas">
                Ver {Math.min(50, datos.total - datos.items.length)} más
              </Boton>
            )}
          </div>
        </>
      )}
    </div>
  );
}
