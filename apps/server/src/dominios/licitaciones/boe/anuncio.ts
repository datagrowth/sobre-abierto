// Lo que publica el BOE (sección V.A, contratación): el sumario de un día y cada anuncio de licitación.
import { XMLParser } from 'fast-xml-parser';
import { z } from 'zod';
import { decodificarEntidades } from '../../../nucleo/entidades.js';
import { isoConZonaEspana } from '../../../nucleo/fechas.js';
import { fail, ok, type Result } from '../../../nucleo/result.js';
import { claveOrigen } from '../claves.js';
import { esquemaLicitacion, type LicitacionData } from '../placsp/mapper.js';

// Los anuncios salen de un formulario: siempre los mismos apartados con el mismo texto. Se leen solo los campos que dice
// tal cual, y lo que no se reconoce queda para que lo mire una persona. El pie (quién firma) y el contacto no se guardan.
// Un solo elemento viene suelto, sin lista; ninguno, sin la clave.
const lista = <T extends z.ZodType>(x: T) =>
  z
    .union([z.array(x), x.transform((v) => [v])])
    .nullish()
    .transform((v) => (v ?? []) as z.output<T>[]);
const Item = z.object({ identificador: z.string().regex(/^BOE-B-\d{4}-\d{1,6}$/), titulo: z.string().min(1) });
const Departamento = z.object({ item: lista(Item), epigrafe: lista(z.object({ item: lista(Item) })) });
const Sumario = z.object({
  data: z.object({
    sumario: z.object({
      metadatos: z.object({ fecha_publicacion: z.string() }),
      diario: lista(
        z.object({ seccion: lista(z.object({ codigo: z.string(), departamento: z.unknown().optional() })) }),
      ),
    }),
  }),
});
const CONTRATACION = '5A';

/** Los anuncios de contratación de un día, sin las formalizaciones: son contratos ya adjudicados. */
export function leerSumario(json: unknown, dia: string): Result<{ id: string; titulo: string }[]> {
  const r = Sumario.safeParse(json);
  if (!r.success || r.data.data.sumario.metadatos.fecha_publicacion !== dia.replaceAll('-', ''))
    return fail('sumario_invalido', 'El sumario no tiene la forma esperada.');
  const secciones = r.data.data.sumario.diario.flatMap((d) => d.seccion).filter((s) => s.codigo === CONTRATACION);
  const departamentos = lista(Departamento).safeParse(secciones.flatMap((s) => s.departamento));
  if (!departamentos.success) return fail('sumario_invalido', 'La sección de contratación no tiene la forma esperada.');
  const items = departamentos.data.flatMap((d) => [...d.item, ...d.epigrafe.flatMap((e) => e.item)]);
  return ok(
    items
      .filter((i) => !i.titulo.startsWith('Anuncio de formalización'))
      .map((i) => ({ id: i.identificador, titulo: i.titulo })),
  );
}

export type Anuncio = {
  clave: string | null;
  organo_nif: string | null;
  expediente: string | null;
  fecha_limite: string | null;
  /** null si no se puede guardar sola: `motivo` dice por qué. */
  licitacion: LicitacionData | null;
  motivo: string | null;
};

const Codigo = z.object({ '@codigo': z.string() });
const Documento = z.object({
  documento: z.object({
    metadatos: z.object({
      identificador: Item.shape.identificador,
      titulo: z.string().min(1),
      fecha_publicacion: z.string().regex(/^\d{8}$/),
    }),
    analisis: z.object({ tipo: Codigo.optional().catch(undefined), procedimiento: Codigo.optional().catch(undefined) }),
    texto: z.string(),
  }),
});
// El texto se deja sin interpretar: mezcla listas y párrafos, y lo que importa es el orden en que se lee.
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  parseTagValue: false,
  stopNodes: ['documento.texto'],
});

const TITULO = /^Anuncio de licitación de: (.+?)[ .]*\. Objeto: (.+)\. Expediente: (.+?)\.?$/;
const PLAZO =
  /Plazo para la recepción de ofertas o solicitudes de participación: Hasta las (\d{1,2}):(\d{2}) horas del (\d{1,2}) de (\p{L}+) de (\d{4})/u;
// El enlace puede venir partido por espacios: se busca en el texto sin ellos.
const FICHA =
  /https:\/\/contrataciondelestado\.es\/wps\/poc\?uri=deeplink:detalle_licitacion&idEvl=(?:[A-Za-z0-9+/]|%2B|%2F){22}(?:=|%3D){2}/gi;
const DURACION = /Duración del contrato[^:]*: (\d{1,3}) (días?|mes(?:es)?|años?)\b/;
const LUGAR = /Lugar (?:principal|del emplazamiento)[^:]*:.*?\b(ES[A-Z0-9]{0,3})\b/;
const MESES = 'enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre'.split(' ');
const UNIDADES: Record<string, string> = { d: 'DAY', m: 'MON', a: 'ANN' };
// Los códigos del BOE que son los mismos que los de la PLACSP.
const TIPOS = new Set(['1', '2', '3']);
const ABIERTO = '1';
const RESTRINGIDO = '2';

