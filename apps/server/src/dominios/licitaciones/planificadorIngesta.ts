import type { FuenteActiva } from './fuentes.js';
import type { Db } from './store.js';

const MAX_BACKOFF_MS = 6 * 60 * 60_000;
const MAX_TIMER_MS = 2 ** 31 - 1;
const MAX_FECHA_MS = Date.parse('9999-12-31T23:59:59Z');

export type EstadoPlanificacionFuente = {
  en_curso: boolean;
  proxima_en: string | null;
  manual_pendiente: boolean;
  fallos: number;
};
export type PlanificacionFuentes = Partial<Record<FuenteActiva, EstadoPlanificacionFuente>>;
type ResultadoVuelta = { error: string | null; reintentarDespuesMs?: number };
type Programar = (hacer: () => void, ms: number) => () => void;
type Control = {
  enCurso: boolean;
  manual: boolean;
  proxima: number | null;
  noAntes: number;
  fallos: number;
  cancelar?: () => void;
};
type AgendaPersistida = {
  proxima_ms: number | null;
  no_antes_ms: number;
  fallos: number;
  en_curso: number;
  pedido: number;
  atendido: number;
};
type Persistencia = {
  leer: (f: FuenteActiva) => AgendaPersistida | undefined;
  pedir: (fuentes: FuenteActiva[]) => void;
  comenzar: (f: FuenteActiva) => void;
  agendar: (f: FuenteActiva, c: Control) => void;
};
type Opciones = {
  fuentes: FuenteActiva[];
  intervaloMs: (f: FuenteActiva) => number;
  ejecutar: (f: FuenteActiva) => Promise<ResultadoVuelta>;
  alEstado?: () => void;
  ahora?: () => number;
  azar?: () => number;
  programar?: Programar;
  persistencia?: Persistencia;
  alFalloAgenda?: (f: FuenteActiva) => void;
};

/** Dos conexiones pueden escribir: el servidor incrementa el pedido; el hilo solo lo
 * da por atendido al empezar una vuelta, nunca sobrescribe pedidos nuevos con una copia vieja. */
export function agendaSqlite(db: Db): Persistencia {
  return {
    leer: (f) =>
      db.prepare('SELECT * FROM ingesta_planificacion WHERE fuente = ?').get(f) as AgendaPersistida | undefined,
    pedir: (fuentes) =>
      db
        .transaction(() => {
          const pedir = db.prepare(`INSERT INTO ingesta_planificacion(fuente,pedido) VALUES (?,1)
        ON CONFLICT(fuente) DO UPDATE SET pedido=pedido+1`);
          for (const f of fuentes) pedir.run(f);
        })
        .immediate(),
    comenzar: (f) =>
      db
        .prepare(
          `INSERT INTO ingesta_planificacion(fuente,en_curso) VALUES (?,1)
      ON CONFLICT(fuente) DO UPDATE SET en_curso=1, atendido=pedido, proxima_ms=NULL`,
        )
        .run(f),
    agendar: (f, c) =>
      db
        .prepare(
          `INSERT INTO ingesta_planificacion(fuente,proxima_ms,no_antes_ms,fallos)
      VALUES (?,?,?,?) ON CONFLICT(fuente) DO UPDATE SET proxima_ms=excluded.proxima_ms,
      no_antes_ms=excluded.no_antes_ms, fallos=excluded.fallos, en_curso=0`,
        )
        .run(f, c.proxima, c.noAntes, c.fallos),
  };
}

/** El backoff local se acota; Retry-After del proveedor puede exigir esperar más. */
export function retrasoFuente(intervalo: number, fallos: number, azar: number, retryAfter = 0): number {
  const backoff = Math.min(MAX_BACKOFF_MS, intervalo * 2 ** Math.min(20, Math.max(0, fallos - 1)) * (0.8 + azar * 0.4));
  return Math.max(backoff, Number.isFinite(retryAfter) ? retryAfter : 0);
}

const programarReal: Programar = (hacer, ms) => {
  const t = setTimeout(hacer, ms);
  return () => clearTimeout(t);
};

/** Una agenda y una promesa como máximo por fuente; ninguna espera a la otra. */
export class PlanificadorIngesta {
  private readonly controles = new Map<FuenteActiva, Control>();
  private readonly ahora: () => number;
  private readonly azar: () => number;
  private readonly programar: Programar;
  private activo = false;

  constructor(private readonly o: Opciones) {
    this.ahora = o.ahora ?? Date.now;
    this.azar = o.azar ?? Math.random;
    this.programar = o.programar ?? programarReal;
    for (const f of o.fuentes)
      this.controles.set(f, { enCurso: false, manual: false, proxima: null, noAntes: 0, fallos: 0 });
  }

