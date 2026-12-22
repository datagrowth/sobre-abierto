// Una plataforma autonómica leída directamente, frente a lo que ha entregado la PLACSP: qué falta y cuánto antes llega.
import { useEffect, useState } from 'react';
import { licitacionesApi } from '../../lib/licitacionesApi';
import { FUENTES_DIRECTAS, textoDetalles } from '../../lib/fuentesFormato';
import { fechaConHora, fechaCorta, plural } from '../../lib/formato';
import { KPI } from '../Biblioteca/bibliotecaUi';
import { Aviso, Esqueleto, Tabla, Tarjeta } from '../ui';

const COLUMNAS = [
  {
    clave: 'titulo',
    titulo: 'Licitación',
    celda: (l) => (
      <a href={l.url} target="_blank" rel="noreferrer" className="text-tinta">
        {l.titulo}
      </a>
    ),
  },
  { clave: 'organo', titulo: 'Órgano' },
  { clave: 'fecha_limite', titulo: 'Fin de plazo', celda: (l) => fechaConHora(l.fecha_limite) },
];

function EnPlazo({ total, items }) {
  if (!total) return <p className="m-0 text-cuerpo text-tinta-2">La PLACSP tiene todas las que siguen en plazo.</p>;
  return (
    <div className="grid gap-2">
      <h4 className="m-0 text-tabla font-bold text-tinta">
        {plural(
          total,
          'licitación en plazo que no está en la PLACSP',
          'licitaciones en plazo que no están en la PLACSP',
        )}
      </h4>
      {items.length < total && (
        <p className="m-0 text-leyenda text-tinta-2">Se muestran las {items.length} que antes vencen.</p>
      )}
      <Tabla columnas={COLUMNAS} filas={items} etiqueta="Licitaciones en plazo que no están en la PLACSP" alto={420} />
    </div>
  );
}

function Contenido({ d, fuente }) {
  const detalles = textoDetalles(d.detalles, fuente);
  return (
    <div className="grid gap-4">
      {d.modo === 'comparar' && (
        <Aviso tono="info">
          Esta fuente solo se compara: sus licitaciones no entran en Oportunidades. La activa quien administra el
          servidor.
        </Aviso>
      )}
      <div className="flex flex-wrap gap-3">
        <KPI label="Licitaciones" value={d.licitaciones} hint={`vistas desde el ${fechaCorta(d.desde)}`} />
        <KPI label="Ya en la PLACSP" value={d.en_placsp} hint="con el mismo enlace a su ficha" />
        <KPI
          label="Recién publicadas"
          value={d.recientes}
          hint="hace menos de dos días; la PLACSP tarda en recogerlas"
        />
        <KPI label="Solo aquí" value={d.solo_aqui} hint="más de dos días sin llegar por la PLACSP" />
        {d.adelanto && (
          <KPI
            label="Adelanto"
            value={`${d.adelanto.horas} h`}
            hint={`mediana de ${plural(d.adelanto.licitaciones, 'licitación que llegó', 'licitaciones que llegaron')} antes`}
          />
        )}
      </div>
      {detalles && <p className="m-0 text-cuerpo text-tinta-2">{detalles}</p>}
      <EnPlazo {...d.en_plazo} />
    </div>
  );
}

export default function FuenteDirectaVista({ fuente }) {
  const [carga, setCarga] = useState({ kind: 'loading' });
  useEffect(() => {
    let vigente = true;
    const poner = (c) => vigente && setCarga(c);
    licitacionesApi.fuenteDirecta(fuente).then(
      (data) => poner({ kind: 'ready', data }),
      (e) => poner({ kind: 'error', message: e.message }),
    );
    return () => {
      vigente = false;
    };
  }, [fuente]);
  return (
    <Tarjeta
      titulo={FUENTES_DIRECTAS[fuente]}
      testid={`directa-${fuente}`}
      subtitulo="Se lee directamente, sin esperar a que la PLACSP la recoja. Lo visto por primera vez en los últimos 30 días."
    >
      {carga.kind === 'loading' && <Esqueleto lineas={3} />}
      {carga.kind === 'error' && <Aviso tono="error">{carga.message}</Aviso>}
      {carga.kind === 'ready' && <Contenido d={carga.data} fuente={fuente} />}
    </Tarjeta>
  );
}
