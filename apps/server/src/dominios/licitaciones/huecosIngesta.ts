// Huecos de la PLACSP que la ingesta no registró: días con muchas menos licitaciones de lo normal, y relectura de cada mes cerrado.
import { festivosEntre, sumarDias } from '../../nucleo/festivos.js';
import { horaLocalEspana } from '../../nucleo/fechas.js';
import { ok, type Result } from '../../nucleo/result.js';
import type { FuenteId } from './placsp/fuentes.js';
import { pedirRecuperacion, SIN_MAS_INTENTOS } from './recuperacionIntervalos.js';
import { syncEstado, type Db } from './store.js';

// Contar por días caza el hueco grande; el parcial, unas horas sin leer, no se nota en la cuenta y lo cubre la relectura.
// Nada de esto acredita cobertura completa: solo dice que se ha vuelto a mirar el archivo oficial.
const DIAS_VIGILADOS = 90;
/** Lo que se espera a un día o a un mes antes de mirarlo: las plataformas agregadas y los ZIP van por detrás. */
const DIAS_DE_MARGEN = 3;
/** Por debajo de esta parte de la mediana de ese día de la semana, el día es sospechoso. */
const FRACCION_SOSPECHOSA = 0.25;
/** Lo que se espera para volver a leer el mes en curso si le siguen faltando días: su ZIP pesa cientos de MB. */
const DIAS_ENTRE_LECTURAS = 7;

type DiaSospechoso = { dia: string; entradas: number; habitual: number };
export type HuecosFuente = {
  fuente: FuenteId;
  desde: string;
  hasta: string;
  revisada_en: string;
  dias: DiaSospechoso[];
};
type Mes = { mes: string; desde: string; hasta: string };

const diaSemana = (dia: string) => new Date(`${dia}T00:00:00Z`).getUTCDay();

function mediana(valores: number[]): number {
  const v = [...valores].sort((a, b) => a - b);
  const medio = Math.floor(v.length / 2);
  return v.length % 2 ? v[medio]! : (v[medio - 1]! + v[medio]!) / 2;
}

function mesDe(dia: string): Mes {
  const [anio, mes] = dia.split('-').map(Number) as [number, number];
  const hasta = new Date(Date.UTC(anio, mes, 0)).toISOString().slice(0, 10);
  return { mes: dia.slice(0, 7), desde: `${dia.slice(0, 7)}-01`, hasta };
}

const cerrado = (m: Mes, hoy: string) => hoy >= sumarDias(m.hasta, DIAS_DE_MARGEN);

function mesesEntre(desde: string, hasta: string): Mes[] {
  const meses: Mes[] = [];
  for (let m = mesDe(desde); m.desde <= hasta; m = mesDe(sumarDias(m.hasta, 1))) meses.push(m);
  return meses;
}

/** Licitaciones por día de publicación que trajo la fuente, aunque antes las hubiera traído otra plataforma. */
function entradasPorDia(db: Db, fuente: FuenteId, desde: string, hasta: string): Map<string, number> {
  const filas = db
    .prepare(
      `SELECT substr(l.publicada_en, 1, 10) AS dia, COUNT(*) AS n FROM licitaciones l
      WHERE l.publicada_en >= ? AND l.publicada_en < ? AND (l.fuente = ? OR (l.fuente NOT IN ('perfiles', 'agregadas')
        AND EXISTS (SELECT 1 FROM licitacion_fuentes x WHERE x.licitacion_id = l.id AND x.fuente = ?)))
      GROUP BY dia`,
    )
    .all(desde, sumarDias(hasta, 1), fuente, fuente) as { dia: string; n: number }[];
  return new Map(filas.map((f) => [f.dia, f.n]));
}

function diasSospechosos(db: Db, fuente: FuenteId, desde: string, hasta: string): DiaSospechoso[] {
  const festivos = new Set(festivosEntre(desde, hasta, null).map((f) => f.fecha));
  const entradas = entradasPorDia(db, fuente, desde, hasta);
  const laborables: { dia: string; entradas: number }[] = [];
  for (let dia = desde; dia <= hasta; dia = sumarDias(dia, 1))
    if (![0, 6].includes(diaSemana(dia)) && !festivos.has(dia))
      laborables.push({ dia, entradas: entradas.get(dia) ?? 0 });
  const habituales = new Map(
    [1, 2, 3, 4, 5].map((s) => [s, laborables.filter((l) => diaSemana(l.dia) === s).map((l) => l.entradas)]),
  );
  return laborables.flatMap((l) => {
    const habitual = mediana(habituales.get(diaSemana(l.dia))!);
    return l.entradas === 0 || l.entradas < habitual * FRACCION_SOSPECHOSA ? [{ ...l, habitual }] : [];
  });
}

const SQL_PIEZAS = `SELECT 1 FROM recuperacion_piezas p JOIN recuperacion_intervalos i ON i.id = p.intervalo
  WHERE i.fuente = @fuente AND p.desde <= @desde AND p.hasta >= @hasta`;

const pedido = (db: Db, fuente: FuenteId, m: Mes) =>
  !!db.prepare(`${SQL_PIEZAS} LIMIT 1`).get({ fuente, desde: m.desde, hasta: m.hasta });

