// «Avisarme si vuelve a salir»: seguir una desierta y recibir en Oportunidades lo parecido que publique su órgano.
import { emitir } from '../../../nucleo/eventos.js';
import { horaLocalEspana } from '../../../nucleo/fechas.js';
import { logger } from '../../../nucleo/log.js';
import { errorMessage, fail, ok, type Result } from '../../../nucleo/result.js';
import {
  buscarEdiciones,
  candidatasDelOrgano,
  type CacheOrganos,
  type Candidata,
  type Objeto,
} from '../antecedentes/ediciones.js';
import { lugaresDe } from '../antecedentes/lugares.js';
import { claveOrgano, sqlOrgano, type ClaveOrgano, type FilaOrgano } from '../antecedentes/organo.js';
import { palabrasObjeto, pesosDe } from '../antecedentes/texto.js';
import { anotarDescarte, QUIEN_AUTOMATICO } from '../gonogo.js';
import type { RenovacionData } from '../indices/renovaciones.js';
import { lotesDeDatos } from '../lotes.js';
import { abiertaOSinPlazo } from '../prefiltro.js';
import { obtenerLicitacion, type Db, type FilaLicitacion } from '../store.js';
import { fechaDesierta } from './lista.js';

// Una persona sigue una desierta (licitación y lote). Mientras esté en la lista de desiertas, cada hora se busca lo que
// su órgano ha abierto después con un objeto parecido, con la regla de los antecedentes, y entra en Por revisar marcado
// con `desierta_de`. Como lo parecido puede no ser lo mismo, se sigue buscando aunque ya haya salido algo.
const log = logger('licitaciones');

const HORA_MS = 3_600_000;
// SQLite es síncrono y leer un órgano de 20.000 licitaciones cuesta cientos de milisegundos: pasado este tiempo no se
// empieza otra búsqueda, y las que faltan quedan para la vuelta siguiente (un minuto).
const TOPE_VUELTA_MS = 300;
const MAX_HALLADAS = 5;
const MOTIVO_DESIERTA = 'quedó desierta antes';
const MOTIVO_RECUPERADA = 'Se parece a un contrato que quedó desierto y que seguías.';

/** Sigue una desierta de los últimos 12 meses: hace falta saber quién es el órgano para reconocer lo que publique. */
export function seguirDesierta(
  db: Db,
  d: RenovacionData,
  usuarioId: number | null,
  ahoraMs = Date.now(),
): Result<{ seguida: boolean }> {
  const fecha = fechaDesierta(db, d, ahoraMs);
  if (fecha === null)
    return fail('not_found', 'Esa licitación y ese lote no están entre lo que quedó desierto en los últimos 12 meses.');
  const organo = db
    .prepare('SELECT organo_nif, organo_dir3, organo_norm FROM licitaciones WHERE id = ?')
    .get(d.licitacion_id) as FilaOrgano;
  if (!claveOrgano(organo))
    return fail(
      'invalid_input',
      'La PLACSP no identifica al órgano de esta licitación: no se puede reconocer si vuelve a salir.',
    );
  db.prepare(
    `INSERT INTO desiertas_seguidas (licitacion_id, lote, desierta_en, usuario_id, creada_en)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT(licitacion_id, lote) DO NOTHING`,
  ).run(d.licitacion_id, d.lote, fecha, usuarioId, new Date(ahoraMs).toISOString());
  return ok({ seguida: true });
}

export function dejarDeSeguirDesierta(db: Db, d: RenovacionData): Result<{ seguida: boolean }> {
  const borradas = db
    .prepare('DELETE FROM desiertas_seguidas WHERE licitacion_id = ? AND lote = ?')
    .run(d.licitacion_id, d.lote).changes;
  return borradas ? ok({ seguida: false }) : fail('not_found', 'Esa licitación desierta no se estaba siguiendo.');
}

type Seguida = {
  licitacion_id: string;
  lote: string;
  desierta_en: string;
  buscada_en: string | null;
  encontrada_id: string | null;
};

