// «Avisarme si vuelve a salir»: seguir una desierta y recibir en Oportunidades lo parecido que publique su órgano.
import { emitir } from '../../../nucleo/eventos.js';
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
import { obtenerLicitacion, type Db, type FilaLicitacion } from '../store.js';
import { fechaDesierta, ventana } from './lista.js';

// Una persona sigue una desierta (licitación y lote) durante los 12 meses que está en la lista. Cada hora se busca lo
// que su órgano ha abierto después con un objeto parecido, con la regla de los antecedentes, y entra en Por revisar
// marcado con `desierta_de`. Como lo parecido puede no ser lo mismo, se sigue buscando aunque ya haya salido algo.
const log = logger('licitaciones');

const HORA_MS = 3_600_000;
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

// Lo que el órgano tiene abierto y ha publicado desde que quedó desierta. Tras la primera búsqueda, solo lo que la
// plataforma ha visto desde la anterior, con una hora de margen: lo que la ingesta estaba guardando entonces.
function abiertasDelOrgano(db: Db, s: Seguida, clave: ClaveOrgano): Set<string> {
  const organo = sqlOrgano(clave, 'l');
  const vistas = s.buscada_en === null ? [] : [new Date(Date.parse(s.buscada_en) - HORA_MS).toISOString()];
  const filas = db
    .prepare(
      `SELECT l.id FROM licitaciones l
    WHERE ${organo.sql} AND l.actualizada_en >= ? AND l.id <> ? AND l.estado IN ('PRE', 'PUB')
      AND l.borrada_en IS NULL AND COALESCE(l.publicada_en, l.actualizada_en) >= ?
      ${vistas.length ? 'AND l.vista_en >= ?' : ''}`,
    )
    .all(...organo.args, s.desierta_en, s.licitacion_id, s.desierta_en, ...vistas) as { id: string }[];
  return new Set(filas.map((f) => f.id));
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

// Leer el órgano entero es lo caro: solo se hace si tiene algo abierto que mirar.
function buscar(db: Db, s: Seguida, cache: CacheOrganos): Busqueda {
  const nada: Busqueda = { halladas: [], encontrada: s.encontrada_id };
  const fila = obtenerLicitacion(db, s.licitacion_id);
  const clave = fila && claveOrgano(fila);
  if (!fila || !clave) return nada;
  const abiertas = abiertasDelOrgano(db, s, clave);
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
  const previa = delOrgano.find((c) => c.id === s.encontrada_id);
  const reciente = [...halladas.values()].reduce<Candidata | undefined>(
    (m, c) => (m && m.fecha >= c.fecha ? m : c),
    previa,
  );
  return { halladas: [...halladas.values()], encontrada: reciente?.id ?? s.encontrada_id };
}

// Devuelve si la ha marcado (false: ya lo estaba). Lo que decidió una persona solo gana la marca.
function marcar(db: Db, s: Seguida, id: string, ahora: string): boolean {
  const op = db
    .prepare('SELECT estado, cambiada_a_mano, desierta_de FROM oportunidades WHERE licitacion_id = ?')
    .get(id) as { estado: string; cambiada_a_mano: number; desierta_de: string | null } | undefined;
  if (op && op.desierta_de !== null) return false;
  const descartadaSola = op?.estado === 'descartada' && op.cambiada_a_mano === 0;
  if (!op)
    db.prepare(
      `INSERT INTO oportunidades (licitacion_id, estado, motivo_prefiltro, rescatada, cambiada_a_mano, desierta_de, creada_en, actualizada_en)
      VALUES (?, 'nueva', ?, 1, 0, ?, ?, ?)`,
    ).run(id, MOTIVO_DESIERTA, s.licitacion_id, ahora, ahora);
  else if (op.estado === 'candidata' || descartadaSola)
    db.prepare(
      `UPDATE oportunidades SET estado = 'nueva', desierta_de = ?, motivo_descarte = NULL, descarte_automatico = 0,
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
  emitir(db, {
    tipo: 'licitacion.desierta_reaparece',
    dominio: 'licitaciones',
    recurso: id,
    datos: { de: s.licitacion_id, lote: s.lote },
  });
  return true;
}

function guardarBusqueda(db: Db, s: Seguida, b: Busqueda, ahora: string): number {
  const marcadas = b.halladas.filter((c) => marcar(db, s, c.id, ahora)).length;
  db.prepare(
    `UPDATE desiertas_seguidas SET buscada_en = @ahora, encontrada_id = @encontrada,
      encontrada_en = CASE WHEN encontrada_id IS @encontrada THEN encontrada_en ELSE @ahora END
    WHERE licitacion_id = @id AND lote = @lote`,
  ).run({ ahora, encontrada: b.encontrada, id: s.licitacion_id, lote: s.lote });
  return marcadas;
}

/**
 * Busca, como mucho una vez por hora, si ha vuelto a salir lo que se sigue; lo que aparece entra en Por revisar.
 * Devuelve cuántas licitaciones ha marcado.
 */
export function vueltaDesiertas(db: Db, ahoraMs = Date.now()): number {
  const ahora = new Date(ahoraMs).toISOString();
  const seguidas = db
    .prepare(
      `SELECT licitacion_id, lote, desierta_en, buscada_en, encontrada_id FROM desiertas_seguidas
    WHERE desierta_en >= ? AND (buscada_en IS NULL OR buscada_en < ?)`,
    )
    .all(ventana(ahoraMs).minimo, new Date(ahoraMs - HORA_MS).toISOString()) as Seguida[];
  const cache: CacheOrganos = new Map();
  let marcadas = 0;
  for (const s of seguidas) {
    // Una que falla se vuelve a buscar en la siguiente vuelta y no para a las demás.
    try {
      const b = buscar(db, s, cache);
      // Inmediata: el hilo de la ingesta también escribe, y entre leer la oportunidad y cambiarla no puede tocarla.
      marcadas += db.transaction(() => guardarBusqueda(db, s, b, ahora)).immediate();
    } catch (err) {
      log.error('desierta sin buscar', { id: s.licitacion_id, lote: s.lote, error: errorMessage(err) });
    }
  }
  return marcadas;
}
