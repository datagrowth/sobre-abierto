// Registro separado del histórico voluntario. Las fechas son días UTC inclusivos de updated/when.
import { z } from 'zod';
import { fail, ok, type Result } from '../../nucleo/result.js';
import { FUENTES, type FuenteId } from './placsp/fuentes.js';
import { syncEstado, type Db } from './store.js';

const DIA_MS = 86_400_000;
const MAX_DIAS = 366;
const MAX_TRABAJOS_ACTIVOS = 64;
// Lo que la aplicación pide por si acaso (un día flojo, la relectura del mes) deja sitio para un bloqueo o para una persona.
const MAX_ACTIVOS_POR_SI_ACASO = 48;
/** El próximo intento de lo que ya no se va a intentar solo: ordena detrás de cualquier fecha. Hacia fuera sale como null. */
export const SIN_MAS_INTENTOS = 'nunca';
const SQL_ACTIVA = `estado <> 'parcial' AND proximo_intento < '${SIN_MAS_INTENTOS}'`;
type Estado = 'pendiente' | 'descargando' | 'procesando' | 'esperando' | 'error' | 'parcial';
const fecha = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const sumarDias = (dia: string, dias: number) => fecha(Date.parse(dia) + dias * DIA_MS);
const diaUTC = (iso: string) => {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? fecha(ms) : null;
};

export const PedidoRecuperacion = z
  .strictObject({
    fuente: z.enum(['perfiles', 'agregadas']),
    desde: z.iso.date(),
    hasta: z.iso.date(),
    // bloqueo_feed, hueco y relectura los pone la aplicación: un recorrido cortado, días con pocas licitaciones
    // (huecosIngesta.ts) y la relectura de cada mes cerrado.
    motivo: z.enum(['manual', 'incidencia', 'bloqueo_feed', 'hueco', 'relectura']).default('manual'),
    repetir: z.boolean().default(false),
  })
  .refine(
    (p) => p.desde <= p.hasta && Date.parse(p.hasta) - Date.parse(p.desde) < MAX_DIAS * DIA_MS,
    'El intervalo debe tener entre 1 y 366 días.',
  );

export type PedidoRecuperacionData = z.infer<typeof PedidoRecuperacion>;
/** Los que puede pedir una persona. */
export const MOTIVOS_A_MANO: readonly PedidoRecuperacionData['motivo'][] = ['manual', 'incidencia'];

/** Lo que nadie ha pedido ni responde a un corte conocido: va detrás, y un archivo que falla siempre se acaba dejando. */
export const porSiAcaso = (motivo: PedidoRecuperacionData['motivo']) => motivo === 'hueco' || motivo === 'relectura';

type Intervalo = Omit<PedidoRecuperacionData, 'repetir'> & { id: number; pedido_en: string };
export type PiezaRecuperacion = {
  mes: string;
  desde: string;
  hasta: string;
  estado: Estado;
  atoms_hechos: number;
  entradas: number;
  guardadas: number;
  bajas: number;
  errores: number;
  intentos: number;
  bytes: number;
  /** Lo que pesa el ZIP según el servidor; null si no lo anuncia. */
  bytes_total: number | null;
  /** null: no se vuelve a intentar hasta que alguien lo repita. */
  proximo_intento: string | null;
  actualizado_en: string;
  error: string | null;
};
export type RecuperacionIntervalo = Intervalo & { estado: Estado; piezas: PiezaRecuperacion[] };
export type PiezaPendiente = PiezaRecuperacion & {
  intervalo: number;
  fuente: FuenteId;
  motivo: PedidoRecuperacionData['motivo'];
  huella_zip: string | null;
  descargado_en: string | null;
};

function dividir(desde: string, hasta: string): Array<{ mes: string; desde: string; hasta: string }> {
  const piezas = [];
  for (let inicio = desde; inicio <= hasta;) {
    const [anio, mes] = inicio.split('-').map(Number) as [number, number];
    const anual = anio < 2018;
    const siguiente = fecha(anual ? Date.UTC(anio + 1, 0, 1) : Date.UTC(anio, mes, 1));
    const fin = [sumarDias(siguiente, -1), hasta].sort()[0]!;
    piezas.push({ mes: inicio.slice(0, anual ? 4 : 7), desde: inicio, hasta: fin });
    inicio = sumarDias(fin, 1);
  }
  return piezas;
}

