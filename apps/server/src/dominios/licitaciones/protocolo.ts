// Mensajes entre el servidor y el hilo de ingesta de licitaciones.
import type { FuenteActiva } from './fuentes.js';
import type { SyncEstado } from './store.js';
import type { PlanificacionFuentes } from './planificadorIngesta.js';

// historicoTodo: el histórico guarda también lo que no es del sector. comparar: las que se leen sin guardar licitaciones.
export type DatosIngesta = {
  dataDir: string;
  fuentes: FuenteActiva[];
  maxPaginas: number;
  syncMinutos: number;
  historicoTodo: boolean;
  comparar: FuenteActiva[];
};

export type ResumenVuelta = {
  en: string;
  paginas: number;
  entradas: number;
  errores: number;
  cambiadas: number;
  error: string | null;
};

export type EstadoIngesta = {
  fase: 'esperando' | `sincronizando ${FuenteActiva}`;
  fuentes: Record<string, SyncEstado & { ultima: ResumenVuelta | null }>;
  contadores: { total: number; abiertas: number; adjudicaciones: number };
  planificacion?: PlanificacionFuentes;
};

export type HaciaIngesta =
  { type: 'sync'; persistida?: boolean } | { type: 'prefiltrar' } | { type: 'historico' } | { type: 'recuperacion' };

export type DesdeIngesta =
  { type: 'estado'; estado: EstadoIngesta } | { type: 'candidatas'; nuevas: number } | { type: 'fatal'; error: string };
