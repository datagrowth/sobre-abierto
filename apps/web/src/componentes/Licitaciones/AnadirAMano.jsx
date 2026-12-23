// «Añadir a mano» de Oportunidades: primero se busca si ya está guardada, por su enlace o su expediente, y solo si no lo
// está se piden los datos. Al acabar se abre su ficha, que es donde se suben los pliegos.
import { useEffect, useRef, useState } from 'react';
import { licitacionesApi } from '../../lib/licitacionesApi';
import { busquedaDeAlta, cuerpoDeAlta, formularioDe, plazoPasado, textoInicial } from '../../lib/altaManual';
import { fechaCorta, horaPlazo, plural, segundaHora } from '../../lib/formato';
import { Aviso, Boton, Campo, Dialogo, Entrada } from '../ui';

const VACIO = { expediente: '', titulo: '', organo: '', enlace: '', fecha_limite: '', importe: '', cpvs: '' };

// Lo largo se desplaza por dentro (en un móvil no cabe entero) y los botones quedan siempre a la vista.
const DESPLAZABLE = 'max-h-[60dvh] overflow-y-auto -mx-1 px-1';

function useEnvio() {
  const [estado, setEstado] = useState({ enviando: false, error: '' });
  const enviar = async (accion) => {
    setEstado({ enviando: true, error: '' });
    try {
      await accion();
      setEstado({ enviando: false, error: '' });
    } catch (e) {
      setEstado({ enviando: false, error: e.message });
    }
  };
  return { ...estado, enviar };
}

function ErrorEnvio({ error }) {
  return (
    error && (
      <div className="mb-3">
        <Aviso tono="error">{error}</Aviso>
      </div>
    )
  );
}

function Buscar({ inicial, onEncontradas, onCerrar }) {
  const [texto, setTexto] = useState(inicial);
  const { enviando, error, enviar } = useEnvio();
  const buscar = (e) => {
    e.preventDefault();
    const busqueda = busquedaDeAlta(texto);
    enviar(async () => onEncontradas(busqueda, await licitacionesApi.buscarParaAlta(busqueda)));
  };
  return (
    <form onSubmit={buscar} data-testid="alta-buscar">
      <Campo
        etiqueta="Enlace o número de expediente"
        ayuda="Si ya está guardada, se abre su ficha. El enlace es el de su ficha en la plataforma; en la PLACSP, el que lleva «idEvl»."
      >
        <Entrada value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={2000} required />
      </Campo>
      <ErrorEnvio error={error} />
      <div className="flex gap-2">
        <Boton submit variante="principal" cargando={enviando} testid="alta-continuar">
          Buscar
        </Boton>
        <Boton variante="texto" onClick={onCerrar}>
          Cancelar
        </Boton>
      </div>
    </form>
  );
}

function textoGuardadas({ por, coincidencias, total }) {
  if (por === 'enlace') return 'Ya está guardada: es la del mismo enlace.';
  const n = coincidencias.length;
  const cuantas = `Hay ${plural(total, 'guardada', 'guardadas')} con ese expediente`;
  if (total > n) return `${cuantas} y estas son las ${n} últimas. ¿Es alguna de estas?`;
  return `${cuantas}. ${n === 1 ? '¿Es esta?' : '¿Es alguna de estas?'}`;
}