function reiniciarPiezas(db: Db, id: number, ahora: string): number {
  // No sustituir un archivo ni checkpoint si el worker lo está recorriendo.
  return db
    .prepare(
      `UPDATE recuperacion_piezas SET estado='pendiente', atoms_hechos=0, entradas=0, guardadas=0,
    bajas=0, errores=0, intentos=0, bytes=0, bytes_total=NULL, huella_zip=NULL, descargado_en=NULL, error=NULL,
    proximo_intento=?, actualizado_en=? WHERE intervalo=? AND estado IN ('esperando','error','parcial')`,
    )
    .run(ahora, ahora, id).changes;
}

// Si además lo pide una persona o lo corta un bloqueo, deja de ir detrás y de contar los intentos.
function quitarPorSiAcaso(db: Db, id: number, motivo: PedidoRecuperacionData['motivo'], ahora: string): void {
  if (porSiAcaso(motivo)) return;
  const r = db
    .prepare("UPDATE recuperacion_intervalos SET motivo=? WHERE id=? AND motivo IN ('hueco','relectura')")
    .run(motivo, id);
  if (r.changes)
    db.prepare('UPDATE recuperacion_piezas SET proximo_intento=? WHERE intervalo=? AND proximo_intento=?').run(
      ahora,
      id,
      SIN_MAS_INTENTOS,
    );
}

export function pedirRecuperacion(
  db: Db,
  p: PedidoRecuperacionData,
  hoy = new Date(),
): Result<{ id: number; pedidos: number }> {
  const validado = PedidoRecuperacion.safeParse(p);
  if (!validado.success)
    return fail('invalid_input', 'Fuente o fechas no válidas; admite intervalos de hasta 366 días.');
  if (p.hasta > fecha(hoy.getTime()) || p.desde < `${FUENTES[p.fuente].primerAnio}-01-01`)
    return fail('invalid_input', 'Las fechas quedan fuera del histórico disponible o incluyen días futuros.');
  const tope = porSiAcaso(p.motivo) ? MAX_ACTIVOS_POR_SI_ACASO : MAX_TRABAJOS_ACTIVOS;
  try {
    return db
      .transaction(() => {
        const existente = db
          .prepare('SELECT id FROM recuperacion_intervalos WHERE fuente=? AND desde=? AND hasta=?')
          .pluck()
          .get(p.fuente, p.desde, p.hasta) as number | undefined;
        const ahora = hoy.toISOString();
        const activos = db
          .prepare(`SELECT COUNT(DISTINCT intervalo) FROM recuperacion_piezas WHERE ${SQL_ACTIVA}`)
          .pluck()
          .get() as number;
        if (existente !== undefined) {
          const activo = db
            .prepare(`SELECT 1 FROM recuperacion_piezas WHERE intervalo=? AND ${SQL_ACTIVA} LIMIT 1`)
            .get(existente);
          if (p.repetir && !activo && activos >= tope)
            return fail('conflicto', 'Hay demasiados intervalos activos; revise los ya solicitados.');
          quitarPorSiAcaso(db, existente, p.motivo, ahora);
          if (!p.repetir) return ok({ id: existente, pedidos: 0 });
          return ok({ id: existente, pedidos: reiniciarPiezas(db, existente, ahora) > 0 ? 1 : 0 });
        }
        if (activos >= tope) return fail('conflicto', 'Hay demasiados intervalos activos; revise los ya solicitados.');
        const id = Number(
          db
            .prepare('INSERT INTO recuperacion_intervalos (fuente,desde,hasta,motivo,pedido_en) VALUES (?,?,?,?,?)')
            .run(p.fuente, p.desde, p.hasta, p.motivo, ahora).lastInsertRowid,
        );
        const agregar = db.prepare(
          `INSERT INTO recuperacion_piezas (intervalo,mes,desde,hasta,estado,proximo_intento,actualizado_en)
         VALUES (?,?,?,?,'pendiente',?,?)`,
        );
        for (const pieza of dividir(p.desde, p.hasta))
          agregar.run(id, pieza.mes, pieza.desde, pieza.hasta, ahora, ahora);
        return ok({ id, pedidos: 1 });
      })
      .immediate();
  } catch {
    return fail('recuperacion_fallida', 'No se pudo registrar la recuperación.');
  }
}

const publica = `mes,desde,hasta,estado,atoms_hechos,entradas,guardadas,bajas,errores,intentos,bytes,bytes_total,
  NULLIF(proximo_intento, '${SIN_MAS_INTENTOS}') AS proximo_intento,actualizado_en,error`;

function estadoIntervalo(piezas: PiezaRecuperacion[]): Estado {
  const prioridad: Estado[] = ['descargando', 'procesando', 'pendiente', 'error', 'esperando', 'parcial'];
  return prioridad.find((e) => piezas.some((p) => p.estado === e)) ?? 'pendiente';
}

