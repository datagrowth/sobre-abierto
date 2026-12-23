// Oportunidades, con texto escrito y sin resultados: dónde está lo que se buscaba, qué filtro lo dejó fuera o que nunca
// llegó, con el enlace para seguir desde ahí.
import { licitacionesApi } from '../../lib/licitacionesApi';
import { plural } from '../../lib/formato';
import { accionDonde, explicacion } from '../../lib/porQueNoSale';
import { ir } from '../../hooks/useRuta';
import useCarga from '../../hooks/useCarga';
import { Aviso, Boton, Esqueleto, Vacio } from '../ui';

const RECUPERAR =
  'Si está publicada en la PLACSP, puede que se perdiera al leerla: un administrador puede pedir que se vuelvan a leer esos días.';

function BotonRecuperar() {
  return (
    <Boton onClick={() => ir('ajustes', 'fuentes')} testid="por-que-recuperar">
      Recuperar un intervalo
    </Boton>
  );
}

function Explicada({ x, onAbrir, onPestana }) {
  const accion = accionDonde(x);
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2.5 border-0 border-t border-solid border-borde">
      <span className="grid grid-cols-1 gap-0.5 min-w-0 flex-1 basis-72">
        <button
          type="button"
          onClick={() => onAbrir(x.id)}
          className="min-w-0 bg-transparent border-0 p-0 text-left text-cuerpo font-bold text-tinta underline underline-offset-3 cursor-pointer wrap-anywhere"
        >
          {x.titulo}
        </button>
        <span className="text-leyenda text-tinta-2 wrap-anywhere">
          {x.organo} · {x.expediente}
        </span>
        <span className="text-tabla text-tinta" data-testid={`por-que-${x.id}`}>
          {explicacion(x)}
        </span>
      </span>
      {accion && (
        <Boton tamano="pequeno" onClick={() => (accion.pestana ? onPestana(accion.pestana) : ir('pipeline'))}>
          {accion.texto}
        </Boton>
      )}
    </li>
  );
}

/** consulta: la de GET /revision que no ha dado nada. Con otra consulta, móntalo de nuevo (key). */
export default function PorQueNoSale({ consulta, texto, version, onPestana, onAbrir }) {
  const carga = useCarga(() => licitacionesApi.porQueNoSale(consulta), [consulta], version);
  if (carga.kind === 'loading') return <Esqueleto lineas={3} etiqueta="Mirando dónde está…" />;
  if (carga.kind === 'error')
    return (
      <Aviso tono="error">
        No sale nada con «{texto}», y no se ha podido mirar por qué: {carga.message}
      </Aviso>
    );
  const { total, items } = carga.data;
  if (!total)
    return (
      <Vacio
        testid="por-que-no-sale"
        titulo={`No hemos recibido ninguna licitación con «${texto}»`}
        texto={`Prueba con el número de expediente o con menos palabras. ${RECUPERAR}`}
        accion={<BotonRecuperar />}
      />
    );
  return (
    <section data-testid="por-que-no-sale" aria-labelledby="por-que-titulo" className="grid grid-cols-1 gap-2 py-3">
      <h3 id="por-que-titulo" className="m-0 text-bloque font-bold text-tinta">
        «{texto}» no sale aquí, pero {total === 1 ? 'la tenemos guardada' : `hay ${plural(total, 'guardada')}`}
      </h3>
      {total > items.length && (
        <p className="m-0 text-tabla text-tinta-2">
          Estas son las {items.length} primeras. Afina el texto para ver otras.
        </p>
      )}
      <ul className="list-none m-0 p-0">
        {items.map((x) => (
          <Explicada key={x.id} x={x} onAbrir={onAbrir} onPestana={onPestana} />
        ))}
      </ul>
      <p className="m-0 text-tabla text-tinta-2">
        ¿{total === 1 ? 'No es esta' : 'No es ninguna de estas'}? Entonces no la hemos recibido. {RECUPERAR}
      </p>
      <div>
        <BotonRecuperar />
      </div>
    </section>
  );
}
