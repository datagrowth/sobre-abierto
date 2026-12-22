// La lista de anuncios de la API de contratación de Euskadi → licitaciones. Funciones puras; no tocan la base ni la red.
import { z } from 'zod';
import { isoConZonaEspana } from '../../../nucleo/fechas.js';
import { fail, ok, type Result } from '../../../nucleo/result.js';
import { claveOrigen } from '../claves.js';
import { esquemaLicitacion, type LicitacionData } from '../placsp/mapper.js';

// Los códigos son los que la PLACSP da a estas mismas licitaciones cuando las agrega. La API no trae CPV, lotes ni la hora
// del plazo: eso está en la ficha (ficha.ts).
const Dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Codigo = z.object({ id: z.number().int(), name: z.string() }).nullish();
const Anuncio = z.object({
  mainEntityOfPage: z.string(),
  // Algún anuncio que no es de una licitación viene sin expediente ni fase.
  code: z.string().nullish(),
  object: z.string(),
  firstPublicationDate: Dia,
  lastPublicationDate: Dia,
  contractingAuthority: z.object({ name: z.string() }),
  entity: z.object({ org: z.object({ name: z.string() }).nullish() }).nullish(),
  contractType: Codigo,
  contractProcedureType: Codigo,
  contractProcedureStatus: Codigo,
  deadlineDate: Dia.nullish(),
  budgetWithoutVAT: z.number().finite().nullish(),
});
type Anuncio = z.infer<typeof Anuncio>;
// Sin resultados no viene la lista.
const Pagina = z
  .object({
    totalItems: z.number().int().nonnegative(),
    totalPages: z.number().int().nonnegative(),
    items: z.array(z.unknown()).default([]),
  })
  .refine((p) => p.items.length > 0 || p.totalItems === 0);

/** Las fases de la tramitación, por su número en la API y por su nombre en la ficha. «En redacción» no está publicada. */
const FASES: [number, string, string][] = [
  [1, 'Estado tramitación de anuncio previo', 'PRE'],
  [2, 'Alerta temprana', 'PRE'],
  [3, 'Abierto / Plazo de presentación', 'PUB'],
  [4, 'Plazo cerrado', 'EV'],
  [5, 'Adjudicación', 'ADJ'],
  [6, 'Desistimiento / Renuncia', 'RES'],
  [7, 'Histórico', 'RES'],
  [8, 'Formalizado / En ejecución', 'RES'],
  [9, 'Desierto', 'RES'],
  // Un recurso para el procedimiento, pero no lo cierra: el plazo sigue siendo el que manda.
  [10, 'Suspension por recurso', 'PUB'],
  [11, 'Modificación contrato', 'RES'],
  [13, 'Anulado', 'ANUL'],
  [14, 'Finalizado', 'RES'],
];
/** Las que se piden enteras en cada vuelta: aún se puede presentar oferta o se va a poder. */
export const FASES_ABIERTAS = [1, 2, 3];
export const estadoDeFase = (nombre: string): string | null => FASES.find((f) => f[1] === nombre)?.[2] ?? null;

const TIPOS: Record<number, string> = {
  1: '3',
  2: '2',
  3: '1',
  4: '7',
  5: '32',
  6: '22',
  7: '40',
  1041: '8',
};
const PROCEDIMIENTOS: Record<number, string> = {
  1: '1',
  2: '2',
  4: '5',
  // Crear el sistema dinámico es un restringido; comprar dentro de él, no.
  6: '2',
  8: '3',
  9: '4',
  10: '6',
  11: '7',
  12: '8',
  13: '10',
  15: '9',
  18: '9',
  20: '11',
  21: '12',
};
const MENOR = 10;
/** Todos los procedimientos menos el contrato menor, que son nueve de cada diez anuncios y ya salen adjudicados. */
export const SIN_MENORES = Array.from({ length: 21 }, (_, i) => i + 1).filter((id) => id !== MENOR);
const OTROS = '999';

