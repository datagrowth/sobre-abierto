// Afinidad temática 0-100: cuánto se parece el tema de una licitación a lo que ya hemos presentado. Solo código.
import { IDIOMAS, idiomaDelTexto } from '../../nucleo/idioma.js';
import { palabrasObjeto, pesosDe, similitud, type Pesos } from './antecedentes/texto.js';
import { coincidenciaCpv } from './encaje.js';
import type { Db } from './store.js';
import { tituloCorto } from './tituloCorto.js';

// Mide el tema y nada más: ni la opinión de Hermes ni la solvencia, que están en el encaje. Cuenta todo lo presentado,
// ganado o no. Si falta una de las dos partes, vale la otra; sin ninguna, no hay dato.
const PESO_TITULO = 0.6;
const PESO_CPV = 0.4;
// `similitud` compara todas las palabras de los dos títulos y se queda corta aunque digan lo mismo: entre contratos del
// mismo tema da de 0,2 a 0,65, y entre los que no, menos de 0,15. A partir de esta cifra es el mismo tema.
const SIMILITUD_PLENA = 0.4;
// Con menos palabras, el nombre de un lote pueden ser dos pueblos: se lee junto al título del contrato.
const MIN_PALABRAS_LOTE = 3;
// Los últimos títulos publicados, de cualquier órgano, dicen qué palabras son corrientes («mantenimiento») y cuáles no.
const TITULOS_CORRIENTES = 5_000;
const VIGENCIA_PESOS_MS = 6 * 3_600_000;

// Dicen dónde es el contrato y no de qué: sin quitarlas, la limpieza de una isla se parece a cualquier cosa que hayamos
// hecho en ella. Los municipios no están: casi siempre van en el nombre del órgano (deSuTema).
const LUGARES =
  palabrasObjeto(`isla insular provincia provincial comarca comarcal region regional zona norte sur este oeste
  Andalucía Aragón Asturias Baleares Balears Canarias Cantabria Castilla León Mancha Cataluña Catalunya Extremadura Galicia
  Madrid Murcia Navarra Euskadi Vasco Rioja Valencia Valenciana Ceuta Melilla Álava Araba Albacete Alicante Alacant
  Almería Ávila Badajoz Barcelona Bizkaia Vizcaya Burgos Cáceres Cádiz Castellón Castelló Córdoba Coruña Cuenca Gipuzkoa
  Guipúzcoa Girona Gerona Granada Guadalajara Huelva Huesca Jaén Lleida Lérida Lugo Málaga Ourense Orense Palencia
  Palmas Pontevedra Salamanca Segovia Sevilla Soria Tarragona Teruel Toledo Valladolid Zamora Zaragoza Tenerife
  Gran Canaria Lanzarote Fuerteventura Gomera Hierro Mallorca Menorca Ibiza Eivissa Formentera`);

export type Afinidad = { valor: number | null; detalle: string };

/** Lo de una licitación que dice de qué es. lotes: el nombre de los que nos interesan, si los tiene. */
export type Tema = { titulo: string; lotes: (string | null)[]; cpvs: string[]; organo: string };

// propias: las palabras que no están en el nombre de su órgano; ajenas, las que sí (deSuTema).
type Documento = { palabras: Set<string>; propias: Set<string>; ajenas: string[] };
type Referencia = Documento & { nombre: string; idioma: string };

/** Lo que es igual para todas las licitaciones de una vez. */
export type ContextoAfinidad = {
  cpvs: string[];
  hayPresentadas: boolean;
  idiomas: Set<string>;
  /** Las referencias que llevan cada palabra: solo se compara con las que comparten alguna. */
  conPalabra: Map<string, Referencia[]>;
  pesos: Pesos;
};

const palabrasDe = (texto: string): Set<string> =>
  new Set([...palabrasObjeto(texto)].filter((palabra) => !LUGARES.has(palabra)));

// Sin señales de otra lengua, el título está en español.
const idiomaDe = (titulo: string) => idiomaDelTexto(titulo) ?? 'es';

function documento(palabras: Set<string>, organo: Set<string>): Documento {
  const todas = [...palabras];
  return {
    palabras,
    propias: new Set(todas.filter((x) => !organo.has(x))),
    ajenas: todas.filter((x) => organo.has(x)),
  };
}

/** Los textos de un contrato que se comparan, el título y cada lote, con el que les da nombre. */
function documentosDe(titulo: string, lotes: (string | null)[], organo: string): (Documento & { texto: string })[] {
  const delOrgano = palabrasDe(organo);
  const delTitulo = palabrasDe(titulo);
  const deLotes = lotes.flatMap((lote) => {
    const palabras = palabrasDe(lote ?? '');
    if (!lote || !palabras.size) return [];
    if (palabras.size >= MIN_PALABRAS_LOTE) return [{ ...documento(palabras, delOrgano), texto: lote }];
    return [{ ...documento(new Set([...delTitulo, ...palabras]), delOrgano), texto: titulo }];
  });
  return [{ ...documento(delTitulo, delOrgano), texto: titulo }, ...deLotes];
}

const pesosGuardados = new WeakMap<Db, { hasta: number; pesos: Pesos }>();