// Desde cuándo tiene que haberla visto la plataforma por primera vez, o null si da igual. La primera búsqueda de cada
// día mira todo lo abierto: algo ya conocido puede empezar a parecerse después (un anuncio previo que se publica, otro
// título, una retirada que vuelve). Las demás del día, solo lo visto desde la anterior, con una hora de margen: lo que
// la ingesta estaba guardando entonces.
function vistaDesde(s: Seguida, ahora: string): string | null {
  if (s.buscada_en === null || s.buscada_en.slice(0, 10) !== ahora.slice(0, 10)) return null;
  return new Date(Date.parse(s.buscada_en) - HORA_MS).toISOString();
}

// Lo que el órgano tiene abierto y en plazo, publicado desde que quedó desierta. El estado va también en la consulta
// para no leer lo cerrado: lo que sigue a `datos` en la fila cuesta.
function abiertasDelOrgano(db: Db, s: Seguida, clave: ClaveOrgano, ahoraMs: number): Set<string> {
  const organo = sqlOrgano(clave, 'l');
  const desde = vistaDesde(s, new Date(ahoraMs).toISOString());
  const filas = db
    .prepare(
      `SELECT l.id, l.estado, l.fecha_limite, l.borrada_en FROM licitaciones l
    WHERE ${organo.sql} AND l.actualizada_en >= ? AND l.id <> ? AND l.estado IN ('PRE', 'PUB')
      AND COALESCE(l.publicada_en, l.actualizada_en) >= ? ${desde === null ? '' : 'AND l.vista_en >= ?'}`,
    )
    .all(...organo.args, s.desierta_en, s.licitacion_id, s.desierta_en, ...(desde === null ? [] : [desde])) as Pick<
    FilaLicitacion,
    'id' | 'estado' | 'fecha_limite' | 'borrada_en'
  >[];
  const hoy = horaLocalEspana(ahoraMs);
  return new Set(filas.filter((f) => abiertaOSinPlazo(f, hoy)).map((f) => f.id));
}

// Con qué se compara: el título y, si la desierta es un lote, también su nombre; con el importe y los CPV del lote.
function objetosDe(fila: FilaLicitacion, idLote: string): { contrato: Objeto; lote: Objeto | null } {
  const lotes = lotesDeDatos(fila.datos);
  const lote = lotes.find((l) => l.id === idLote);
  const total = fila.presupuesto_sin_iva ?? fila.valor_estimado;
  const contrato: Objeto = {
    palabras: palabrasObjeto(fila.titulo),
    cpvs: lote?.cpvs.length ? lote.cpvs : fila.cpvs.split(',').filter(Boolean),
    importe: idLote === '' || !lotes.length ? total : (lote?.presupuesto_sin_iva ?? null),
    lugares: lugaresDe(fila.titulo),
  };
  if (!lote) return { contrato, lote: null };
  const propios = lugaresDe(lote.nombre ?? '');
  return {
    contrato,
    lote: {
      ...contrato,
      palabras: palabrasObjeto(lote.nombre ?? ''),
      lugares: propios.size ? propios : contrato.lugares,
    },
  };
}

type Busqueda = { halladas: Candidata[]; encontrada: string | null };

// La encontrada antes, si sigue abierta y en plazo: una cerrada, vencida o retirada no le quita el sitio a otra.
function encontradaAbierta(db: Db, s: Seguida, delOrgano: Candidata[], ahoraMs: number): Candidata | undefined {
  const fila = db
    .prepare('SELECT estado, fecha_limite, borrada_en FROM licitaciones WHERE id = ?')
    .get(s.encontrada_id) as Pick<FilaLicitacion, 'estado' | 'fecha_limite' | 'borrada_en'> | undefined;
  return fila && abiertaOSinPlazo(fila, horaLocalEspana(ahoraMs))
    ? delOrgano.find((c) => c.id === s.encontrada_id)
    : undefined;
}

