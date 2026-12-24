// Una búsqueda de Oportunidades sin resultados: dónde está lo que se buscaba, qué filtro lo dejó fuera o si nunca llegó.
import type * as indice from '../../biblioteca/motor/documentos/almacen.js';
import { horaLocalEspana } from '../../nucleo/fechas.js';
import { buscar, Busqueda, consultaFts, type ResultadoBusqueda } from './buscador.js';
import { desiertasQuePasan } from './desiertas/lista.js';
import { abiertaOSinPlazo, leerFiltros, motivosFuera } from './prefiltro.js';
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
  // presentadas: ganada o perdida; el tablero del Pipeline solo guarda un año de lo resuelto.
  lugar: 'pestana' | 'oculta' | 'pipeline' | 'presentadas' | 'fuera';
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
  const elegidas = lasPrimeras(db, items, enDesiertas, horaLocalEspana(ahoraMs));
  const ocultas = motivosOcultas(
    db,
    f,
    elegidas.filter((x) => x.estado !== null).map((x) => x.id),
    ahoraMs,
  );
  const deAjustes = leerFiltros(db);
  const fila = db.prepare('SELECT * FROM licitaciones WHERE id = ?');
  const dondeEsta = (id: string, estado: string | null): Donde => {
    const enPestana = ocultas.get(id);
    if (estado === 'ganada' || estado === 'perdida') return { lugar: 'presentadas', pestana: null, motivos: [] };
    if (estado !== null && !enPestana) return { lugar: 'pipeline', pestana: null, motivos: [] };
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
      ...dondeEsta(id, estado),
    })),
  };
}

const EN_CURSO = new Set(['en_preparacion', 'presentada']);

// Por delante lo que aún se puede mover: sigue abierta, está en Desiertas o es una oferta en curso. Dentro de cada grupo,
// lo más parecido a lo escrito.
function lasPrimeras(db: Db, items: ResultadoBusqueda['items'], enDesiertas: Set<string>, ahora: string) {
  const leer = db.prepare('SELECT estado, fecha_limite, borrada_en FROM licitaciones WHERE id = ?');
  const seMueve = (x: (typeof items)[number]): boolean =>
    EN_CURSO.has(x.estado ?? '') ||
    enDesiertas.has(x.id) ||
    abiertaOSinPlazo(leer.get(x.id) as Pick<FilaLicitacion, 'estado' | 'fecha_limite' | 'borrada_en'>, ahora);
  const primero: typeof items = [];
  const despues: typeof items = [];
  for (const x of items) {
    (seMueve(x) ? primero : despues).push(x);
    if (primero.length === MAX_EXPLICADAS) break;
  }
  return [...primero, ...despues].slice(0, MAX_EXPLICADAS);
}
