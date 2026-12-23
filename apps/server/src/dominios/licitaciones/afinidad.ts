// Afinidad temática 0-100: cuánto se parece el tema de una licitación a lo que ya hemos presentado. Solo código.
import { IDIOMAS, idiomaDelTexto, type CodigoIdioma } from '../../nucleo/idioma.js';
import { palabrasObjeto, pesosDe, type Pesos } from './antecedentes/texto.js';
import { coincidenciaCpv } from './encaje.js';
import type { Db } from './store.js';
import { tituloCorto } from './tituloCorto.js';

// Mide el tema y nada más: ni la opinión de Hermes ni la solvencia, que están en el encaje. Cuenta todo lo presentado,
// ganado o no. Si falta una de las dos partes, vale la otra; sin ninguna, no hay dato.
const PESO_TITULO = 0.6;
const PESO_CPV = 0.4;
// El parecido de dos títulos es el de los antecedentes (`similitud`: lo que pesan las palabras comunes entre lo que pesan
// todas) y se queda corto aunque digan lo mismo: entre contratos del mismo tema da de 0,2 a 0,65, y entre los que no, casi
// siempre menos de 0,15. A partir de esta cifra es el mismo tema. Con dos o tres palabras no se distingue tan bien:
// «Consultoría para la gestión de…» se parece a cualquier otra consultoría para la gestión.
const SIMILITUD_PLENA = 0.4;
// Con menos palabras, el nombre de un lote pueden ser dos pueblos: se lee junto al título del contrato.
const MIN_PALABRAS_LOTE = 3;
// Los últimos títulos publicados, de cualquier órgano, dicen qué palabras son corrientes («mantenimiento») y cuáles no.
const TITULOS_CORRIENTES = 5_000;
const VIGENCIA_PESOS_MS = 6 * 3_600_000;

// Dicen dónde es el contrato y no de qué: sin quitarlas, la limpieza de una isla se parece a cualquier cosa que hayamos
// hecho en ella. Los municipios no están: casi siempre van en el nombre del órgano o de su superior (masParecida). Cuando no,
// como en una diputación que contrata para un pueblo, el pueblo cuenta como tema.
const LUGARES =
  palabrasObjeto(`isla insular provincia provincial comarca comarcal region regional zona norte sur este oeste
  Andalucía Aragón Asturias Baleares Balears Canarias Cantabria Castilla León Mancha Cataluña Catalunya Extremadura Galicia
  Madrid Murcia Navarra Euskadi Vasco Rioja Valencia Valenciana Ceuta Melilla Álava Araba Albacete Alicante Alacant
  Almería Ávila Badajoz Barcelona Bizkaia Vizcaya Burgos Cáceres Cádiz Castellón Castelló Córdoba Coruña Cuenca Gipuzkoa
  Guipúzcoa Girona Gerona Granada Guadalajara Huelva Huesca Jaén Lleida Lérida Lugo Málaga Ourense Orense Palencia
  Palmas Pontevedra Salamanca Segovia Sevilla Soria Tarragona Teruel Toledo Valladolid Zamora Zaragoza Tenerife
  Gran Canaria Lanzarote Fuerteventura Gomera Hierro Mallorca Menorca Ibiza Eivissa Formentera`);

export type Afinidad = { valor: number | null; detalle: string };

/**
 * Lo de una licitación que dice de qué es. lotes: el nombre de los que nos interesan, si los tiene. organo: con el superior
 * (`licitaciones.organo_norm`); en las plataformas agregadas el nombre solo puede ser un cargo («Alcaldía»).
 */
export type Tema = { titulo: string; lotes: (string | null)[]; cpvs: string[]; organo: string };

type Documento = { palabras: Set<string>; organo: Set<string>; texto: string; idioma: CodigoIdioma };
// peso: el de sus palabras que no están en el nombre de su órgano.
type Oferta = { nombre: string; idioma: CodigoIdioma; peso: number };
// En qué ofertas sale una palabra (su posición): donde dice de qué es el contrato y donde es del nombre de su órgano.
type Apariciones = { delTema: number[]; delOrgano: number[] };