function Guardadas({ por, coincidencias, total, onAbrir, onOtra, enviando, error }) {
  const titulo = useRef(null);
  // El paso anterior ha desaparecido con lo que tenía el foco.
  useEffect(() => titulo.current?.focus(), []);
  return (
    <div data-testid="alta-guardadas">
      <p ref={titulo} tabIndex={-1} className="m-0 mb-2 text-tabla text-tinta outline-none">
        {textoGuardadas({ por, coincidencias, total })}
      </p>
      <ul className={`list-none m-0 mb-3 ${DESPLAZABLE}`}>
        {coincidencias.map((c) => (
          <li key={c.id} className="py-2 border-0 border-t border-solid border-borde">
            <button
              type="button"
              onClick={() => onAbrir(c.id)}
              data-testid={`alta-abrir-${c.id}`}
              className="bg-transparent border-0 p-0 text-left text-tabla font-bold text-tinta underline underline-offset-3 cursor-pointer wrap-anywhere"
            >
              {c.titulo}
            </button>
            <span className="block text-leyenda text-tinta-2 wrap-anywhere">
              {[c.organo, c.expediente, c.fecha_limite && `cierre ${fechaCorta(c.fecha_limite)}`]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </li>
        ))}
      </ul>
      <ErrorEnvio error={error} />
      {por === 'expediente' && (
        <Boton onClick={onOtra} cargando={enviando} testid="alta-otra">
          {coincidencias.length === 1 ? 'No es esta: añadirla' : 'No es ninguna: añadirla'}
        </Boton>
      )}
    </div>
  );
}

function AyudaPlazo({ plazo }) {
  const canarias = segundaHora(horaPlazo(plazo));
  if (plazoPasado(plazo)) return 'Ese plazo ya ha pasado: se guardará, pero no saldrá en Por revisar.';
  return canarias ? `Las ${canarias} en Canarias.` : 'Sin plazo, se queda en Por revisar hasta que la descartes.';
}

function Formulario({ intro, enviarTexto, datos, onDatos, onEnviar, onCerrar, enviando, error }) {
  const [errores, setErrores] = useState({});
  const formulario = useRef(null);
  const plazo = useRef(null);
  // El primer campo con error puede estar fuera de la vista.
  useEffect(() => formulario.current?.querySelector('[aria-invalid="true"]')?.focus(), [errores]);
  const campo = (clave) => ({
    value: datos[clave],
    onChange: (e) => onDatos({ ...datos, [clave]: e.target.value }),
    invalido: Boolean(errores[clave]),
  });
  const enviar = (e) => {
    e.preventDefault();
    const { errores: malos, cuerpo } = cuerpoDeAlta(datos);
    // Con la fecha o la hora a medias, el campo dice que está vacío: se guardaría sin plazo.
    if (plazo.current.validity.badInput) malos.fecha_limite = 'La fecha o la hora están a medias.';
    setErrores(malos);
    if (!Object.keys(malos).length) onEnviar(cuerpo);
  };
  return (
    <form ref={formulario} onSubmit={enviar} data-testid="alta-formulario" noValidate>
      <div className={DESPLAZABLE}>
        <p className="m-0 mb-3 text-tabla text-tinta-2">{intro}</p>
        <Campo etiqueta="Expediente" error={errores.expediente}>
          <Entrada {...campo('expediente')} maxLength={100} autoFocus />
        </Campo>
        <Campo etiqueta="Título" error={errores.titulo}>
          <Entrada {...campo('titulo')} maxLength={1000} />
        </Campo>
        <Campo etiqueta="Órgano de contratación" error={errores.organo}>
          <Entrada {...campo('organo')} maxLength={300} />
        </Campo>
        <Campo
          etiqueta="Enlace a su ficha"
          ayuda="De la PLACSP (el que lleva «idEvl») o de las plataformas de Madrid, Cataluña o Euskadi. Con él, si después llega por una fuente oficial, queda una sola."
        >
          <Entrada {...campo('enlace')} maxLength={2000} />
        </Campo>
        <div className="grid gap-x-3 sm:grid-cols-2">
          <Campo
            etiqueta="Fin del plazo (hora peninsular)"
            ayuda={<AyudaPlazo plazo={datos.fecha_limite} />}
            error={errores.fecha_limite}
          >
            <Entrada {...campo('fecha_limite')} ref={plazo} type="datetime-local" />
          </Campo>
          <Campo etiqueta="Importe sin IVA (€)" error={errores.importe}>
            <Entrada {...campo('importe')} inputMode="decimal" maxLength={30} />
          </Campo>
        </div>
        <Campo etiqueta="CPV" ayuda="Uno o varios, separados por comas." error={errores.cpvs}>
          <Entrada {...campo('cpvs')} maxLength={600} />
        </Campo>
      </div>
      <ErrorEnvio error={error} />
      <div className="flex gap-2">
        <Boton submit variante="principal" cargando={enviando} escribe testid="alta-guardar">
          {enviarTexto}
        </Boton>
        <Boton variante="texto" onClick={onCerrar}>
          Cancelar
        </Boton>
      </div>
    </form>
  );
}

function Pasos({ inicial, onAbrir, onCerrar }) {
  const [datos, setDatos] = useState(VACIO);
  // Lo guardado que puede ser la misma; `siguiente`: qué hacer si no lo es.
  const [guardadas, setGuardadas] = useState(null);
  const [paso, setPaso] = useState('buscar');
  // Las que ya se han enseñado y no eran: el servidor no vuelve a preguntar por ellas.
  const [vistas, setVistas] = useState([]);
  const { enviando, error, enviar } = useEnvio();

  const alBuscar = (busqueda, r) => {
    setDatos({ ...datos, ...busqueda });
    if (r.por === 'enlace' && r.coincidencias.length) return onAbrir(r.coincidencias[0].id);
    setGuardadas(r);
    return setPaso(r.coincidencias.length ? 'guardadas' : 'formulario');
  };
  const anadir = (cuerpo, yaVistas = vistas) =>
    enviar(async () => {
      const r = await licitacionesApi.anadirAMano({ ...cuerpo, vistas: yaVistas });
      if (r.nueva) return onAbrir(r.id);
      setGuardadas({ ...r, cuerpo });
      return setPaso('guardadas');
    });
  const alSerOtra = () => {
    const yaVistas = [...vistas, ...guardadas.coincidencias.map((c) => c.id)];
    setVistas(yaVistas);
    return guardadas.cuerpo ? anadir(guardadas.cuerpo, yaVistas) : setPaso('formulario');
  };

  if (paso === 'buscar') return <Buscar inicial={inicial} onEncontradas={alBuscar} onCerrar={onCerrar} />;
  if (paso === 'guardadas')
    return <Guardadas {...guardadas} onAbrir={onAbrir} onOtra={alSerOtra} enviando={enviando} error={error} />;
  return (
    <Formulario
      intro="No está guardada. Escribe lo que sepas: son obligatorios el expediente, el título y el órgano."
      enviarTexto="Añadir a Por revisar"
      datos={datos}
      onDatos={setDatos}
      onEnviar={(cuerpo) => anadir(cuerpo)}
      onCerrar={onCerrar}
      enviando={enviando}
      error={error}
    />
  );
}

/** buscado: lo que hay escrito en el buscador de la lista, por si ya es el enlace o el expediente. */
export default function AnadirAMano({ abierto, buscado, onAbrir, onCerrar }) {
  return (
    <Dialogo abierto={abierto} titulo="Añadir una licitación a mano" onCerrar={onCerrar} testid="dialogo-alta">
      {abierto && <Pasos inicial={textoInicial(buscado)} onAbrir={onAbrir} onCerrar={onCerrar} />}
    </Dialogo>
  );
}

function Correccion({ f, onHecho, onCerrar }) {
  const [datos, setDatos] = useState(() => formularioDe(f));
  const { enviando, error, enviar } = useEnvio();
  const corregir = (cuerpo) =>
    enviar(async () => {
      await licitacionesApi.corregirAMano(f.id, cuerpo);
      onHecho();
    });
  return (
    <Formulario
      intro="Se pueden corregir mientras no llegue por una fuente oficial. Desde entonces valen los suyos."
      enviarTexto="Guardar los cambios"
      datos={datos}
      onDatos={setDatos}
      onEnviar={corregir}
      onCerrar={onCerrar}
      enviando={enviando}
      error={error}
    />
  );
}

/** En la ficha de una que solo se ha añadido a mano: cambiar lo que se escribió. */
export function CorregirAMano({ f, onCambio }) {
  const [abierto, setAbierto] = useState(false);
  const cerrar = () => setAbierto(false);
  const hecho = () => {
    cerrar();
    onCambio();
  };
  return (
    <>
      <Boton tamano="pequeno" onClick={() => setAbierto(true)} escribe testid="corregir-a-mano">
        Corregir los datos
      </Boton>
      <Dialogo abierto={abierto} titulo="Corregir los datos" onCerrar={cerrar} testid="dialogo-corregir">
        {abierto && <Correccion f={f} onHecho={hecho} onCerrar={cerrar} />}
      </Dialogo>
    </>
  );
}