  iniciar(): void {
    if (this.activo) return;
    this.activo = true;
    for (const [f, c] of this.controles) {
      try {
        const guardada = this.o.persistencia?.leer(f);
        c.noAntes = guardada?.no_antes_ms ?? 0;
        c.fallos = guardada?.fallos ?? 0;
        c.manual = !!guardada && guardada.pedido > guardada.atendido;
        this.agendar(f, c, guardada?.en_curso || c.manual ? this.ahora() : (guardada?.proxima_ms ?? this.ahora()));
      } catch {
        this.posponerFalloAgenda(f, c);
      }
    }
    this.o.alEstado?.();
  }

  parar(): void {
    this.activo = false;
    for (const c of this.controles.values()) {
      c.cancelar?.();
      c.proxima = null;
    }
  }

  pedir(persistida = false): void {
    if (!persistida) this.o.persistencia?.pedir([...this.controles.keys()]);
    for (const [f, c] of this.controles) {
      const guardada = this.o.persistencia?.leer(f);
      c.manual = guardada ? guardada.pedido > guardada.atendido : true;
      if (this.activo && !c.enCurso && c.manual) this.agendar(f, c, this.ahora());
    }
    this.o.alEstado?.();
  }

  estado(): PlanificacionFuentes {
    return Object.fromEntries(
      [...this.controles].map(([f, c]) => [
        f,
        {
          en_curso: c.enCurso,
          proxima_en: c.proxima === null ? null : new Date(c.proxima).toISOString(),
          manual_pendiente: c.manual,
          fallos: c.fallos,
        },
      ]),
    );
  }

  private posponerFalloAgenda(f: FuenteActiva, c: Control): void {
    this.o.alFalloAgenda?.(f);
    c.fallos++;
    c.noAntes = Math.max(c.noAntes, this.ahora() + retrasoFuente(this.o.intervaloMs(f), c.fallos, this.azar()));
    // Si la lectura ha fallado, no sabemos qué plazo durable tenía la fuente: no sobrescribirlo.
    if (this.activo) this.agendar(f, c, c.noAntes, false);
    this.o.alEstado?.();
  }

  private agendar(f: FuenteActiva, c: Control, cuando: number, guardar = true): void {
    c.cancelar?.();
    const proxima = Math.min(MAX_FECHA_MS, Math.max(cuando, c.noAntes));
    c.proxima = proxima;
    if (guardar) {
      try {
        this.o.persistencia?.agendar(f, c);
      } catch {
        this.o.alFalloAgenda?.(f);
      }
    }
    c.cancelar = this.programar(
      () => {
        if (!this.activo || c.enCurso) return;
        if (proxima > this.ahora()) this.agendar(f, c, proxima);
        else void this.vuelta(f, c);
      },
      Math.min(MAX_TIMER_MS, Math.max(0, proxima - this.ahora())),
    );
  }

  private async vuelta(f: FuenteActiva, c: Control): Promise<void> {
    try {
      const guardada = this.o.persistencia?.leer(f);
      if (guardada && guardada.no_antes_ms > this.ahora()) {
        c.noAntes = Math.max(c.noAntes, guardada.no_antes_ms);
        this.agendar(f, c, c.noAntes);
        this.o.alEstado?.();
        return;
      }
      this.o.persistencia?.comenzar(f);
    } catch {
      this.posponerFalloAgenda(f, c);
      return;
    }
    c.enCurso = true;
    c.proxima = null;
    c.manual = false;
    this.o.alEstado?.();
    let resultado: ResultadoVuelta;
    try {
      resultado = await this.o.ejecutar(f);
    } catch {
      resultado = { error: 'Fallo de la fuente.' };
    }
    c.enCurso = false;
    try {
      const guardada = this.o.persistencia?.leer(f);
      if (guardada) c.manual = guardada.pedido > guardada.atendido;
    } catch {
      this.o.alFalloAgenda?.(f);
    }
    const ahora = this.ahora();
    let proxima: number;
    if (resultado.error) {
      c.fallos++;
      c.noAntes = ahora + retrasoFuente(this.o.intervaloMs(f), c.fallos, this.azar(), resultado.reintentarDespuesMs);
      proxima = c.noAntes;
    } else {
      c.fallos = 0;
      c.noAntes = 0;
      proxima = c.manual ? ahora : ahora + this.o.intervaloMs(f);
    }
    if (this.activo) this.agendar(f, c, proxima);
    this.o.alEstado?.();
  }
}
