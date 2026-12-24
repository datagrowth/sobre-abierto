// Lectura de una página Atom de la PLACSP sin cargar un DOM entero: una página
// del feed de perfiles pesa ~13 MB y 500 entradas. Cada <entry> se parsea aparte.
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { z } from 'zod';
import { fail, ok, type Result } from '../../../nucleo/result.js';
import type { FuenteCodice } from './fuentes.js';

export type Borrada = { atomId: string; cuando: string; motivo: string | null };

const ENTRY = /<entry>[\s\S]*?<\/entry>/g;
const NEXT = /<link\b[^>]*\brel="next"[^>]*>/;
const HREF = /\bhref="([^"]+)"/;
const DELETED = /<at:deleted-entry\b([^>]*?)(?:\/>|>([\s\S]*?)<\/at:deleted-entry>)/g;

/** El XML de cada <entry> de la página, en el orden del feed (más reciente primero). */
export function entradas(xml: string): string[] {
  return xml.match(ENTRY) ?? [];
}

function desescapar(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

/** URL de la página anterior (más antigua), si la hay. */
export function enlaceSiguiente(xml: string): string | null {
  const link = xml.match(NEXT)?.[0];
  const href = link?.match(HREF)?.[1];
  return href ? desescapar(href) : null;
}

function atributo(attrs: string, nombre: string): string | null {
  return attrs.match(new RegExp(`\\b${nombre}="([^"]*)"`))?.[1] ?? null;
}

/** Licitaciones retiradas del feed (p. ej. «CERRADA» en las plataformas agregadas). */
export function borradas(xml: string): Borrada[] {
  const out: Borrada[] = [];
  for (const m of xml.matchAll(DELETED)) {
    const attrs = m[1] ?? '';
    const atomId = atributo(attrs, 'ref');
    const cuando = atributo(attrs, 'when');
    const motivo = (m[2] ?? '').match(/<at:comment\b[^>]*\btype="([^"]*)"/)?.[1] ?? null;
    if (atomId && cuando) out.push({ atomId: desescapar(atomId), cuando, motivo });
  }
  return out;
}

// Para certificar cobertura no basta extraer coincidencias: una entrada truncada, una baja sin
// fecha o un «next» sin destino pasarían inadvertidos. El CODICE se deja sin expandir hasta el mapeo.
const cabecera = new XMLParser({
  ignoreAttributes: false,
  parseTagValue: false,
  stopNodes: ['feed.entry'],
  isArray: (_, ruta) => ['feed.entry', 'feed.at:deleted-entry', 'feed.link'].includes(String(ruta)),
});
const Instante = z.iso.datetime({ offset: true }).refine((v) => {
  const ms = Date.parse(v);
  return Number.isFinite(ms) && ms <= Date.now() + 5 * 60_000;
});
export function instanteAtomValido(fecha: string): boolean {
  return Instante.safeParse(fecha).success;
}
const Atom = z.literal('http://www.w3.org/2005/Atom');
const Bajas = z.literal('http://purl.org/atompub/tombstones/1.0');
const Feed = z.looseObject({
  '@_xmlns': Atom,
  '@_xmlns:at': Bajas.optional(),
  updated: Instante.optional(),
  entry: z.array(z.string().min(1)).default([]),
  link: z
    .array(z.object({ '@_xmlns': Atom.optional(), '@_rel': z.string().optional(), '@_href': z.string().min(1) }))
    .default([]),
  'at:deleted-entry': z
    .array(
      z.object({
        '@_xmlns:at': Bajas.optional(),
        '@_ref': z.string().min(1),
        '@_when': Instante,
        'at:comment': z.object({ '@_type': z.string().optional() }).or(z.string()).optional(),
      }),
    )
    .default([]),
});

// Madrid numera sus entradas en la colección con la que las entrega a la PLACSP.
const COLECCION: Record<FuenteCodice, string> = {
  perfiles: 'https://contrataciondelestado.es/sindicacion/licitacionesPerfilContratante/',
  agregadas: 'https://contrataciondelestado.es/sindicacion/PlataformasAgregadasSinMenores/',
  madrid: 'https://agregacion.contrataciondelsectorpublico.gob.es/coleccion/licitaciones/121/entry/',
};

export function idAtomValido(fuente: FuenteCodice, id: string): boolean {
  return id.startsWith(COLECCION[fuente]) && /^\d+$/.test(id.slice(COLECCION[fuente].length));
}

type PaginaAtom = { entradas: string[]; bajas: Borrada[]; siguiente: string | null };

export function leerPaginaAtom(fuente: FuenteCodice, xml: string): Result<PaginaAtom> {
  const invalida = fail<PaginaAtom>(
    'atom_invalido',
    'El documento Atom está incompleto o tiene un formato inesperado.',
  );
  try {
    if (/<!DOCTYPE/i.test(xml) || XMLValidator.validate(xml) !== true) return invalida;
    const pagina = z.strictObject({ feed: Feed, '?xml': z.unknown().optional() }).safeParse(cabecera.parse(xml));
    if (!pagina.success) return invalida;
    const feed = pagina.data.feed;
    // Un prefijo distinto no puede hacer que se omita una entrada, una baja o el enlace de continuación.
    for (const nombre of Object.keys(feed)) {
      if (/(^|:)(entry|link|deleted-entry)$/.test(nombre) && !['entry', 'link', 'at:deleted-entry'].includes(nombre))
        return invalida;
    }
    if (feed['at:deleted-entry'].some((b) => !b['@_xmlns:at'] && !feed['@_xmlns:at'])) return invalida;
    const enlaces = feed.link.filter((l) => l['@_rel'] === 'next');
    if (enlaces.length > 1) return invalida;
    const bajas = feed['at:deleted-entry'].map((b) => ({
      atomId: b['@_ref'],
      cuando: b['@_when'],
      motivo: typeof b['at:comment'] === 'object' ? (b['at:comment']['@_type'] ?? null) : null,
    }));
    if (bajas.some((b) => !idAtomValido(fuente, b.atomId))) return invalida;
    if (!feed.entry.length && !bajas.length) return fail('atom_vacio', 'La página no contiene entradas ni bajas.');
    return ok({
      entradas: feed.entry.map((contenido) => `<entry>${contenido}</entry>`),
      bajas,
      siguiente: enlaces[0]?.['@_href'] ?? null,
    });
  } catch {
    return invalida;
  }
}
