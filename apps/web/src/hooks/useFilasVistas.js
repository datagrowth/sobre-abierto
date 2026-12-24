// Una lista del servidor que se enseña de 50 en 50 con «Ver más» (Oportunidades y Desiertas).
import { useCallback, useEffect, useRef, useState } from 'react';
import { conFilasVistas } from '../lib/oportunidadesFormato';
import usePeticionVigente from './usePeticionVigente';

/**
 * Las páginas vistas se recargan juntas (un evento o una acción de una fila no devuelven a las 50 primeras) y en una sola
 * petición, porque el servidor calcula la lista entera en cada una; otra consulta (un filtro, la búsqueda, el orden) vuelve a
 * la primera. `cargar` y `verMas` van siempre con la consulta y las páginas vigentes, aunque quien los llame sea un cierre de
 * un render anterior (el POST o el PATCH de una fila tarda), y una petición de una consulta que ya no es la vigente no quita
 * el turno a la buena. Un fallo conserva las filas de esa consulta (`carga.fallo`).
 *
 * leer(consulta): la petición, siempre la misma función. activa: false mientras no se sepa qué pedir. `alDia`: false si lo
 * cargado es todavía de la consulta anterior.
 */
export default function useFilasVistas(leer, consulta, version, activa = true) {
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
      return leer(conFilasVistas(consulta, n)).then(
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
    [leer, consulta, nuevaPeticion],
  );
  useEffect(() => {
    if (!activa) return;
    // Con otra consulta empieza de la primera página.
    const otra = actual.current?.consulta !== consulta;
    actual.current = { consulta, pedir };
    pedir(otra ? 1 : quiero.current);
  }, [pedir, consulta, version, activa]);
  const cargar = useCallback(() => actual.current?.pedir(quiero.current), []);
  const verMas = useCallback(() => actual.current?.pedir(quiero.current + 1), []);
  return { carga, alDia: carga.consulta === consulta, cargar, verMas };
}
