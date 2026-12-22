// El detalle de una licitación catalana, que publica su plataforma en JSON → lo que no traen los datos abiertos: los
// pliegos, los criterios, la solvencia y las garantías. Funciones puras; no tocan la base ni la red.
import { z } from 'zod';
import { idiomaDelTexto } from '../../../nucleo/idioma.js';
import { fail, ok, type Result } from '../../../nucleo/result.js';
import { esquemaLicitacion, type LicitacionData } from '../placsp/mapper.js';

// Solo se declara lo que se usa: zod quita lo demás, y con ello los nombres, correos y teléfonos de contacto. Tampoco
// se lee el NIF del órgano: con él, sus licitaciones anteriores, que no lo traen, pasarían por ser de otro.
const Frase = z.object({ ca: z.string().nullish(), es: z.string().nullish() }).nullish();
const Tipo = z.object({ id: z.number().nullish(), ca: z.string().nullish(), es: z.string().nullish() }).nullish();
const Archivo = z.object({
  id: z.number().int(),
  titol: z.string(),
  hash: z.string().regex(/^[0-9A-Fa-f]{32}$/),
});
const Archivos = z
  .object({ es: z.array(Archivo).nullish(), ca: z.array(Archivo).nullish(), en: z.array(Archivo).nullish() })
  .nullish();
const Puntos = z.number().finite().nonnegative().nullish();
const Criterio = z.object({
  criteri: Tipo,
  ponderacio: Puntos,
  desglossament: z.array(z.object({ descripcioCriteri: Frase, tipusCriteri: Tipo, puntuacio: Puntos })).nullish(),
});
const Solvencia = z.object({
  criteriSolvencia: Tipo,
  descripcioCriteriSolvencia: Frase,
  valorMinimExigit: Frase,
  mitjaAcreditacio: Tipo,
  descripcioMitjaAcreditacio: Frase,
});
const Clasificacion = z.object({
  grupClassificacioEmpresarial: Tipo,
  subgrupClassificacioEmpresarial: Tipo,
  categoriaClassificacioEmpresarial: Tipo,
});
const Lote = z.object({
  numeroLot: z.union([z.string(), z.number()]).nullish(),
  criterisAdjudicacio: z.array(Criterio).nullish(),
  solvenciesEconomiques: z.array(Solvencia).nullish(),
  solvenciesTecniques: z.array(Solvencia).nullish(),
  classificacionsEmpresarials: z.array(Clasificacion).nullish(),
  garantiaDefinitiva: z.boolean().nullish(),
  percentatgeGarantiaDefinitiva: Puntos,
  importGarantiaDefinitiva: Puntos,
  garantiaProvisional: z.boolean().nullish(),
  importGarantiaProvisional: Puntos,
});
type Lote = z.infer<typeof Lote>;
const Publicacion = z.object({
  publicacio: z.object({
    dadesBasiquesPublicacio: z.object({ descripcio: Frase }).nullish(),
    dadesPublicacio: z
      .object({
        plecsDeClausulesAdministratives: Archivos,
        plecsDePrescripcionsTecniques: Archivos,
        memoriaJustificativaContracte: Archivos,
        documentsAprovacio: Archivos,
        altresDocuments: Archivos,
      })
      .nullish(),
    dadesPublicacioLot: z.array(Lote).nullish(),
  }),
});
type Publicacion = z.infer<typeof Publicacion>['publicacio'];

/** Lo que el detalle añade a la licitación. `titulo`: en castellano, si lo publica. */
const esquemaDetalle = esquemaLicitacion
  .pick({ criterios: true, requisitos: true, garantias: true, documentos: true })
  .extend({ titulo: z.string().nullable() });
export type Detalle = z.infer<typeof esquemaDetalle>;

const DESCARGA = 'https://contractaciopublica.cat/portal-api/descarrega-document';
const MAX_TEXTO = 1500;

