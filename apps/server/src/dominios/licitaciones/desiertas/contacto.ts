// Cómo va el contacto con el órgano de una desierta. Lo apunta la persona que le escribe: la aplicación no envía nada. La
// nota y quién la escribió se quedan en esta pestaña: no van a Hermes, al resumen por correo ni a Drive (salvo en la copia de
// seguridad, que lleva la base entera).
import { z } from 'zod';
import { Renovacion } from '../indices/renovaciones.js';
import { hayUsuarios } from '../responsable.js';
import type { Db } from '../store.js';
import { tituloCorto } from '../tituloCorto.js';

export const ESTADOS_CONTACTO = ['sin_contactar', 'contactado', 'respondio', 'invitados', 'descartada'] as const;
type EstadoContacto = (typeof ESTADOS_CONTACTO)[number];
// Con estos, alguien de la empresa ya ha hablado con el órgano.
const YA_CONTACTADO: readonly EstadoContacto[] = ['contactado', 'respondio', 'invitados'];
const MAX_NOTA = 280;

// visto: cuándo se cambió lo que la persona tenía delante (null si no había nada), para no pisar lo que otra acaba de apuntar.
export const CambioContacto = Renovacion.extend({
  estado: z.enum(ESTADOS_CONTACTO),
  nota: z.string().trim().max(MAX_NOTA, `La nota no puede pasar de ${MAX_NOTA} caracteres.`).default(''),
  visto: z.string().max(40).nullable(),
});
export type CambioContactoData = z.infer<typeof CambioContacto>;

export type SeguimientoContacto = {
  estado: EstadoContacto;
  nota: string;
  quien: string | null;
  cuando: string | null;
};
const SIN_CONTACTAR: SeguimientoContacto = { estado: 'sin_contactar', nota: '', quien: null, cuando: null };

/** La última vez que se contactó con el órgano por otra desierta. */
export type YaContactado = {
  licitacion_id: string;
  titulo_corto: string;
  organo: string;
  estado: EstadoContacto;
  quien: string | null;
  cuando: string;
};

type Lote = { licitacion_id: string; lote: string };
type Apuntado = Lote &
  Pick<SeguimientoContacto, 'estado' | 'nota' | 'quien'> & {
    cuando: string;
    titulo: string;
    organo_nombre: string;
    organo: string | null;
  };

/** Lo apuntado, para mirar cada fila de la lista: son pocas y se leen de una vez, la última primero. */
export function contactosApuntados(db: Db) {
  const [quien, personas] = hayUsuarios(db)
    ? ['u.nombre', 'LEFT JOIN nucleo.usuarios u ON u.id = c.usuario_id']
    : ['NULL', ''];
  const apuntados = db
    .prepare(
      `SELECT c.licitacion_id, c.lote, c.estado, c.nota, ${quien} AS quien, c.actualizada_en AS cuando, l.titulo, l.organo_nombre,
      COALESCE(l.organo_nif, l.organo_norm) AS organo
    FROM desiertas_contactos c JOIN licitaciones l ON l.id = c.licitacion_id ${personas}
    ORDER BY c.actualizada_en DESC`,
    )
    .all() as Apuntado[];
  const clave = (x: Lote) => `${x.licitacion_id}|${x.lote}`;
  const porLote = new Map(apuntados.map((x) => [clave(x), x]));
  return {
    de(x: Lote): SeguimientoContacto {
      const a = porLote.get(clave(x));
      return a ? { estado: a.estado, nota: a.nota, quien: a.quien, cuando: a.cuando } : SIN_CONTACTAR;
    },
    /** organo: su NIF o, sin él, su nombre con el superior; null si no se sabe cuál es. */
    porOtra(x: Lote, organo: string | null): YaContactado | null {
      if (organo === null) return null;
      const a = apuntados.find((o) => o.organo === organo && YA_CONTACTADO.includes(o.estado) && clave(o) !== clave(x));
      if (!a) return null;
      const { licitacion_id, titulo, organo_nombre, estado, quien, cuando } = a;
      return { licitacion_id, titulo_corto: tituloCorto(titulo), organo: organo_nombre, estado, quien, cuando };
    },
  };
}
