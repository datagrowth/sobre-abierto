// Avisos fuera de la app: el resumen por email que decide un admin (Ajustes › Avisos).
import { z } from 'zod';
import { nucleo } from './contexto.js';
import { enviarCorreo, hayCorreo } from './correo.js';
import { montarCorreo, type BloqueCorreo, type Plantilla } from './correoPlantillas.js';
import { destinatariosDe, type Destinatario } from './avisosPersona.js';
import type { Db } from './db.js';
import { zonaEmpresa } from './empresa.js';
import { enHoraLocal } from './fechas.js';
import { logger } from './log.js';
import { leerMarca } from './marca.js';
import { errorMessage, fail, ok, type Result } from './result.js';

const log = logger('avisos');

// El resumen llega los días y a la hora (de la zona de la empresa) que decide un admin, a las personas que marca
// y con lo que elige; cuenta desde el último que le llegó a alguien. Los demás avisos (plazo a 48 h, resolución,
// búsquedas guardadas, caducidades) son personales y los registra cada dominio. Cada aviso se envía una vez
// (avisos_enviados) aunque la vuelta pase cada minuto, y sin SMTP queda apuntado como no enviado. Ningún aviso
// lleva precios, costes ni datos de CV.
const SECCIONES_RESUMEN = ['plazos', 'nuevas', 'solo_precio', 'desiertas', 'novedades', 'lecciones'] as const;
type SeccionResumenClave = (typeof SECCIONES_RESUMEN)[number];
// Las que conoce la versión 0.1.4, que descarta la configuración entera (destinatarios incluidos) si ve otra en
// `secciones`: las demás se guardan en `secciones_nuevas`, para que se pueda volver a ella.
const SECCIONES_0_1_4: ReadonlySet<string> = new Set(['plazos', 'nuevas', 'novedades', 'lecciones']);

const ConfigResumen = z.strictObject({
  destinatarios: z.array(z.number().int().positive()).max(200),
  dias: z
    .array(z.number().int().min(1).max(7))
    .min(1)
    .max(7)
    .transform((d) => [...new Set(d)].sort((a, b) => a - b)),
  hora: z.number().int().min(0).max(23),
  secciones: z.partialRecord(z.enum(SECCIONES_RESUMEN), z.boolean()),
});
export type ConfigResumenData = {
  destinatarios: number[];
  dias: number[];
  hora: number;
  secciones: Record<SeccionResumenClave, boolean>;
};

// Lunes a las 8:00 en la hora de la empresa, con todo y a nadie: un admin elige quién lo recibe.
const RESUMEN_POR_DEFECTO: ConfigResumenData = {
  destinatarios: [],
  dias: [1],
  hora: 8,
  secciones: Object.fromEntries(SECCIONES_RESUMEN.map((s) => [s, true])) as Record<SeccionResumenClave, boolean>,
};

// Sin `dias` (una fila escrita por la versión anterior), o con un primero que ya no es `dia` (esa versión cambió el
// día tras volver atrás), vale el día de siempre.
function diasGuardados(dias: string | null, dia: number): unknown {
  const guardados: unknown = dias ? JSON.parse(dias) : null;
  return Array.isArray(guardados) && guardados[0] === dia ? guardados : [dia];
}

type FilaConfig = {
  destinatarios: string;
  dia: number;
  dias: string | null;
  hora: number;
  secciones: string;
  secciones_nuevas: string | null;
};

const filtrarSecciones = (secciones: object, lleva: (clave: string) => boolean) =>
  Object.fromEntries(Object.entries(secciones).filter(([clave]) => lleva(clave)));

// Las dos columnas juntas. De las nuevas se dejan fuera las que esta versión no conoce (las guardó una posterior).
function seccionesGuardadas(f: FilaConfig): unknown {
  const nuevas = JSON.parse(f.secciones_nuevas ?? '{}') as object;
  const conocidas: readonly string[] = SECCIONES_RESUMEN;
  return { ...(JSON.parse(f.secciones) as object), ...filtrarSecciones(nuevas, (s) => conocidas.includes(s)) };
}

export function configResumen(db: Db): ConfigResumenData {
  const f = db
    .prepare('SELECT destinatarios, dia, dias, hora, secciones, secciones_nuevas FROM avisos_config WHERE id = 1')
    .get() as FilaConfig | undefined;
  if (!f) return RESUMEN_POR_DEFECTO;
  const v = ConfigResumen.safeParse({
    destinatarios: JSON.parse(f.destinatarios),
    dias: diasGuardados(f.dias, f.dia),
    hora: f.hora,
    secciones: seccionesGuardadas(f),
  });
  return v.success
    ? { ...v.data, secciones: { ...RESUMEN_POR_DEFECTO.secciones, ...v.data.secciones } }
    : RESUMEN_POR_DEFECTO;
}