const texto = (v: string | null | undefined) => v?.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXTO) || null;
const frase = (f: z.infer<typeof Frase>) => texto(f?.es) ?? texto(f?.ca);

// La misma dirección que da la PLACSP de estos documentos: al juntar las dos fuentes no salen repetidos.
function archivos(clase: LicitacionData['documentos'][number]['clase'], a: z.infer<typeof Archivos>) {
  return [...(a?.es ?? []), ...(a?.ca ?? []), ...(a?.en ?? [])].map((d) => ({
    clase,
    nombre: texto(d.titol) ?? 'Documento',
    url: `${DESCARGA}/${d.id}/${d.hash}`,
    hash: null,
  }));
}

function documentos(d: Publicacion['dadesPublicacio']): LicitacionData['documentos'] {
  const todos = [
    ...archivos('pcap', d?.plecsDeClausulesAdministratives),
    ...archivos('ppt', d?.plecsDePrescripcionsTecniques),
    ...archivos('adicional', d?.altresDocuments),
    ...archivos('otro', d?.memoriaJustificativaContracte),
    ...archivos('otro', d?.documentsAprovacio),
  ];
  return todos.filter((x, i) => todos.findIndex((y) => y.url === x.url) === i);
}

// Los códigos de la PLACSP para cada clase de criterio. El de uno desconocido se queda vacío: con él no se afirma ni que
// solo cuente el precio ni que no haya memoria.
const CLASES: Record<number, { tipo: string; subtipo: string | null }> = {
  1008427: { tipo: 'OBJ', subtipo: '1' },
  1008428: { tipo: 'OBJ', subtipo: null },
  1008429: { tipo: 'SUBJ', subtipo: null },
};

function criterios(l: Lote): Omit<LicitacionData['criterios'][number], 'lote'>[] {
  return (l.criterisAdjudicacio ?? []).flatMap((c) => {
    const clase = CLASES[c.criteri?.id ?? 0] ?? { tipo: null, subtipo: null };
    const grupo = frase(c.criteri) ?? '(sin descripción)';
    const partes = c.desglossament ?? [];
    // La plataforma publica los tres apartados aunque uno no se use. Con un juicio de valor a cero parecería que hay
    // que presentar una memoria.
    if (!partes.length && c.ponderacio === 0) return [];
    if (!partes.length) return [{ ...clase, descripcion: grupo, peso: c.ponderacio ?? null, nota: null }];
    return partes.map((p) => ({
      ...clase,
      descripcion: frase(p.descripcioCriteri) ?? frase(p.tipusCriteri) ?? grupo,
      peso: p.puntuacio ?? null,
      nota: null,
    }));
  });
}

// «Grup L) …», «Subgrup 5. …», «Categoria 2, …» → «L5-2», como lo escribe la PLACSP.
function clasificacion(c: z.infer<typeof Clasificacion>) {
  const partes = [
    c.grupClassificacioEmpresarial,
    c.subgrupClassificacioEmpresarial,
    c.categoriaClassificacioEmpresarial,
  ].map(frase);
  const [grupo, subgrupo, categoria] = [/^Grup ([A-Z])\)/, /^Subgrup (\d)\b/, /^Categoria ([1-6A-F])\b/].map(
    (forma, i) => forma.exec(partes[i] ?? '')?.[1],
  );
  return {
    clase: 'clasificacion' as const,
    codigo: grupo && subgrupo && categoria ? `${grupo}${subgrupo}-${categoria}` : null,
    descripcion: partes.filter((x) => x !== null).join(' · ') || 'Clasificación',
    umbral: null,
  };
}

