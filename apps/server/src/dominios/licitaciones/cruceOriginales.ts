// Qué aporta leer directamente la plataforma de una comunidad frente a esperar la copia de la PLACSP (Ajustes › Fuentes y
// filtros).
import type { ModoFuente } from '../../nucleo/config.js';
import { horaLocalEspana } from '../../nucleo/fechas.js';
import type { FuenteOriginal } from './fuentes.js';
import type { Db } from './store.js';

// Se calcula al pedirlo, por la clave de cada licitación, así que vale igual cuando la fuente solo se compara.
type Vista = {
  id: string;
  titulo: string;
  organo: string;
  url: string | null;
  estado: string;
  fecha_limite: string | null;
  /** Cuándo se vio por primera vez en su plataforma. */
  primera_en: string;
  /** Cuándo la entregó la PLACSP, si ya lo ha hecho. */
  placsp_en: string | null;
};
export type CruceOriginal = {
  /** Desde cuándo se cuenta lo visto por primera vez. */
  desde: string;
  licitaciones: number;
  en_placsp: number;
  /** Aún no están en la PLACSP, pero se han visto hace menos de lo que ella tarda en agregarlas. */
  recientes: number;
  solo_aqui: number;
  /** Las que llegaron antes por aquí y cuántas horas antes, en la mediana. */
  adelanto: { licitaciones: number; horas: number } | null;
  /** De las que no están en la PLACSP, las que siguen admitiendo ofertas. */
  en_plazo: { total: number; items: Pick<Vista, 'id' | 'titulo' | 'organo' | 'url' | 'fecha_limite'>[] };
};

const HORA_MS = 60 * 60_000;
const DIAS = 30;
// Las agrega una vez al día: dos días es una entrega perdida, no una espera.
const HORAS_DE_ESPERA = 48;
const MAX_ITEMS = 100;

const DE_PLACSP = "('perfiles', 'agregadas')";
// La fila solo guarda la primera vez que la trajo alguien; si no fue la PLACSP, lo dice su copia por fuente.
const PLACSP_EN = `COALESCE((SELECT MIN(x.primera_en) FROM licitacion_fuentes x WHERE x.licitacion_id = l.id
  AND x.fuente IN ${DE_PLACSP}), CASE WHEN l.fuente IN ${DE_PLACSP} THEN l.vista_en END)`;
const COMPARADAS = `SELECT c.id, c.titulo, c.organo, c.url, c.estado, c.fecha_limite, c.primera_en,
  (SELECT MIN(${PLACSP_EN}) FROM licitacion_claves k JOIN licitaciones l ON l.id = k.licitacion_id
    WHERE k.clave = c.clave) AS placsp_en
  FROM fuentes_comparadas c WHERE c.fuente = ? AND c.primera_en >= ?`;
const GUARDADAS = `SELECT l.id, l.titulo, l.organo_nombre AS organo, l.url, l.estado, l.fecha_limite,
  MIN(o.primera_en) AS primera_en, ${PLACSP_EN} AS placsp_en
  FROM licitacion_fuentes o JOIN licitaciones l ON l.id = o.licitacion_id
  WHERE o.fuente = ? AND o.primera_en >= ? GROUP BY l.id`;

function adelanto(vistas: Vista[]): CruceOriginal['adelanto'] {
  const horas = vistas
    .map((v) => (Date.parse(v.placsp_en ?? '') - Date.parse(v.primera_en)) / HORA_MS)
    .filter((h) => h > 0)
    .sort((a, b) => a - b);
  const mediana = horas[Math.floor(horas.length / 2)];
  return mediana === undefined ? null : { licitaciones: horas.length, horas: Math.round(mediana) };
}

export function cruceOriginal(db: Db, fuente: FuenteOriginal, modo: ModoFuente, ahora = Date.now()): CruceOriginal {
  const desde = new Date(ahora - DIAS * 24 * HORA_MS).toISOString();
  const vistas = db.prepare(modo === 'comparar' ? COMPARADAS : GUARDADAS).all(fuente, desde) as Vista[];
  const fuera = vistas.filter((v) => v.placsp_en === null);
  const espera = new Date(ahora - HORAS_DE_ESPERA * HORA_MS).toISOString();
  const recientes = fuera.filter((v) => v.primera_en > espera).length;
  const hoy = horaLocalEspana(ahora);
  const enPlazo = fuera
    .filter((v) => ['PRE', 'PUB'].includes(v.estado) && (v.fecha_limite === null || v.fecha_limite > hoy))
    .sort((a, b) => (a.fecha_limite ?? '9').localeCompare(b.fecha_limite ?? '9'));
  return {
    desde,
    licitaciones: vistas.length,
    en_placsp: vistas.length - fuera.length,
    recientes,
    solo_aqui: fuera.length - recientes,
    adelanto: adelanto(vistas),
    en_plazo: {
      total: enPlazo.length,
      items: enPlazo
        .slice(0, MAX_ITEMS)
        .map(({ id, titulo, organo, url, fecha_limite }) => ({ id, titulo, organo, url, fecha_limite })),
    },
  };
}