/** Lo que es igual para todas las licitaciones de una vez. */
export type ContextoAfinidad = {
  /** Con qué se compara: si es el mismo texto y los mismos pesos, la afinidad de un contrato también lo es. */
  referencias: string;
  /** Lo que se parece un CPV a los del perfil y a los de lo presentado (0-1); null si no hay ninguno. */
  parecidoCpv: ((cpv: string) => number) | null;
  ofertas: Oferta[];
  apariciones: Map<string, Apariciones>;
  pesos: Pesos;
  /** Las palabras del nombre de un órgano, que se repite en muchas filas. */
  palabrasOrgano: (nombre: string) => Set<string>;
};

const palabrasDe = (texto: string): Set<string> =>
  new Set([...palabrasObjeto(texto)].filter((palabra) => !LUGARES.has(palabra)));

// La «e» de «e-learning» y la «i» de «I+D+i» no son la conjunción del gallego ni la del catalán.
const LETRA_TECNICA = /\b[ei]-(?=\p{L})|\+i\b/gu;
const idiomaDe = (texto: string) => idiomaDelTexto(texto.replace(LETRA_TECNICA, ' '));

/** Un título en dos lenguas («Servei de… / Servicio de…») son dos títulos. Sin señales de otra, está en español. */
function versionesDe(titulo: string): { texto: string; idioma: CodigoIdioma }[] {
  const partes = titulo.split(/\s\/\s/).map((texto) => ({ texto, idioma: idiomaDe(texto) ?? 'es' }));
  return new Set(partes.map((p) => p.idioma)).size > 1 ? partes : [{ texto: titulo, idioma: idiomaDe(titulo) ?? 'es' }];
}

/** Los textos de un contrato que se comparan: el título y cada lote, que sin señales de otra lengua está en la del título. */
function documentosDe(titulo: string, lotes: (string | null)[], organo: Set<string>): Documento[] {
  const titulos = versionesDe(titulo).map((v) => ({ ...v, organo, palabras: palabrasDe(v.texto) }));
  const deLotes = lotes.flatMap((lote) => {
    const palabras = palabrasDe(lote ?? '');
    if (!lote || !palabras.size) return [];
    if (palabras.size >= MIN_PALABRAS_LOTE)
      return [{ palabras, organo, texto: lote, idioma: idiomaDe(lote) ?? titulos[0]!.idioma }];
    return titulos.map((t) => ({ ...t, palabras: new Set([...t.palabras, ...palabras]) }));
  });
  return [...titulos, ...deLotes];
}