// Leer el órgano entero es lo caro: solo se hace si tiene algo abierto que mirar.
function buscar(db: Db, s: Seguida, cache: CacheOrganos, ahoraMs: number): Busqueda {
  const nada: Busqueda = { halladas: [], encontrada: s.encontrada_id };
  // La misma regla que la lista: otra versión pudo adjudicarla, o ya pasaron los 12 meses. Se conserva por si vuelve.
  if (fechaDesierta(db, s, ahoraMs) === null) return nada;
  const fila = obtenerLicitacion(db, s.licitacion_id);
  const clave = fila && claveOrgano(fila);
  if (!fila || !clave) return nada;
  const abiertas = abiertasDelOrgano(db, s, clave, ahoraMs);
  if (!abiertas.size) return nada;
  const delOrgano = candidatasDelOrgano(db, clave, cache);
  const objeto = objetosDe(fila, s.lote);
  const pesos = pesosDe([
    ...delOrgano.map((c) => c.palabras),
    objeto.contrato.palabras,
    ...(objeto.lote ? [objeto.lote.palabras] : []),
  ]);
  const candidatas = delOrgano.filter((c) => abiertas.has(c.id));
  // Un nombre de una palabra («Lote 1», «Madrid») no basta para buscar por él.
  const objetos = objeto.lote && objeto.lote.palabras.size >= 2 ? [objeto.contrato, objeto.lote] : [objeto.contrato];
  const halladas = new Map(
    objetos.flatMap((o) => buscarEdiciones(candidatas, o, pesos, MAX_HALLADAS)).map((c) => [c.id, c]),
  );
  // La más reciente, contando la que ya estaba: en esta búsqueda puede salir solo una anterior a ella.
  const reciente = [...halladas.values()].reduce<Candidata | undefined>(
    (m, c) => (m && m.fecha >= c.fecha ? m : c),
    encontradaAbierta(db, s, delOrgano, ahoraMs),
  );
  return { halladas: [...halladas.values()], encontrada: reciente?.id ?? s.encontrada_id };
}

// Devuelve si la ha marcado (false: ya lo estaba). Lo que decidió una persona solo gana la marca. Una ya marcada y
// descartada sola la descartó una versión que no conoce la marca (se volvió a ella y se actualizó otra vez): vuelve a
// Por revisar, sin contarla como nueva.
function marcar(db: Db, s: Seguida, id: string, ahora: string): boolean {
  const op = db
    .prepare('SELECT estado, cambiada_a_mano, desierta_de FROM oportunidades WHERE licitacion_id = ?')
    .get(id) as { estado: string; cambiada_a_mano: number; desierta_de: string | null } | undefined;
  const yaMarcada = op !== undefined && op.desierta_de !== null;
  const descartadaSola = op?.estado === 'descartada' && op.cambiada_a_mano === 0;
  if (yaMarcada && !descartadaSola) return false;
  if (!op)
    db.prepare(
      `INSERT INTO oportunidades (licitacion_id, estado, motivo_prefiltro, rescatada, cambiada_a_mano, desierta_de, creada_en, actualizada_en)
      VALUES (?, 'nueva', ?, 1, 0, ?, ?, ?)`,
    ).run(id, MOTIVO_DESIERTA, s.licitacion_id, ahora, ahora);
  else if (op.estado === 'candidata' || descartadaSola)
    db.prepare(
      `UPDATE oportunidades SET estado = 'nueva', desierta_de = COALESCE(desierta_de, ?), motivo_descarte = NULL, descarte_automatico = 0,
        reaparecida_en = ?, actualizada_en = ? WHERE licitacion_id = ?`,
    ).run(s.licitacion_id, ahora, ahora, id);
  else db.prepare('UPDATE oportunidades SET desierta_de = ? WHERE licitacion_id = ?').run(s.licitacion_id, id);
  if (descartadaSola)
    anotarDescarte(db, id, {
      accion: 'recuperada',
      categoria: null,
      motivo: MOTIVO_RECUPERADA,
      automatico: true,
      quien: QUIEN_AUTOMATICO,
      ts: ahora,
    });
  if (yaMarcada) return false;
  emitir(db, {
    tipo: 'licitacion.desierta_reaparece',
    dominio: 'licitaciones',
    recurso: id,
    datos: { de: s.licitacion_id, lote: s.lote },
  });
  return true;
}

