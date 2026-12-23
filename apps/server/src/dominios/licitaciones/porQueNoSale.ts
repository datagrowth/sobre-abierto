// Una búsqueda de Oportunidades sin resultados: dónde está lo que se buscaba, qué filtro lo dejó fuera o si nunca llegó.
import type * as indice from '../../biblioteca/motor/documentos/almacen.js';
import { horaLocalEspana } from '../../nucleo/fechas.js';
import { buscar, Busqueda, consultaFts, type ResultadoBusqueda } from './buscador.js';
import { desiertasQuePasan } from './desiertas/lista.js';
import { leerFiltros, motivosFuera } from './prefiltro.js';
import {
  filtrosDe,
  FiltroRevision,
  motivosOcultas,
  type FiltroRevisionData,
  type MotivoOculta,
  type PestanaRevision,
} from './revision.js';
import type { Db, FilaLicitacion } from './store.js';

/** La misma consulta que la lista, con algo que buscar. */
export const ConsultaPorQueNoSale = FiltroRevision.refine((f) => (f.texto?.length ?? 0) >= 2 && consultaFts(f.texto!), {
  message: 'Escribe al menos dos letras.',
  path: ['texto'],
});

const MAX_EXPLICADAS = 5;
// Las que se miran para elegir cuáles explicar: las más parecidas a lo escrito.
const MAX_ENCONTRADAS = 5000;

type Donde = {
  // pestana: sale ahí con los filtros de ahora. oculta: es de esa pestaña, pero la esconde la pantalla. fuera: está
  // guardada y no entró en Oportunidades; sin motivos, cumple los filtros de Ajustes y entra en la próxima vuelta.
  lugar: 'pestana' | 'oculta' | 'pipeline' | 'fuera';
  pestana: PestanaRevision | 'desiertas' | null;
  motivos: MotivoOculta[];
};
type Explicada = { id: string; titulo: string; organo: string; expediente: string } & Donde;

/**
 * Lo guardado que casa con el texto, primero lo que aún se puede mover, y por qué no sale en la pestaña pedida. Los
 * filtros de la pantalla explican lo que ya es una oportunidad; los de Ajustes, lo que no llegó a serlo.
 */
export function porQueNoSale(
  db: Db,
  f: FiltroRevisionData,
  idx: indice.BaseDatos | null,
  ahoraMs = Date.now(),
): { total: number; items: Explicada[] } {
  const b = Busqueda.parse({ q: f.texto, ambito: 'todas' });
  const { total, items } = buscar(
    db,
    { ...b, pliegos: f.pliegos, retiradas: true, limite: MAX_ENCONTRADAS },
    idx,
    ahoraMs,
  );
  if (!total) return { total, items: [] };
  const enDesiertas = new Set(
    desiertasQuePasan(db, { ...filtrosDe(f), nuts_prefijos: f.comunidad ?? [] }, { ahoraMs, texto: f.texto }).map(
      (d) => d.licitacion_id,
    ),
  );
  const elegidas = lasPrimeras(items, enDesiertas, horaLocalEspana(ahoraMs));
  const ocultas = motivosOcultas(
    db,
    f,
    elegidas.filter((x) => x.estado !== null).map((x) => x.id),
    ahoraMs,
  );
  const deAjustes = leerFiltros(db);
  const fila = db.prepare('SELECT * FROM licitaciones WHERE id = ?');
  const dondeEsta = (id: string, esOportunidad: boolean): Donde => {
    const enPestana = ocultas.get(id);
    if (esOportunidad && !enPestana) return { lugar: 'pipeline', pestana: null, motivos: [] };
    if (enPestana && !enPestana.motivos.length) return { lugar: 'pestana', ...enPestana };
    if (enDesiertas.has(id)) return { lugar: 'pestana', pestana: 'desiertas', motivos: [] };
    if (enPestana) return { lugar: 'oculta', ...enPestana };
    return {
      lugar: 'fuera',
      pestana: null,
      motivos: motivosFuera(deAjustes, fila.get(id) as FilaLicitacion, ahoraMs),
    };
  };
  return {
    total,
    items: elegidas.map(({ id, titulo, organo, expediente, estado }) => ({
      ...{ id, titulo, organo, expediente },
      ...dondeEsta(id, estado !== null),
    })),
  };
}

// Por delante lo que ya es una oportunidad; luego lo que aún está en plazo o en Desiertas, y al final lo cerrado. Dentro
// de cada grupo, lo más parecido a lo escrito.
function lasPrimeras(items: ResultadoBusqueda['items'], enDesiertas: Set<string>, ahora: string) {
  const grupo = (x: (typeof items)[number]): number => {
    if (x.estado !== null) return 0;
    return enDesiertas.has(x.id) || !x.fecha_limite || x.fecha_limite > ahora ? 1 : 2;
  };
  return items
    .map((x) => ({ x, grupo: grupo(x) }))
    .sort((a, b) => a.grupo - b.grupo)
    .slice(0, MAX_EXPLICADAS)
    .map(({ x }) => x);
}