export function guardarConfigResumen(db: Db, datos: unknown): Result<ConfigResumenData> {
  const v = ConfigResumen.safeParse(datos);
  if (!v.success)
    return fail(
      'invalid_input',
      'Resumen: destinatarios (ids), días de 1 (lunes) a 7 (al menos uno), hora de 0 a 23 y qué secciones lleva.',
    );
  const c = v.data;
  db.prepare(
    `INSERT INTO avisos_config (id, destinatarios, dia, dias, hora, secciones, secciones_nuevas, actualizado_en) VALUES (1, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET destinatarios = excluded.destinatarios, dia = excluded.dia, dias = excluded.dias, hora = excluded.hora, secciones = excluded.secciones, secciones_nuevas = excluded.secciones_nuevas, actualizado_en = excluded.actualizado_en`,
  ).run(
    JSON.stringify([...new Set(c.destinatarios)]),
    // `dia` es NOT NULL y se sigue escribiendo (con el primero): así también funciona volver a la versión anterior.
    c.dias[0],
    JSON.stringify(c.dias),
    c.hora,
    JSON.stringify(filtrarSecciones(c.secciones, (s) => SECCIONES_0_1_4.has(s))),
    JSON.stringify(filtrarSecciones(c.secciones, (s) => !SECCIONES_0_1_4.has(s))),
    new Date().toISOString(),
  );
  return ok(configResumen(db));
}

// ─── Lo que aporta cada dominio ──────────────────────────────────────────────

export type SeccionResumen = { clave: SeccionResumenClave; bloque: BloqueCorreo };
type Proveedor = (desdeMs: number, ahoraMs: number) => SeccionResumen[];
type Periodico = (ahoraMs: number) => Promise<void>;

const proveedores = new Map<string, Proveedor>();
const periodicos = new Map<string, Periodico>();

/** El contenido del resumen que pone un dominio: lo ocurrido desde el último que llegó y lo de los próximos días. */
export function registrarResumen(dominio: string, fn: Proveedor): void {
  proveedores.set(dominio, fn);
}

/** Un aviso que se mira en cada vuelta (cada minuto) y decide él si toca. */
export function registrarAvisoPeriodico(id: string, fn: Periodico): void {
  periodicos.set(id, fn);
}

const DIA_MS = 86_400_000;
const PERIODO_MS = 7 * DIA_MS;
// Con un solo día marcado, entre dos resúmenes puede pasar algo más de una semana (el cambio de hora, el servidor parado
// unas horas): hasta este margen se cuenta desde el anterior, para no dejar un hueco entre los dos.
const MARGEN_PERIODO_MS = 8 * DIA_MS;

// El tipo con el que se apunta el resumen sigue siendo `resumen_semanal` aunque ya no sea semanal: es el de las
// filas que ya había, y de ellas sale cuándo fue el último.
const TIPO_RESUMEN = 'resumen_semanal';

const NOMBRES_DIAS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados', 'domingos'];

/** Los días del resumen en una frase: «todos los días», «los lunes, miércoles y viernes». */
export function textoDias(dias: number[]): string {
  if (dias.length === 7) return 'todos los días';
  const nombres = dias.map((d) => NOMBRES_DIAS[d - 1] ?? '');
  const ultimo = nombres.pop();
  return `los ${nombres.length ? `${nombres.join(', ')} y ` : ''}${ultimo}`;
}

// Desde cuándo cuenta el resumen: el último que le llegó al menos a una persona (`destinatarios` es a cuántas les llegó,
// aunque el estado sea «fallo»: un buzón que falla siempre no repite lo mismo a los demás). Lo del que no llegó a nadie lo
// recoge el siguiente. Si hace 8 días o más del último, o no hay ninguno, los 7 últimos.
function desdeDelResumen(db: Db, ahoraMs: number): number {
  const f = db
    .prepare('SELECT MAX(en) AS en FROM avisos_enviados WHERE tipo = ? AND destinatarios > 0')
    .get(TIPO_RESUMEN) as { en: string | null };
  const ultimo = f.en ? Date.parse(f.en) : Number.NaN;
  return ahoraMs - ultimo < MARGEN_PERIODO_MS ? ultimo : ahoraMs - PERIODO_MS;
}

/** El resumen con lo de cada dominio desde el último que llegó y solo las secciones elegidas. */
export function montarResumen(db: Db, ahoraMs = Date.now()): Plantilla {
  const cfg = configResumen(db);
  const desdeMs = desdeDelResumen(db, ahoraMs);
  const secciones: SeccionResumen[] = [];
  for (const [dominio, fn] of proveedores) {
    try {
      secciones.push(...fn(desdeMs, ahoraMs));
    } catch (err) {
      log.error('resumen sin la parte de un dominio', { dominio, error: errorMessage(err) });
    }
  }
  const orden = (s: SeccionResumen) => SECCIONES_RESUMEN.indexOf(s.clave);
  const elegidas = secciones.filter((s) => cfg.secciones[s.clave]).sort((a, b) => orden(a) - orden(b));
  return {
    asunto: `Hermes: tu resumen del ${enHoraLocal(ahoraMs, zonaEmpresa(db)).fecha.split('-').reverse().join('/')}`,
    titulo: 'Qué hay de nuevo y qué cierra pronto',
    intro: 'Lo que cierra en los próximos días, lo nuevo que puede encajar y lo que ha pasado desde el último resumen.',
    bloques: elegidas.map((s) => s.bloque),
    boton: { texto: 'Abrir Hermes', enlace: '#/pipeline' },
  };
}