const texto = (v: string | null | undefined) => v?.replace(/\s+/g, ' ').trim() || null;
const codigo = (tabla: Record<number, string>, c: z.infer<typeof Codigo>) => (c ? (tabla[c.id] ?? OTROS) : null);

export function leerPagina(json: string): Result<{ anuncios: unknown[]; paginas: number }> {
  try {
    const r = Pagina.safeParse(JSON.parse(json));
    if (r.success) return ok({ anuncios: r.data.items, paginas: r.data.totalPages });
  } catch {
    /* No es JSON: tampoco tiene la forma esperada. */
  }
  return fail('respuesta_invalida', 'Falta la lista de anuncios.');
}

/** Sin enlace a su ficha no está publicado, como los negociados sin publicidad. */
export const publicado = (anuncio: unknown): boolean =>
  typeof anuncio === 'object' && anuncio !== null && 'mainEntityOfPage' in anuncio;

/**
 * Lo que se sabe de un expediente por la API. `version` cambia cuando hay que volver a leer su ficha; `abierto`: la
 * licitación, si está en una fase que admite ofertas.
 */
export type Leido = { expediente: string; version: string; publicado: string; abierto: LicitacionData | null };

function construir(a: Anuncio, expediente: string): unknown {
  const poder = texto(a.contractingAuthority.name);
  const organo = texto(a.entity?.org?.name);
  return {
    id: `k-${expediente.slice('exp'.length)}`,
    atom_id: expediente,
    fuente: 'euskadi',
    expediente: texto(a.code) ?? '',
    titulo: texto(a.object) ?? '(sin título)',
    url: a.mainEntityOfPage,
    estado: FASES.find(([id]) => id === a.contractProcedureStatus?.id)![2],
    actualizada_en: isoConZonaEspana(`${a.lastPublicationDate}T00:00:00`),
    organo: {
      // Como lo compone la PLACSP: por el nombre se encuentran sus licitaciones anteriores. El NIF se deja, porque ella no
      // lo trae y con él pasarían por ser de otro órgano.
      nombre: [poder, organo].filter((x) => x !== null).join('-') || 'Órgano sin nombre',
      nif: null,
      dir3: null,
      ciudad: null,
      superior: poder,
    },
    tipo_contrato: codigo(TIPOS, a.contractType),
    procedimiento: codigo(PROCEDIMIENTOS, a.contractProcedureType),
    presupuesto_sin_iva: a.budgetWithoutVAT && a.budgetWithoutVAT > 0 ? a.budgetWithoutVAT : null,
    presupuesto_con_iva: null,
    valor_estimado: null,
    cpvs: [],
    nuts: null,
    lugar: null,
    duracion: null,
    periodo: null,
    publicada_en: a.firstPublicationDate,
    fecha_limite: a.deadlineDate ? `${a.deadlineDate}T23:59:59` : null,
    fecha_solicitud: null,
    criterios: [],
    requisitos: [],
    garantias: [],
    documentos: [],
    lotes: [],
    presentacion: { codigo: null, maximo_lotes: null, maximo_adjudicables: null, combinacion: null },
    resultados: [],
  };
}

export function leerAnuncio(crudo: unknown): Result<Leido> {
  const r = Anuncio.safeParse(crudo);
  if (!r.success) return fail('entrada_invalida', z.prettifyError(r.error).slice(0, 500));
  const a = r.data;
  const clave = claveOrigen(a.mainEntityOfPage);
  if (!clave?.startsWith('euskadi:')) return fail('entrada_invalida', 'El enlace no es el de una ficha.');
  const expediente = clave.slice('euskadi:'.length);
  const fase = a.contractProcedureStatus?.id ?? 0;
  const leido = {
    expediente,
    version: [a.lastPublicationDate, a.deadlineDate ?? '', fase].join(' '),
    publicado: a.lastPublicationDate,
  };
  if (!FASES_ABIERTAS.includes(fase)) return ok({ ...leido, abierto: null });
  const l = esquemaLicitacion.safeParse(construir(a, expediente));
  return l.success
    ? ok({ ...leido, abierto: l.data })
    : fail('entrada_invalida', z.prettifyError(l.error).slice(0, 500));
}