function pesosCorrientes(db: Db, ahoraMs: number): Pesos {
  const guardados = pesosGuardados.get(db);
  if (guardados && guardados.hasta > ahoraMs) return guardados.pesos;
  const titulos = db
    .prepare('SELECT titulo FROM licitaciones ORDER BY rowid DESC LIMIT ?')
    .pluck()
    .all(TITULOS_CORRIENTES) as string[];
  const pesos = pesosDe(titulos.map(palabrasObjeto));
  // Una base recién creada cambia con cada descarga, y calcularlo con pocos títulos no cuesta nada.
  if (titulos.length === TITULOS_CORRIENTES) pesosGuardados.set(db, { hasta: ahoraMs + VIGENCIA_PESOS_MS, pesos });
  return pesos;
}

type Presentada = { titulo: string; organo_nombre: string; cpvs: string; nombre_lote: string | null };

export function contextoAfinidad(
  db: Db,
  perfil: { cpv_experiencia?: string[] } | null,
  ahoraMs = Date.now(),
): ContextoAfinidad {
  const presentadas = db
    .prepare(
      `SELECT l.titulo, l.organo_nombre, l.cpvs, x.titulo AS nombre_lote FROM propuestas p
      JOIN licitaciones l ON l.id = p.licitacion_id
      LEFT JOIN lotes x ON x.licitacion_id = p.licitacion_id AND x.numero = p.lote`,
    )
    .all() as Presentada[];
  const conPalabra = new Map<string, Referencia[]>();
  const idiomas = new Set<string>();
  for (const p of presentadas) {
    const idioma = idiomaDe(p.titulo);
    idiomas.add(idioma);
    for (const d of documentosDe(p.titulo, [p.nombre_lote], p.organo_nombre)) {
      const referencia = { ...d, idioma, nombre: tituloCorto(d.texto) };
      for (const palabra of d.palabras) {
        const suyas = conPalabra.get(palabra);
        if (suyas) suyas.push(referencia);
        else conPalabra.set(palabra, [referencia]);
      }
    }
  }
  const deLoPresentado = presentadas.flatMap((p) => p.cpvs.split(',').filter(Boolean));
  return {
    cpvs: [...new Set([...(perfil?.cpv_experiencia ?? []), ...deLoPresentado])],
    hayPresentadas: presentadas.length > 0,
    idiomas,
    conPalabra,
    pesos: pesosCorrientes(db, ahoraMs),
  };
}

// Las palabras del nombre del órgano dicen de quién es el contrato: «Universidad de Villadora» no acerca un suministro de
// mobiliario a una analítica de datos. Se quedan si el otro título también las lleva y no son de su órgano: «turismo»
// en un contrato del Patronato de Turismo y en uno de otro órgano sí es el tema.
function deSuTema(a: Documento, b: Documento): Set<string> {
  const compartidas = a.ajenas.filter((x) => b.propias.has(x));
  return compartidas.length ? new Set([...a.propias, ...compartidas]) : a.propias;
}

type Titulo = { valor: number; nombre: string | null };

/** Lo que más se parece de lo presentado (0-1); o por qué no se puede comparar. */
function parecidoDelTitulo(ctx: ContextoAfinidad, t: Tema): Titulo | string {
  if (!ctx.hayPresentadas) return 'aún no hemos presentado ninguna oferta';
  const idioma = idiomaDe(t.titulo);
  if (!ctx.idiomas.has(idioma))
    return `el título está en ${IDIOMAS[idioma]} y no hemos presentado ninguna oferta en esa lengua`;
  const documentos = documentosDe(t.titulo, t.lotes, t.organo);
  let mejor: Titulo = { valor: 0, nombre: null };
  for (const este of documentos) {
    const vistas = new Set<Referencia>();
    for (const otra of [...este.palabras].flatMap((x) => ctx.conPalabra.get(x) ?? [])) {
      if (otra.idioma !== idioma || vistas.has(otra)) continue;
      vistas.add(otra);
      const parecido = similitud(deSuTema(este, otra), deSuTema(otra, este), ctx.pesos);
      const valor = Math.min(1, parecido / SIMILITUD_PLENA);
      if (valor > mejor.valor) mejor = { valor, nombre: otra.nombre };
    }
  }
  return mejor.valor > 0 || documentos.some((d) => d.propias.size) ? mejor : 'el título no dice de qué es el contrato';
}

const puntos = (valor: number, de: number) => `${Math.round(valor * de)} de ${de}`;
const loMasParecido = (t: Titulo) =>
  t.nombre === null ? 'no se parece a lo que hemos presentado' : `lo más parecido es «${t.nombre}»`;

/** La afinidad de una licitación, con lo que pone cada parte. */
export function afinidadDe(ctx: ContextoAfinidad, t: Tema): Afinidad {
  const titulo = parecidoDelTitulo(ctx, t);
  const cpv = ctx.cpvs.length && t.cpvs.length ? coincidenciaCpv(t.cpvs, ctx.cpvs) : null;
  if (typeof titulo === 'string') {
    if (cpv !== null)
      return { valor: Math.round(cpv * 100), detalle: `Solo cuenta el CPV (${puntos(cpv, 100)}): ${titulo}.` };
    return { valor: null, detalle: `Sin datos: ${titulo} y no hay CPV con los que comparar.` };
  }
  if (cpv === null)
    return {
      valor: Math.round(titulo.valor * 100),
      detalle: `Solo cuenta el título (${puntos(titulo.valor, 100)}), ${loMasParecido(titulo)}: no hay CPV con los que comparar.`,
    };
  return {
    valor: Math.round((PESO_TITULO * titulo.valor + PESO_CPV * cpv) * 100),
    detalle: `Título: ${puntos(titulo.valor, PESO_TITULO * 100)}, ${loMasParecido(titulo)} · CPV: ${puntos(cpv, PESO_CPV * 100)}`,
  };
}
