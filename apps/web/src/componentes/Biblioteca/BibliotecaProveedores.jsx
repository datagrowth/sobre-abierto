// Biblioteca › Proveedores: a quién pedir cada cosa, agrupado por caso (el tema o la necesidad que cubre). Cada proveedor es
// una nota de la carpeta Conocimiento de Drive: aquí se leen y, si las notas se pueden escribir desde la web, se añaden.
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { bibliotecaApi } from '../../lib/bibliotecaApi';
import {
  agruparPorCaso,
  CARPETA_PROVEEDORES,
  casosDe,
  notaDeProveedor,
  PLANTILLA_PROVEEDOR,
  proveedoresDe,
} from '../../lib/proveedoresFormato';
import { plural, urlEnlazable } from '../../lib/formato';
import useCarga from '../../hooks/useCarga';
import { AreaTexto, Aviso, Boton, Campo, Chip, Dialogo, Entrada, Esqueleto, Selector, Tabla, Vacio } from '../ui';
import { cleanFileName, describeWriteError, joinNotePath, useVaultMode } from './bibliotecaNotaAyudas';

const VACIO = { nombre: '', caso: '', ofrece: '', precio: '', enlace: '', contacto: '', notas: '' };
const DESCARGA = `data:text/markdown;charset=utf-8,${encodeURIComponent(PLANTILLA_PROVEEDOR)}`;

function Enlace({ url }) {
  const destino = urlEnlazable(url);
  if (!destino) return url;
  return (
    <a href={destino} target="_blank" rel="noopener noreferrer" className="text-tinta underline">
      {destino.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '')}
    </a>
  );
}

// El ancho mínimo evita que en un móvil una columna de texto se quede en una palabra por línea: se desplaza la tabla.
const texto = (v, minimo = 'min-w-[140px]') => (
  <span className={`block [overflow-wrap:anywhere] ${minimo}`}>{v ?? '—'}</span>
);

function columnas(onOpenNote) {
  return [
    {
      clave: 'title',
      titulo: 'Proveedor',
      ancho: '20%',
      celda: (p) => (
        <span className="grid gap-0.5 justify-items-start min-w-[140px] [overflow-wrap:anywhere]">
          <button
            type="button"
            onClick={() => onOpenNote(p.path)}
            className="p-0 bg-transparent border-0 cursor-pointer text-left font-semibold text-tinta underline underline-offset-3"
          >
            {p.title}
          </button>
          {p.enlace && <Enlace url={p.enlace} />}
          {p.revisar && (
            <Chip
              tono="riesgo"
              title="Lleva más de 12 meses sin revisar: el precio o el contacto pueden haber cambiado"
            >
              Revisar
            </Chip>
          )}
        </span>
      ),
    },
    { clave: 'ofrece', titulo: 'Qué ofrece', ancho: '25%', celda: (p) => texto(p.ofrece, 'min-w-[160px]') },
    { clave: 'precio', titulo: 'Precio orientativo', ancho: '15%', celda: (p) => texto(p.precio, 'min-w-[110px]') },
    { clave: 'contacto', titulo: 'Contacto', ancho: '18%', celda: (p) => texto(p.contacto) },
    { clave: 'notas', titulo: 'Notas', celda: (p) => texto(p.notas, 'min-w-[240px]') },
  ];
}

/** Siempre se pueden hacer en Drive, que es donde viven; abierto de serie si desde la web no se puede. */
function DesdeDrive({ abierto }) {
  return (
    <details open={abierto} data-testid="proveedores-drive" className="text-tabla text-tinta">
      <summary className="cursor-pointer font-semibold">Añadirlos o cambiarlos en Drive</summary>
      <div className="grid gap-2 mt-2 max-w-3xl">
        <p className="m-0">
          Cada proveedor es un archivo de texto acabado en «.md» en la carpeta «{CARPETA_PROVEEDORES}» de Conocimiento.{' '}
          <a href={DESCARGA} download="Nombre del proveedor.md" className="text-tinta underline">
            Descarga la plantilla
          </a>
          , rellénala con un editor de texto y sube el archivo a esa carpeta, en Drive o con «Subir documento». Deja las
          comillas: sin ellas, unos dos puntos en un dato estropean la ficha entera. Un documento de Google no vale. Si
          el proveedor sirve para varios casos, ponlos así:{' '}
          <code>caso: [&quot;Encuestas&quot;, &quot;Datos&quot;]</code>.
        </p>
        <pre className="m-0 p-3 rounded-control border border-borde bg-superficie-2 text-leyenda font-mono whitespace-pre-wrap">
          {PLANTILLA_PROVEEDOR.trim()}
        </pre>
      </div>
    </details>
  );
}