const plano = (xml: string) =>
  decodificarEntidades(xml.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
const dato = (texto: string, de: RegExp) => de.exec(texto)?.[1]?.trim() ?? null;

/** El plazo en hora peninsular, como lo guarda la PLACSP. null si no es una fecha posterior al anuncio. */
function plazo(texto: string, publicado: string): string | null {
  const m = PLAZO.exec(texto);
  if (!m) return null;
  const [, hora, minutos, dia, mes, anio] = m as unknown as [string, string, string, string, string, string];
  const fecha = `${anio}-${String(MESES.indexOf(mes.toLowerCase()) + 1).padStart(2, '0')}-${dia.padStart(2, '0')}`;
  const limite = `${fecha}T${hora.padStart(2, '0')}:${minutos}:00`;
  const valida = z.iso.date().safeParse(fecha).success && z.iso.time().safeParse(limite.slice(11)).success;
  return valida && fecha > publicado ? limite : null;
}

/** El enlace a la ficha de la PLACSP, si el anuncio lleva uno solo. */
function enlaceFicha(texto: string): { url: string; clave: string } | null {
  const porClave = new Map<string, string>();
  for (const [url] of texto.replaceAll(' ', '').matchAll(FICHA)) {
    const clave = claveOrigen(url);
    if (clave) porClave.set(clave, url);
  }
  const [unico, otro] = porClave;
  return unico && !otro ? { clave: unico[0], url: unico[1] } : null;
}

function importe(texto: string): number | null {
  const v = dato(texto, /Valor estimado: ([\d.]+,\d{2}) euros/);
  return v === null ? null : Number(v.replaceAll('.', '').replace(',', '.'));
}

export function leerAnuncio(xml: string): Result<Anuncio> {
  let bruto: unknown;
  try {
    bruto = parser.parse(xml);
  } catch {
    return fail('anuncio_invalido', 'El anuncio no es un XML válido.');
  }
  const r = Documento.safeParse(bruto);
  if (!r.success) return fail('anuncio_invalido', 'El anuncio no tiene la forma esperada.');
  const { metadatos, analisis } = r.data.documento;
  const texto = plano(r.data.documento.texto);
  const publicado = metadatos.fecha_publicacion.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  const actualizada_en = isoConZonaEspana(`${publicado}T00:00:00`);
  if (!actualizada_en) return fail('anuncio_invalido', 'La fecha del anuncio no es válida.');

  const titulo = plano(metadatos.titulo);
  const partes = TITULO.exec(titulo);
  const fecha = plazo(texto, publicado);
  const ficha = enlaceFicha(texto);
  const base = {
    clave: ficha?.clave ?? null,
    organo_nif: dato(texto, /Número de identificación fiscal: ([A-Z0-9]{9})\b/),
    expediente: partes?.[3] ?? dato(titulo, /Expediente: (.+?)\.?$/),
    fecha_limite: fecha,
  };
  const revisar = (motivo: string) => ok({ ...base, licitacion: null, motivo });
  if (!partes) return revisar('Corrige o cambia otro anuncio, o es de un tipo que no se reconoce.');
  if (!ficha) return revisar('No enlaza a una única ficha de la PLACSP.');
  if (!fecha) return revisar('No se reconoce el plazo de presentación.');

  const codigo = analisis.procedimiento?.['@codigo'];
  const tipo = analisis.tipo?.['@codigo'] ?? '';
  const duracion = DURACION.exec(texto);
  const l = esquemaLicitacion.safeParse({
    id: metadatos.identificador.replace('BOE-B-', 'b-'),
    // Un expediente puede tener varios anuncios: el id de origen es el de la ficha, y vale el último.
    atom_id: ficha.clave.replace('placsp:', 'boe:'),
    fuente: 'boe',
    expediente: partes[3],
    titulo: partes[2],
    url: ficha.url,
    estado: 'PUB',
    actualizada_en,
    organo: {
      nombre: partes[1],
      nif: base.organo_nif,
      dir3: null,
      ciudad: dato(texto, /1\.4\) Localidad: (.+?)\.? 1\.5\)/),
    },
    tipo_contrato: TIPOS.has(tipo) ? tipo : null,
    procedimiento: codigo === ABIERTO || codigo === RESTRINGIDO ? codigo : null,
    presupuesto_sin_iva: null,
    presupuesto_con_iva: null,
    valor_estimado: importe(texto),
    // En el formato corto el CPV va dentro de la descripción: «(CPV: 72310000)».
    cpvs: [...new Set([...texto.matchAll(/\b(\d{8}) \(|CPV: (\d{8})\b/g)].map((m) => m[1] ?? m[2]))],
    nuts: dato(texto, LUGAR),
    lugar: null,
    duracion: duracion ? { valor: Number(duracion[1]), unidad: UNIDADES[duracion[2]![0]!] } : null,
    periodo: null,
    publicada_en: publicado,
    // En un restringido el anuncio da el plazo para pedir participar, no el de la oferta.
    fecha_limite: codigo === RESTRINGIDO ? null : fecha,
    fecha_solicitud: codigo === RESTRINGIDO ? fecha : null,
    criterios: [],
    requisitos: [],
    garantias: [],
    documentos: [],
    lotes: [],
    presentacion: { codigo: null, maximo_lotes: null, maximo_adjudicables: null, combinacion: null },
    resultados: [],
  });
  return l.success ? ok({ ...base, licitacion: l.data, motivo: null }) : revisar('Trae datos que no son válidos.');
}