export function listarRecuperaciones(db: Db, limite = 100, offset = 0): RecuperacionIntervalo[] {
  const filas = db
    .prepare(
      `SELECT * FROM recuperacion_intervalos i ORDER BY EXISTS
      (SELECT 1 FROM recuperacion_piezas p WHERE p.intervalo=i.id AND p.estado <> 'parcial') DESC,
      i.id DESC LIMIT ? OFFSET ?`,
    )
    .all(Math.min(100, Math.max(1, limite)), Math.max(0, offset)) as Intervalo[];
  const listar = db.prepare(`SELECT ${publica} FROM recuperacion_piezas WHERE intervalo=? ORDER BY mes`);
  return filas.map((f) => {
    const piezas = listar.all(f.id) as PiezaRecuperacion[];
    return { ...f, estado: estadoIntervalo(piezas), piezas };
  });
}

export function siguientePiezaRecuperacion(db: Db, hoy = new Date()): PiezaPendiente | undefined {
  return db
    .prepare(
      `SELECT p.*, i.fuente, i.motivo FROM recuperacion_piezas p JOIN recuperacion_intervalos i ON i.id=p.intervalo
     WHERE p.estado <> 'parcial' AND p.proximo_intento <= ?
     ORDER BY (p.huella_zip IS NOT NULL OR p.estado IN ('procesando','descargando')) DESC,
     i.motivo = 'relectura', p.proximo_intento, p.actualizado_en, p.intervalo, p.mes LIMIT 1`,
    )
    .get(hoy.toISOString()) as PiezaPendiente | undefined;
}

export function hayRecuperacionPendiente(db: Db, hoy = new Date()): boolean {
  return !!siguientePiezaRecuperacion(db, hoy);
}

/** Conserva el hueco del recorrido bloqueado, sin mover su marca ni tocar el cursor. */
export function registrarBloqueo(db: Db, fuente: FuenteId, hoy = new Date()): Result<{ pedidos: number }> {
  const s = syncEstado(db, fuente);
  const r = s.recuperacion;
  if (r?.estado !== 'bloqueada' || !r.desde || !(r.objetivo ?? s.hasta_observado)) return ok({ pedidos: 0 });
  const desde = diaUTC(r.desde);
  const observado = [r.objetivo, s.hasta_observado]
    .map((d) => (d ? diaUTC(d) : null))
    .filter((d): d is string => d !== null)
    .sort()
    .at(-1);
  const hasta = observado && [observado, fecha(hoy.getTime())].sort()[0];
  if (!desde || !hasta || desde > hasta) return fail('intervalo_desconocido', 'No se conoce el intervalo bloqueado.');
  let pedidos = 0;
  const registrados = db
    .prepare(
      `SELECT desde,hasta FROM recuperacion_intervalos i
      WHERE fuente=? AND hasta>=? AND desde<=? AND motivo<>'hueco' AND (motivo<>'relectura' OR NOT EXISTS
        (SELECT 1 FROM recuperacion_piezas p WHERE p.intervalo=i.id AND p.estado<>'parcial')) ORDER BY desde,hasta`,
    )
    .all(fuente, desde, hasta) as Array<{ desde: string; hasta: string }>;
  // Restar rangos registrados, no declararlos cubiertos. Si la observación avanza,
  // se pide únicamente el tramo nuevo; las estimaciones previas siguen visibles.
  // Un hueco no se resta, porque se lee una vez y un bloqueo se mira hasta que cierra el mes, ni una relectura sin leer,
  // que espera al final de la cola.
  let inicio = desde;
  const agregar = (fin: string): Result<{ pedidos: number }> => {
    while (inicio <= fin) {
      const limite = [sumarDias(inicio, MAX_DIAS - 1), fin].sort()[0]!;
      const pedido = pedirRecuperacion(
        db,
        { fuente, desde: inicio, hasta: limite, motivo: 'bloqueo_feed', repetir: false },
        hoy,
      );
      if (pedido.error) return pedido;
      pedidos += pedido.data.pedidos;
      inicio = sumarDias(limite, 1);
    }
    return ok({ pedidos });
  };
  for (const registrado of registrados) {
    const r = agregar(sumarDias(registrado.desde, -1));
    if (r.error) return r;
    if (inicio <= registrado.hasta) inicio = sumarDias(registrado.hasta, 1);
    if (inicio > hasta) return ok({ pedidos });
  }
  const resto = agregar(hasta);
  if (resto.error) return resto;
  return ok({ pedidos });
}