// ─── Envío ───────────────────────────────────────────────────────────────────

export const yaEnviado = (db: Db, clave: string): boolean =>
  db.prepare('SELECT 1 FROM avisos_enviados WHERE clave = ?').get(clave) !== undefined;

/** Apunta que algo ya se avisó (p. ej. cada documento de un email que lleva varios). */
export function anotarAviso(db: Db, clave: string, tipo: string): void {
  db.prepare(
    "INSERT OR IGNORE INTO avisos_enviados (clave, tipo, destinatarios, estado, en) VALUES (?, ?, 0, 'incluido', ?)",
  ).run(clave, tipo, new Date().toISOString());
}

export type Envio = { estado: 'enviado' | 'sin_smtp' | 'fallo' | 'sin_destinatarios' | 'repetido'; enviados: number };

/**
 * Envía un aviso una sola vez (por su clave), uno a cada persona (nadie ve a quién más le llega).
 * Se apunta aunque no salga: sin SMTP, o si falla, no se reintenta cada minuto. `en` es la hora (ISO) que se apunta.
 */
export async function enviarAviso(
  db: Db,
  x: { clave: string; tipo: string; para: readonly Destinatario[]; plantilla: Plantilla; en?: string },
): Promise<Envio> {
  if (yaEnviado(db, x.clave)) return { estado: 'repetido', enviados: 0 };
  if (!x.para.length) return { estado: 'sin_destinatarios', enviados: 0 };
  const correo = montarCorreo(x.plantilla, nucleo().config.urlWeb, leerMarca(db));
  let enviados = 0;
  let estado: Envio['estado'] = hayCorreo() ? 'enviado' : 'sin_smtp';
  if (estado === 'enviado') {
    for (const d of x.para) {
      const r = await enviarCorreo({ ...correo, para: d.email }, x.tipo);
      if (r.error) estado = 'fallo';
      else enviados += 1;
    }
  }
  db.prepare(
    'INSERT OR IGNORE INTO avisos_enviados (clave, tipo, destinatarios, estado, en) VALUES (?, ?, ?, ?, ?)',
  ).run(x.clave, x.tipo, enviados, estado, x.en ?? new Date().toISOString());
  log.info('aviso por email', { tipo: x.tipo, estado, enviados, de: x.para.length });
  return { estado, enviados };
}

// ¿Está apuntado un resumen de este día (el último, sea cual sea su clave)?
function salioHoy(db: Db, fecha: string): boolean {
  const f = db.prepare('SELECT MAX(en) AS en FROM avisos_enviados WHERE tipo = ?').get(TIPO_RESUMEN) as {
    en: string | null;
  };
  return f.en !== null && enHoraLocal(Date.parse(f.en), zonaEmpresa(db)).fecha === fecha;
}

/**
 * El resumen si toca: los días marcados y desde la hora elegida (en la hora de la empresa), una vez al día. Tampoco
 * sale si el último apuntado es de hoy, aunque lleve la clave de la versión anterior, que era semanal. Se monta solo
 * si va a salir: la vuelta pasa cada minuto de ese día y montarlo recorre los dominios.
 */
export async function resumenSiToca(db: Db, ahoraMs = Date.now()): Promise<Envio | null> {
  const cfg = configResumen(db);
  const c = enHoraLocal(ahoraMs, zonaEmpresa(db));
  if (!cfg.dias.includes(c.dia) || c.hora < cfg.hora) return null;
  const clave = `resumen:${c.fecha}`;
  if (yaEnviado(db, clave)) return { estado: 'repetido', enviados: 0 };
  const para = destinatariosDe(db, cfg.destinatarios);
  if (!para.length) return { estado: 'sin_destinatarios', enviados: 0 };
  if (salioHoy(db, c.fecha)) return { estado: 'repetido', enviados: 0 };
  return enviarAviso(db, {
    clave,
    tipo: TIPO_RESUMEN,
    para,
    plantilla: montarResumen(db, ahoraMs),
    en: new Date(ahoraMs).toISOString(),
  });
}

let enMarcha = false;

/**
 * Una vuelta: el resumen si toca y cada aviso periódico; un fallo de uno no para a los demás. Un aviso se apunta al
 * terminar de enviarlo, y con un SMTP lento eso puede pasar del minuto: si la vuelta anterior sigue, esta no hace nada,
 * o lo enviaría otra vez.
 */
export async function vueltaAvisos(db: Db, ahoraMs = Date.now()): Promise<void> {
  if (enMarcha) return;
  enMarcha = true;
  try {
    try {
      await resumenSiToca(db, ahoraMs);
    } catch (err) {
      log.error('resumen sin enviar', { error: errorMessage(err) });
    }
    for (const [id, fn] of periodicos) {
      try {
        await fn(ahoraMs);
      } catch (err) {
        log.error('aviso periódico fallido', { id, error: errorMessage(err) });
      }
    }
  } finally {
    enMarcha = false;
  }
}