function NuevoProveedor({ casos, onCreado, onSoloLectura, onCerrar }) {
  const [d, setD] = useState(VACIO);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState(null);
  const archivo = cleanFileName(d.nombre, { strict: true });
  const enlaceMal = d.enlace.trim() !== '' && !urlEnlazable(d.enlace);
  const campo = (clave) => ({ value: d[clave], onChange: (e) => setD((x) => ({ ...x, [clave]: e.target.value })) });
  // Mientras se guarda no se cierra: si falla, quien lo ha escrito tiene que saberlo.
  const cerrar = () => !guardando && onCerrar();
  const guardar = async () => {
    setGuardando(true);
    setError(null);
    const ruta = joinNotePath(CARPETA_PROVEEDORES, archivo);
    try {
      await bibliotecaApi.notes.create(ruta, notaDeProveedor(d));
      onCreado(d.nombre.trim());
    } catch (e) {
      if (e.code === 'read_only') onSoloLectura();
      setError(e.code === 'exists' ? `Ya hay una nota en «${ruta}». Ábrela para cambiarla.` : describeWriteError(e));
      setGuardando(false);
    }
  };
  return (
    <Dialogo
      abierto
      titulo="Añadir proveedor"
      onCerrar={cerrar}
      ancho={560}
      testid="proveedor-nuevo"
      acciones={
        <>
          <Boton onClick={cerrar} disabled={guardando}>
            Cancelar
          </Boton>
          <Boton
            variante="principal"
            escribe
            cargando={guardando}
            disabled={!archivo || !d.caso.trim() || enlaceMal}
            onClick={guardar}
            testid="proveedor-guardar"
          >
            Guardar
          </Boton>
        </>
      }
    >
      <div className="max-h-[60vh] overflow-auto">
        <Campo etiqueta="Nombre" ayuda="Obligatorio.">
          <Entrada {...campo('nombre')} maxLength={120} required />
        </Campo>
        <Campo
          etiqueta="Caso"
          ayuda="Obligatorio. El tema o la necesidad que cubre. Los que comparten caso salen juntos."
        >
          <Entrada {...campo('caso')} maxLength={80} list="casos-de-proveedores" required />
        </Campo>
        <datalist id="casos-de-proveedores">
          {casos.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <Campo etiqueta="Qué ofrece">
          <Entrada {...campo('ofrece')} maxLength={300} />
        </Campo>
        <Campo etiqueta="Precio orientativo">
          <Entrada {...campo('precio')} maxLength={120} placeholder="Desde 500 € al mes" />
        </Campo>
        <Campo etiqueta="Enlace" error={enlaceMal ? 'Tiene que empezar por https:// o http://' : null}>
          <Entrada {...campo('enlace')} invalido={enlaceMal} maxLength={300} placeholder="https://" />
        </Campo>
        <Campo etiqueta="Contacto" ayuda="Lo ve todo el equipo y Hermes lo puede leer, como cualquier nota.">
          <Entrada {...campo('contacto')} maxLength={200} />
        </Campo>
        <Campo etiqueta="Notas">
          <AreaTexto {...campo('notas')} rows={3} maxLength={4000} />
        </Campo>
        {error && <Aviso tono="error">{error}</Aviso>}
      </div>
    </Dialogo>
  );
}

export default function BibliotecaProveedores({ onOpenNote }) {
  const carga = useCarga(() => bibliotecaApi.vault.notes(), []);
  const [modo, setModo] = useVaultMode();
  const [f, setF] = useState({ caso: '', texto: '' });
  const [nuevo, setNuevo] = useState(false);
  const [creado, setCreado] = useState(null);
  if (carga.kind === 'loading') return <Esqueleto lineas={5} />;
  if (carga.kind === 'error') return <Aviso tono="error">{carga.message}</Aviso>;
  const proveedores = proveedoresDe(carga.data.items);
  const casos = casosDe(proveedores);
  const grupos = agruparPorCaso(proveedores, f);
  return (
    <div data-testid="biblioteca-proveedores" className="grid gap-4 min-w-0">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex-1 min-w-[200px]">
          <Entrada
            value={f.texto}
            onChange={(e) => setF((x) => ({ ...x, texto: e.target.value }))}
            placeholder="Buscar por nombre, lo que ofrece, contacto o notas"
            aria-label="Buscar proveedores"
          />
        </div>
        <div className="min-w-[180px]">
          <Selector
            aria-label="Caso"
            value={f.caso}
            onChange={(e) => setF((x) => ({ ...x, caso: e.target.value }))}
            opciones={[{ valor: '', texto: 'Todos los casos' }, ...casos.map((c) => ({ valor: c, texto: c }))]}
          />
        </div>
        {modo === 'local' && (
          <Boton variante="principal" escribe Icono={Plus} onClick={() => setNuevo(true)}>
            Añadir proveedor
          </Boton>
        )}
      </div>
      {creado && (
        <Aviso tono="ok">
          Guardado «{creado}» en la carpeta {CARPETA_PROVEEDORES} de Conocimiento.
        </Aviso>
      )}
      {proveedores.length === 0 && (
        <Vacio
          titulo="Aún no hay proveedores"
          texto="Guarda aquí a quién pedir cada cosa: datos, encuestas, traducciones… con su precio orientativo y su contacto."
        />
      )}
      {proveedores.length > 0 && grupos.length === 0 && (
        <p className="m-0 text-tabla text-tinta-2">Ningún proveedor con esos filtros.</p>
      )}
      {grupos.map((g) => (
        <section key={g.caso} aria-label={g.caso} className="grid gap-1.5 min-w-0">
          <h2 className="m-0 text-bloque font-bold text-tinta">
            {g.caso}{' '}
            <small className="text-leyenda font-normal text-tinta-2">
              {plural(g.proveedores.length, 'proveedor', 'proveedores')}
            </small>
          </h2>
          <Tabla
            etiqueta={`Proveedores: ${g.caso}`}
            columnas={columnas(onOpenNote)}
            filas={g.proveedores}
            claveFila={(p) => p.path}
          />
        </section>
      ))}
      <DesdeDrive abierto={modo === 'server' || modo === 'unknown'} />
      {nuevo && (
        <NuevoProveedor
          casos={casos}
          onCerrar={() => setNuevo(false)}
          onSoloLectura={() => setModo('server')}
          onCreado={(nombre) => {
            setNuevo(false);
            setCreado(nombre);
            // Con el filtro o la búsqueda de antes podría no verse el que se acaba de guardar.
            setF({ caso: '', texto: '' });
            carga.recargar();
          }}
        />
      )}
    </div>
  );
}
