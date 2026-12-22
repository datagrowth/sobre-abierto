// Lo que el BOE anuncia frente a lo que ha entregado la PLACSP, y los anuncios que no se han podido
// leer solos: se abren en el BOE y se quitan de la lista al darlos por revisados.
import { useCallback, useEffect, useState } from 'react';
import { licitacionesApi } from '../../lib/licitacionesApi';
import { fechaConHora, fechaCorta, plural } from '../../lib/formato';
import { KPI } from '../Biblioteca/bibliotecaUi';
import { Aviso, Boton, Esqueleto, Tabla, Tarjeta } from '../ui';

function columnas(onRevisado, ocupado) {
  return [
    { clave: 'fecha', titulo: 'Publicado', celda: (a) => fechaCorta(a.fecha) },
    {
      clave: 'titulo',
      titulo: 'Anuncio',
      celda: (a) => (
        <a href={a.url} target="_blank" rel="noreferrer" className="text-tinta">
          {a.titulo}
        </a>
      ),
    },
    { clave: 'motivo', titulo: 'Por qué se revisa' },
    { clave: 'fecha_limite', titulo: 'Fin de plazo', celda: (a) => fechaConHora(a.fecha_limite) },
    {
      clave: 'accion',
      titulo: 'Revisión',
      celda: (a) => (
        <Boton escribe cargando={ocupado === a.id} onClick={() => onRevisado(a.id)} testid={`boe-revisado-${a.id}`}>
          Dar por revisado
        </Boton>
      ),
    },
  ];
}

function PorRevisar({ d, onHecho }) {
  const [estado, setEstado] = useState({ ocupado: null, error: null });
  const revisar = async (id) => {
    setEstado({ ocupado: id, error: null });
    try {
      await licitacionesApi.revisarAnuncioBoe(id);
      await onHecho();
      setEstado({ ocupado: null, error: null });
    } catch (e) {
      setEstado({ ocupado: null, error: e.message });
    }
  };
  const { total, items } = d.por_revisar;
  if (!total) return <p className="m-0 text-cuerpo text-tinta-2">No hay anuncios por revisar.</p>;
  return (
    <div className="grid gap-2" data-testid="boe-por-revisar">
      <h4 className="m-0 text-tabla font-bold text-tinta">
        {plural(total, 'anuncio por revisar', 'anuncios por revisar')}
      </h4>
      <p className="m-0 text-leyenda text-tinta-2">
        No se pueden añadir solos. Ábrelos en el BOE por si alguno te interesa.
        {items.length < total ? ` Se muestran los ${items.length} más recientes.` : ''}
      </p>
      {estado.error && <Aviso tono="error">{estado.error}</Aviso>}
      <Tabla
        columnas={columnas(revisar, estado.ocupado)}
        filas={items}
        etiqueta="Anuncios del BOE por revisar"
        alto={420}
      />
    </div>
  );
}

function Contenido({ d, onHecho }) {
  return (
    <div className="grid gap-4">
      {d.modo === 'comparar' && (
        <Aviso tono="info">
          El BOE solo se compara: sus licitaciones no entran en Oportunidades. Lo activa quien administra el servidor.
        </Aviso>
      )}
      <div className="flex flex-wrap gap-3" data-testid="boe-cruce">
        <KPI label="Anuncios" value={d.anuncios} hint={`desde el ${fechaCorta(d.desde)}`} />
        <KPI label="Ya en la PLACSP" value={d.en_placsp} hint="con el mismo enlace a su ficha" />
        <KPI label="Solo en el BOE" value={d.solo_boe} hint="la PLACSP aún no las ha entregado" />
        <KPI label="Por comprobar" value={d.parecidas} hint="mismo órgano y expediente, otro enlace" />
        {d.sin_leer > 0 && <KPI label="Sin leer" value={d.sin_leer} hint="se leen en la próxima vuelta" />}
      </div>
      <PorRevisar d={d} onHecho={onHecho} />
      <p className="m-0 text-leyenda text-tinta-2">Datos de la Agencia Estatal Boletín Oficial del Estado.</p>
    </div>
  );
}

export default function BoeVista() {
  const [carga, setCarga] = useState({ kind: 'loading' });
  const cargar = useCallback(
    () =>
      licitacionesApi.boe().then(
        (data) => setCarga({ kind: 'ready', data }),
        (e) => setCarga({ kind: 'error', message: e.message }),
      ),
    [],
  );
  useEffect(() => {
    cargar();
  }, [cargar]);
  return (
    <Tarjeta
      titulo="Lo que anuncia el BOE"
      testid="boe"
      subtitulo="Los anuncios de licitación del BOE de los últimos 30 días, frente a lo que ha entregado la PLACSP. El BOE solo recoge una parte: el Estado y quien publica en él por su cuenta."
    >
      {carga.kind === 'loading' && <Esqueleto lineas={3} />}
      {carga.kind === 'error' && <Aviso tono="error">{carga.message}</Aviso>}
      {carga.kind === 'ready' && <Contenido d={carga.data} onHecho={cargar} />}
    </Tarjeta>
  );
}