function requisitos(l: Lote): Omit<LicitacionData['requisitos'][number], 'lote'>[] {
  const de = (clase: 'financiera' | 'tecnica', xs: Lote['solvenciesTecniques']) =>
    (xs ?? []).map((s) => {
      const partes = [
        frase(s.descripcioCriteriSolvencia) ?? frase(s.criteriSolvencia),
        frase(s.valorMinimExigit),
        frase(s.descripcioMitjaAcreditacio) ?? frase(s.mitjaAcreditacio),
      ].filter((x) => x !== null);
      return { clase, codigo: null, descripcion: partes.join(' · ') || '(sin descripción)', umbral: null };
    });
  return [
    ...(l.classificacionsEmpresarials ?? []).map(clasificacion),
    ...de('financiera', l.solvenciesEconomiques),
    ...de('tecnica', l.solvenciesTecniques),
  ];
}

/** Lo que cada lote pide. Si es lo mismo en todos, vale para el contrato y va una sola vez. */
function porLote<T extends object>(lotes: Lote[], de: (l: Lote) => T[]): (T & { lote: string | null })[] {
  const suyos = lotes.map((l) => ({ lote: texto(String(l.numeroLot ?? '')), xs: de(l) }));
  const comun = new Set(suyos.map((s) => JSON.stringify(s.xs))).size <= 1;
  return (comun ? suyos.slice(0, 1).map((s) => ({ ...s, lote: null })) : suyos).flatMap(({ lote, xs }) =>
    xs.map((x) => ({ ...x, lote })),
  );
}

// Algunos órganos escriben el 5 % en la casilla de los euros: por debajo de esto no es un importe.
const IMPORTE_MINIMO = 100;

function garantias(lotes: Lote[]): LicitacionData['garantias'] {
  const porcentajes = lotes.flatMap((l) => (l.garantiaDefinitiva && l.percentatgeGarantiaDefinitiva) || []);
  // Aquí una garantía no dice de qué lote es: un importe solo se cuenta si es el mismo en todos.
  const importe = (de: (l: Lote) => number | null | undefined | false) => {
    const [primero, ...otros] = new Set(lotes.map(de));
    return primero && primero > IMPORTE_MINIMO && !otros.length ? [primero] : [];
  };
  return [
    ...importe((l) => l.garantiaProvisional && l.importGarantiaProvisional).map((importe) => ({
      tipo: '1',
      porcentaje: null,
      importe,
    })),
    ...[...new Set(porcentajes)].map((porcentaje) => ({ tipo: '2', porcentaje, importe: null })),
    ...importe((l) => l.garantiaDefinitiva && l.importGarantiaDefinitiva).map((importe) => ({
      tipo: '2',
      porcentaje: null,
      importe,
    })),
  ];
}

/** El JSON de una publicación, tal como se descarga. */
export function leerDetalle(json: string): Result<Detalle> {
  let crudo: unknown;
  try {
    crudo = JSON.parse(json);
  } catch {
    return fail('detalle_invalido', 'No es JSON.');
  }
  const r = Publicacion.safeParse(crudo);
  if (!r.success) return fail('detalle_invalido', z.prettifyError(r.error).slice(0, 500));
  const { dadesBasiquesPublicacio, dadesPublicacio, dadesPublicacioLot } = r.data.publicacio;
  const lotes = dadesPublicacioLot ?? [];
  const titulo = texto(dadesBasiquesPublicacio?.descripcio?.es);
  // Muchos órganos copian el texto en catalán en el campo del castellano.
  const enCastellano = titulo !== null && ['es', null].includes(idiomaDelTexto(titulo));
  return ok({
    titulo: enCastellano ? titulo : null,
    documentos: documentos(dadesPublicacio),
    criterios: porLote(lotes, criterios),
    requisitos: porLote(lotes, requisitos),
    garantias: garantias(lotes),
  });
}

/** El detalle guardado, o null si no hay o ya no se entiende. */
export function detalleDe(guardado: string | null | undefined): Detalle | null {
  return guardado ? (esquemaDetalle.safeParse(JSON.parse(guardado)).data ?? null) : null;
}

export const conDetalle = (l: LicitacionData, d: Detalle | null): LicitacionData =>
  d ? { ...l, ...d, titulo: d.titulo ?? l.titulo } : l;