function conMemoria<T>(calcular: (clave: string) => T): (clave: string) => T {
  const memo = new Map<string, T>();
  return (clave) => {
    const valor = memo.get(clave) ?? calcular(clave);
    memo.set(clave, valor);
    return valor;
  };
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

type Presentada = { titulo: string; organo: string; cpvs: string; nombre_lote: string | null };

export function contextoAfinidad(
  db: Db,
  perfil: { cpv_experiencia?: string[] } | null,
  ahoraMs = Date.now(),
): ContextoAfinidad {
  const presentadas = db
    .prepare(
      `SELECT l.titulo, COALESCE(l.organo_norm, l.organo_nombre) AS organo, l.cpvs, x.titulo AS nombre_lote FROM propuestas p
      JOIN licitaciones l ON l.id = p.licitacion_id
      LEFT JOIN lotes x ON x.licitacion_id = p.licitacion_id AND x.numero = p.lote`,
    )
    .all() as Presentada[];
  const pesos = pesosCorrientes(db, ahoraMs);
  const ofertas: Oferta[] = [];
  const apariciones = new Map<string, Apariciones>();
  const palabrasOrgano = conMemoria(palabrasDe);
  for (const p of presentadas)
    for (const d of documentosDe(p.titulo, [p.nombre_lote], palabrasOrgano(p.organo))) {
      let peso = 0;
      for (const palabra of d.palabras) {
        const delOrgano = d.organo.has(palabra);
        if (!delOrgano) peso += pesos(palabra);
        const suyas = apariciones.get(palabra) ?? { delTema: [], delOrgano: [] };
        (delOrgano ? suyas.delOrgano : suyas.delTema).push(ofertas.length);
        apariciones.set(palabra, suyas);
      }
      ofertas.push({ nombre: tituloCorto(d.texto), idioma: d.idioma, peso });
    }
  const deLoPresentado = presentadas.flatMap((p) => p.cpvs.split(',').filter(Boolean));
  const cpvs = [...new Set([...(perfil?.cpv_experiencia ?? []), ...deLoPresentado])];
  const parecidoCpv = cpvs.length ? conMemoria((cpv) => coincidenciaCpv([cpv], cpvs)) : null;
  return {
    referencias: JSON.stringify([presentadas, cpvs]),
    ...{ parecidoCpv, ofertas, apariciones, pesos, palabrasOrgano },
  };
}

type Titulo = { valor: number; nombre: string | null };

/**
 * La oferta que más se parece a un texto. Suma palabra a palabra con todas a la vez: de una en una, con cientos de ofertas y
 * miles de desiertas que comparten «datos», el servidor se pararía varios segundos.
 *
 * Las palabras del nombre del órgano dicen de quién es el contrato: «Universidad de Villadora» no acerca un suministro de
 * mobiliario a una analítica de datos. Solo cuentan si están en los dos textos y en alguno no son de su órgano: «turismo»
 * en un contrato del Patronato de Turismo y en uno de otro órgano sí es el tema.
 */
function masParecida(ctx: ContextoAfinidad, texto: Documento): Titulo {
  const comunes = new Float64Array(ctx.ofertas.length);
  // Lo que se contaría dos veces al sumar el peso del texto y el de la oferta.
  const repetido = new Float64Array(ctx.ofertas.length);
  let peso = 0;
  for (const palabra of texto.palabras) {
    const suyo = ctx.pesos(palabra);
    const delOrgano = texto.organo.has(palabra);
    if (!delOrgano) peso += suyo;
    const donde = ctx.apariciones.get(palabra);
    if (!donde) continue;
    for (const i of donde.delTema) {
      comunes[i]! += suyo;
      if (!delOrgano) repetido[i]! += suyo;
    }
    if (!delOrgano) for (const i of donde.delOrgano) comunes[i]! += suyo;
  }
  let mejor: Oferta | null = null;
  let valor = 0;
  for (let i = 0; i < comunes.length; i += 1) {
    const oferta = ctx.ofertas[i]!;
    if (!comunes[i] || oferta.idioma !== texto.idioma) continue;
    const parecido = comunes[i]! / (peso + oferta.peso - repetido[i]!);
    if (parecido <= valor) continue;
    valor = parecido;
    mejor = oferta;
  }
  return { valor: Math.min(1, valor / SIMILITUD_PLENA), nombre: mejor?.nombre ?? null };
}

/** Lo que más se parece de lo presentado (0-1); o por qué no se puede comparar. */
function parecidoDelTitulo(ctx: ContextoAfinidad, t: Tema): Titulo | string {
  if (!ctx.ofertas.length) return 'aún no hemos presentado ninguna oferta';
  const documentos = documentosDe(t.titulo, t.lotes, ctx.palabrasOrgano(t.organo));
  const textos = documentos.filter((x) => ctx.ofertas.some((oferta) => oferta.idioma === x.idioma));
  if (!textos.length)
    return `el título está en ${IDIOMAS[documentos[0]!.idioma]} y no hemos presentado ninguna oferta en esa lengua`;
  const mejor = textos.map((x) => masParecida(ctx, x)).reduce((a, b) => (b.valor > a.valor ? b : a));
  const diceDeQueEs = textos.some((x) => [...x.palabras].some((palabra) => !x.organo.has(palabra)));
  return mejor.valor > 0 || diceDeQueEs ? mejor : 'el título no dice de qué es el contrato';
}

const puntos = (valor: number, de: number) => `${Math.round(valor * de)} de ${de}`;
const loMasParecido = (t: Titulo) =>
  t.nombre === null ? 'no se parece a lo que hemos presentado' : `lo más parecido es «${t.nombre}»`;

/** La afinidad de una licitación, con lo que pone cada parte. */
export function afinidadDe(ctx: ContextoAfinidad, t: Tema): Afinidad {
  const titulo = parecidoDelTitulo(ctx, t);
  const cpv = ctx.parecidoCpv && t.cpvs.length ? Math.max(...t.cpvs.map(ctx.parecidoCpv)) : null;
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