/** El archivo del mes entero ya se ha leído después de cerrar: lo que siga vacío es que no se publicó. */
const releido = (db: Db, fuente: FuenteId, m: Mes) =>
  !!db.prepare(`${SQL_PIEZAS} AND p.estado = 'parcial' LIMIT 1`).get({ fuente, desde: m.desde, hasta: m.hasta });

/** El mes en curso ya tiene una lectura en cola, o una de hace menos de una semana. */
const enEspera = (db: Db, fuente: FuenteId, m: Mes, ahora: Date) =>
  !!db
    .prepare(
      `SELECT 1 FROM recuperacion_piezas p JOIN recuperacion_intervalos i ON i.id = p.intervalo
      WHERE i.fuente = ? AND i.motivo = 'hueco' AND p.desde = ?
        AND ((p.estado <> 'parcial' AND p.proximo_intento < ?) OR p.actualizado_en > ?) LIMIT 1`,
    )
    .get(
      ...[fuente, m.desde, SIN_MAS_INTENTOS],
      new Date(ahora.getTime() - DIAS_ENTRE_LECTURAS * 86_400_000).toISOString(),
    );

/** Un día que ya cubre lo que pidió una persona o un bloqueo, que se relee solo hasta que cierra el mes. */
const cubierto = (db: Db, fuente: FuenteId, dia: string) =>
  !!db.prepare(`${SQL_PIEZAS} AND i.motivo <> 'hueco' LIMIT 1`).get({ fuente, desde: dia, hasta: dia });

type Pedido = { fuente: FuenteId; desde: string; hasta: string; motivo: 'hueco' | 'relectura' };

/** Lo que hay que pedir para una fuente: un tramo por mes con días sospechosos y los demás meses cerrados, una vez. */
function pedidosDe(db: Db, fuente: FuenteId, dias: DiaSospechoso[], ahora: Date): Pedido[] {
  const hoy = horaLocalEspana(ahora.getTime()).slice(0, 10);
  const pedidos: Pedido[] = [];
  for (const m of mesesEntre(sumarDias(hoy, -DIAS_VIGILADOS), hoy)) {
    const delMes = dias.filter((d) => d.dia >= m.desde && d.dia <= m.hasta);
    if (cerrado(m, hoy)) {
      const motivo = delMes.length ? 'hueco' : 'relectura';
      if (!pedido(db, fuente, m)) pedidos.push({ fuente, desde: m.desde, hasta: m.hasta, motivo });
      // Entre el fin del mes y su cierre no se pide nada: en unos días se lee entero.
    } else if (hoy <= m.hasta && !enEspera(db, fuente, m, ahora) && delMes.some((d) => !cubierto(db, fuente, d.dia)))
      pedidos.push({ fuente, desde: m.desde, hasta: sumarDias(hoy, -1), motivo: 'hueco' });
  }
  return pedidos;
}

/**
 * Mira los últimos 90 días de cada fuente, guarda los sospechosos y pide lo que falte por recuperar. Se puede llamar las
 * veces que haga falta: un mes cerrado no se pide dos veces, ni el mes en curso más de una vez por semana. No mira más allá de la marca confirmada del feed, que ya tiene su
 * aviso, ni una fuente que no haya terminado su primera carga.
 */
export function revisarHuecos(db: Db, fuentes: readonly FuenteId[], ahora = new Date()): Result<{ pedidos: number }> {
  const hoy = horaLocalEspana(ahora.getTime()).slice(0, 10);
  const desde = sumarDias(hoy, -DIAS_VIGILADOS);
  const guardar =
    db.prepare(`INSERT INTO huecos_ingesta (fuente, desde, hasta, revisada_en, dias) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (fuente) DO UPDATE SET desde = excluded.desde, hasta = excluded.hasta, revisada_en = excluded.revisada_en,
      dias = excluded.dias`);
  const pendientes: Pedido[] = [];
  for (const fuente of fuentes) {
    const marca = syncEstado(db, fuente).hasta;
    if (!marca) continue;
    const confirmado = sumarDias(new Date(marca).toISOString(), -1);
    const hasta = [sumarDias(hoy, -DIAS_DE_MARGEN), confirmado].sort()[0]!;
    const dias =
      hasta < desde ? [] : diasSospechosos(db, fuente, desde, hasta).filter((d) => !releido(db, fuente, mesDe(d.dia)));
    guardar.run(fuente, desde, hasta, ahora.toISOString(), JSON.stringify(dias));
    pendientes.push(...pedidosDe(db, fuente, dias, ahora));
  }
  // Los huecos, delante: si la cola se llena, lo que espera a otro día son las relecturas.
  pendientes.sort((a, b) => a.motivo.localeCompare(b.motivo));
  let pedidos = 0;
  for (const p of pendientes) {
    const r = pedirRecuperacion(db, { ...p, repetir: false }, ahora);
    if (r.error) return r;
    pedidos += r.data.pedidos;
  }
  return ok({ pedidos });
}

/** Lo último que se vio en cada fuente. Vacío hasta la primera revisión. */
export function huecosIngesta(db: Db): HuecosFuente[] {
  const filas = db.prepare('SELECT * FROM huecos_ingesta ORDER BY fuente DESC').all() as (Omit<HuecosFuente, 'dias'> & {
    dias: string;
  })[];
  return filas.map((f) => ({ ...f, dias: JSON.parse(f.dias) as DiaSospechoso[] }));
}
