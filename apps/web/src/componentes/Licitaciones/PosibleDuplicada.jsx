// El aviso de que la añadida a mano y la que ha traído una fuente pueden ser la misma, en las dos fichas: una persona las une
// o dice que son distintas.
import { useState } from 'react';
import { fechaCorta } from '../../lib/formato';
import { NOMBRE_FUENTE } from '../../lib/fuentesFormato';
import { licitacionesApi } from '../../lib/licitacionesApi';
import { rutaFicha } from '../../lib/rutas';
import Confirmacion from '../comun/Confirmacion';
import { Aviso, Boton } from '../ui';

const deDonde = (fuente) =>
  fuente === 'manual' ? 'la añadió una persona' : `ha llegado por ${NOMBRE_FUENTE[fuente] ?? 'una fuente oficial'}`;

function Posible({ id, otra, onCambio }) {
  const [pregunta, setPregunta] = useState(false);
  const [ocupado, setOcupado] = useState(null);
  const [error, setError] = useState(null);
  const hacer = async (que, accion) => {
    setOcupado(que);
    setError(null);
    try {
      await accion();
    } catch (e) {
      setError(e.message);
    } finally {
      setOcupado(null);
    }
  };
  const unir = () => {
    setPregunta(false);
    hacer('unir', async () => {
      const { id: queda } = await licitacionesApi.unir(id, otra.id);
      // Puede quedar cualquiera de las dos: se abre la que sigue, y si es esta, se vuelve a leer.
      if (queda === id) onCambio();
      else window.location.hash = rutaFicha(queda);
    });
  };
  const distinta = () =>
    hacer('distinta', async () => {
      await licitacionesApi.marcarDistinta(id, otra.id);
      onCambio();
    });
  const cierre = otra.fecha_limite && `cierre ${fechaCorta(otra.fecha_limite)}`;
  return (
    <li className="grid gap-1.5">
      <span>
        <a href={rutaFicha(otra.id)} className="text-tinta font-medium">
          {otra.titulo}
        </a>
        <span className="block text-leyenda text-tinta-2">
          {[otra.organo, otra.expediente, cierre, deDonde(otra.fuente)].filter(Boolean).join(' · ')}
        </span>
      </span>
      {pregunta ? (
        <Confirmacion
          pregunta="¿Unir las dos en una?"
          detalle="Quedan los datos oficiales y el trabajo hecho en una de ellas: decisiones, pliegos y oferta. Una vez unidas, no se puede deshacer."
          textoSi="Unirlas"
          onSi={unir}
          onNo={() => setPregunta(false)}
        />
      ) : (
        <span className="flex flex-wrap gap-2">
          <Boton tamano="pequeno" escribe cargando={ocupado === 'unir'} onClick={() => setPregunta(true)}>
            Es la misma: unirlas
          </Boton>
          <Boton tamano="pequeno" escribe cargando={ocupado === 'distinta'} onClick={distinta}>
            Son distintas
          </Boton>
        </span>
      )}
      {error && <Aviso tono="error">{error}</Aviso>}
    </li>
  );
}

/** onCambio: vuelve a leer la ficha. */
export default function PosibleDuplicada({ f, onCambio }) {
  const otras = f.posibles_duplicadas ?? [];
  if (!otras.length) return null;
  return (
    <Aviso
      tono="aviso"
      testid="posible-duplicada"
      titulo="Puede ser la misma que otra que ya está guardada: el expediente coincide y el órgano se parece."
    >
      <ul className="m-0 mt-1.5 p-0 list-none grid gap-3">
        {otras.map((otra) => (
          <Posible key={`${f.id}-${otra.id}`} id={f.id} otra={otra} onCambio={onCambio} />
        ))}
      </ul>
    </Aviso>
  );
}