// encontrada_en es lo que mira el resumen por correo. Si al cerrarse la última se vuelve a otra que ya se conocía, no
// cambia: si no, el correo la daría otra vez por nueva.
function guardarBusqueda(db: Db, s: Seguida, b: Busqueda, ahora: string): number {
  const marcadas = b.halladas.filter((c) => marcar(db, s, c.id, ahora)).map((c) => c.id);
  db.prepare(
    `UPDATE desiertas_seguidas SET buscada_en = @ahora, encontrada_id = @encontrada,
      encontrada_en = CASE WHEN encontrada_id IS @encontrada OR (encontrada_id IS NOT NULL AND NOT @recien)
        THEN encontrada_en ELSE @ahora END
    WHERE licitacion_id = @id AND lote = @lote`,
  ).run({
    ahora,
    encontrada: b.encontrada,
    recien: Number(b.encontrada !== null && marcadas.includes(b.encontrada)),
    id: s.licitacion_id,
    lote: s.lote,
  });
  return marcadas.length;
}

// Una búsqueda que falla también cuenta como hecha: si no, sería la primera de todas las vueltas y dejaría sin turno a
// las demás. Lo que se pierda lo recoge la primera búsqueda del día siguiente, que mira todo lo abierto.
function apuntarFallida(db: Db, s: Seguida, ahora: string): void {
  try {
    db.prepare('UPDATE desiertas_seguidas SET buscada_en = ? WHERE licitacion_id = ? AND lote = ?').run(
      ahora,
      s.licitacion_id,
      s.lote,
    );
  } catch (err) {
    log.error('desierta sin apuntar', { id: s.licitacion_id, lote: s.lote, error: errorMessage(err) });
  }
}

/**
 * Busca, como mucho una vez por hora, si ha vuelto a salir lo que se sigue; lo que aparece entra en Por revisar.
 * Primero lo que lleva más sin buscarse, hasta TOPE_VUELTA_MS (al menos una). Devuelve cuántas licitaciones ha marcado.
 * `reloj`: milisegundos, para medir ese tope.
 */
export function vueltaDesiertas(db: Db, ahoraMs = Date.now(), reloj: () => number = () => performance.now()): number {
  const ahora = new Date(ahoraMs).toISOString();
  // En SQLite los null van delante: las que no se han buscado nunca.
  const seguidas = db
    .prepare(
      `SELECT licitacion_id, lote, desierta_en, buscada_en, encontrada_id FROM desiertas_seguidas
    WHERE buscada_en IS NULL OR buscada_en < ? ORDER BY buscada_en, creada_en`,
    )
    .all(new Date(ahoraMs - HORA_MS).toISOString()) as Seguida[];
  const cache: CacheOrganos = new Map();
  const inicio = reloj();
  let marcadas = 0;
  for (const [i, s] of seguidas.entries()) {
    if (i > 0 && reloj() - inicio >= TOPE_VUELTA_MS) break;
    try {
      const b = buscar(db, s, cache, ahoraMs);
      // Inmediata: el hilo de la ingesta también escribe, y entre leer la oportunidad y cambiarla no puede tocarla.
      marcadas += db.transaction(() => guardarBusqueda(db, s, b, ahora)).immediate();
    } catch (err) {
      log.error('desierta sin buscar', { id: s.licitacion_id, lote: s.lote, error: errorMessage(err) });
      apuntarFallida(db, s, ahora);
    }
  }
  return marcadas;
}
