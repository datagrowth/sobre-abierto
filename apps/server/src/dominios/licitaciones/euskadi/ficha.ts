// La ficha web de una licitación en la plataforma de Euskadi → lo que no trae su API: los CPV, los lotes, la hora del
// plazo, los pliegos, los criterios y las adjudicaciones. Funciones puras; no tocan la base ni la red.
import { decodificarEntidades } from '../../../nucleo/entidades.js';
import { fail, ok, type Result } from '../../../nucleo/result.js';
import type { LicitacionData } from '../placsp/mapper.js';
import { porLote } from '../porLote.js';
import { estadoDeFase } from './anuncios.js';

// La página son pestañas con filas de etiqueta y valor. La de organismos no se lee: trae los nombres, los correos y los
// teléfonos de contacto y de la mesa.
const INTRODUCCION = 1;
const OBJETO = 3;
const ECONOMICOS = 4;
const FICHEROS = 5;
const LOTES = 6;
const TABLON = 7;
const RESOLUCION = 9;
const SE_LEEN = [INTRODUCCION, OBJETO, ECONOMICOS, FICHEROS, LOTES, TABLON, RESOLUCION];

/** Una fila, o un título si no tiene valor. `archivo`: el número del que enlaza. */
type Fila = { pestana: number; etiqueta: string; valor: string; archivo: string | null };

const MAX_TEXTO = 1500;
const limpio = (html: string) =>
  decodificarEntidades(html.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TEXTO);

/** Lo que la página deja comentado no está publicado. Un comentario que no se cierra llega hasta el final. */
const sinComentarios = (html: string) => {
  const [antes, ...resto] = html.split('<!--');
  return [antes, ...resto.map((t) => t.split('-->').slice(1).join('-->'))].join('');
};

function leerFilas(html: string): Fila[] {
  const filas: Fila[] = [];
  let pestana = 0;
  // La etiqueta que espera su valor: hay celdas sueltas, como los avisos de una pestaña vacía, que no son de ninguna.
  let abierta: Fila | null = null;
  for (const trozo of sinComentarios(html).split('<div ')) {
    const fin = trozo.indexOf('>');
    const atributos = trozo.slice(0, fin);
    const contenido = trozo.slice(fin + 1);
    const abre = /id="tabs-(\d+)"/.exec(atributos);
    if (abre) {
      pestana = Number(abre[1]);
      abierta = null;
    }
    if (abre || !SE_LEEN.includes(pestana)) continue;
    if (/col-sm-(?:4|12)\b/.test(atributos)) {
      const fila = { pestana, etiqueta: limpio(contenido), valor: '', archivo: null };
      filas.push(fila);
      abierta = /col-sm-4\b/.test(atributos) ? fila : null;
    } else if (abierta && /col-md-8\b/.test(atributos)) {
      abierta.valor = limpio(contenido);
      abierta.archivo = /descargarFichero\('(\d+)'\)/.exec(contenido)?.[1] ?? null;
      abierta = null;
    }
  }
  return filas;
}

const valores = (filas: Fila[], etiqueta: string) =>
  filas.filter((f) => f.etiqueta === etiqueta && f.valor).map((f) => f.valor);
const valor = (filas: Fila[], etiqueta: string): string | null => valores(filas, etiqueta)[0] ?? null;

/** «38.235,9637» → 38235.96. Un importe a cero es la forma de no darlo. */
function numero(v: string | null): number | null {
  if (!v || !/^(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?$/.test(v)) return null;
  return Math.round(Number(v.replaceAll('.', '').replace(',', '.')) * 100) / 100;
}
const importe = (v: string | null) => numero(v) || null;
const entero = (v: string | null) => (v && /^[1-9]\d{0,3}$/.test(v) ? Number(v) : null);

const FECHA = String.raw`(\d{2})\/(\d{2})\/(\d{4})`;
function dia(v: string | null): string | null {
  const [, d, m, a] = new RegExp(`^${FECHA}`).exec(v ?? '') ?? [];
  return a ? `${a}-${m}-${d}` : null;
}
function diaYHora(v: string | null): string | null {
  const hora = /\b(\d{2}:\d{2})$/.exec(v ?? '')?.[1];
  const fecha = dia(v);
  return fecha && hora ? `${fecha}T${hora}:00` : null;
}

// «2 Años», «8 Semanas» o «01/01/2027 - 31/12/2027».
function duracion(v: string | null): Pick<LicitacionData, 'duracion' | 'periodo'> {
  const [, inicio, fin] = /^(\S+) - (\S+)$/.exec(v ?? '') ?? [];
  if (dia(inicio ?? null) && dia(fin ?? null))
    return { duracion: null, periodo: { inicio: dia(inicio!), fin: dia(fin!) } };
  const [, n, unidad] = /^(\d+) (año|mes|semana|día)/i.exec(v ?? '') ?? [];
  const [codigo, veces] = { año: ['ANN', 1], mes: ['MON', 1], semana: ['DAY', 7], día: ['DAY', 1] }[
    unidad?.toLowerCase() ?? ''
  ] ?? [null, 0];
  return { duracion: codigo ? { valor: Number(n) * Number(veces), unidad: String(codigo) } : null, periodo: null };
}

/** Los códigos de «34113000-2 - Vehículos (Principal)», con el principal delante. */
const principales = (vs: string[]) =>
  [...vs].sort((a, b) => Number(/principal/i.test(b)) - Number(/principal/i.test(a)));
const cpvs = (filas: Fila[]) => [
  ...new Set(principales(valores(filas, 'CPV')).flatMap((v) => /^\d{8}(?=-\d)/.exec(v)?.[0] ?? [])),
];

type Criterio = Omit<LicitacionData['criterios'][number], 'lote'>;
const PRECIO =
  /^(?:(?:criterios?|valoracion|oferta|propuesta|proposicion|de|del|la|el) )*(?:precio|economic[ao]s?)(?: ofertad[ao])?$/;
const comparable = (v: string) =>
  v
    .normalize('NFD')
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .toLowerCase();

// Los códigos de la PLACSP para cada clase de criterio, solo cuando el texto la dice. Cada órgano reparte a su manera entre
// los de coste y los de calidad: con eso no se afirma ni que solo cuente el precio ni que no haya memoria.
function claseDe(descripcion: string): Pick<Criterio, 'tipo' | 'subtipo'> {
  const t = comparable(descripcion);
  if (/subjetiv|juicios? de valor/.test(t)) return { tipo: 'SUBJ', subtipo: null };
  if (PRECIO.test(t)) return { tipo: 'OBJ', subtipo: '1' };
  return { tipo: /objetiv|automatic|formula/.test(t) ? 'OBJ' : null, subtipo: null };
}

function criterios(filas: Fila[]): Criterio[] {
  const out = filas.flatMap((f, i): Criterio[] => {
    if (f.etiqueta !== 'Criterio' || !f.valor) return [];
    const siguiente = filas[i + 1];
    const peso = siguiente?.etiqueta === 'Ponderación' ? numero(siguiente.valor) : null;
    return [{ ...claseDe(f.valor), descripcion: f.valor, peso, nota: null }];
  });
  const soloPrecio = valor(filas, 'Criterios de adjudicación') === 'Mejor precio';
  if (out.length || !soloPrecio) return out;
  return [{ tipo: 'OBJ', subtipo: '1', descripcion: 'Precio', peso: null, nota: null }];
}

type LoteLeido = LicitacionData['lotes'][number] & { identificador: string; criterios: Criterio[] };

function lotes(filas: Fila[]): LoteLeido[] {
  const inicios = filas.flatMap((f, i) => (f.etiqueta === 'Identificador' ? [i] : []));
  const leidos = inicios.map((desde, i) => {
    const suyas = filas.slice(desde, inicios[i + 1]);
    const identificador = valor(suyas, 'Identificador') ?? '';
    return { suyas, identificador, objeto: valor(suyas, 'Objeto del contrato') ?? identificador };
  });
  // Es un texto libre: «1», «Lote 2: Miñones» o solo el nombre. Se queda el número si lo llevan todos y no se repite.
  const numeros = leidos.map((l) => /^(?:lote\s*)?0*([1-9]\d{0,2})\b/i.exec(l.identificador)?.[1]);
  const numerados = numeros.every(Boolean) && new Set(numeros).size === numeros.length;
  const repetido = (objeto: string) => leidos.filter((l) => l.objeto === objeto).length > 1;
  return leidos.map(({ suyas, identificador, objeto }, i) => ({
    id: numerados ? numeros[i]! : String(i + 1),
    identificador,
    nombre: (repetido(objeto) && identificador !== objeto ? `${identificador} · ${objeto}` : objeto) || null,
    presupuesto_sin_iva: importe(valor(suyas, 'Presupuesto del contrato sin IVA')),
    valor_estimado: importe(valor(suyas, 'Valor estimado')),
    cpvs: cpvs(suyas),
    criterios: criterios(suyas),
  }));
}

const DESCARGA =
  'https://www.contratacion.euskadi.eus/ac70cPublicidadWar/downloadDokusiREST/descargaFicheroPorIdFichero';
type Clase = LicitacionData['documentos'][number]['clase'];
const CLASES: Record<string, Clase> = {
  'Pliego de cláusulas administrativas particulares': 'pcap',
  'Pliego de bases técnicas': 'ppt',
  // La carátula concreta lo que el pliego deja abierto, y entre los demás están los anexos que hay que rellenar.
  Carátula: 'adicional',
  'Modelo de proposición económica': 'adicional',
  DEUC: 'adicional',
  Otros: 'adicional',
};

function documentos(filas: Fila[]): LicitacionData['documentos'] {
  const todos = filas.flatMap((f, i) => {
    const deLaLicitacion = f.pestana === FICHEROS && f.etiqueta === 'Nombre del fichero';
    const aclaracion = f.pestana === TABLON && f.etiqueta === 'Fichero';
    if (!f.archivo || !(deLaLicitacion || aclaracion)) return [];
    const tipo = filas[i + 1]?.etiqueta === 'Tipo de fichero' ? filas[i + 1]!.valor : '';
    const clase: Clase = (deLaLicitacion && CLASES[tipo]) || 'otro';
    const url = `${DESCARGA}?idFichero=${f.archivo}&R01HNoPortal=true`;
    return [{ clase, nombre: f.valor || tipo || 'Documento', url, hash: null }];
  });
  return todos.filter((d, i) => todos.findIndex((x) => x.url === d.url) === i);
}

function garantias(filas: Fila[]): LicitacionData['garantias'] {
  const de = (tipo: string, cual: string) => {
    const texto = valor(filas, `Garantía ${cual}`) === 'Sí' ? valor(filas, `Importe de la garantía ${cual}`) : null;
    const porcentaje = /^(\d{1,2}(?:[.,]\d+)?) ?%/.exec(texto ?? '')?.[1]?.replace(',', '.');
    return porcentaje ? [{ tipo, porcentaje: Number(porcentaje), importe: null }] : [];
  };
  return [...de('1', 'provisional'), ...de('2', 'definitiva')];
}

function presentacion(filas: Fila[]): LicitacionData['presentacion'] {
  return {
    codigo: valor(filas, 'Pueden presentarse ofertas para') === 'Todos los lotes' ? '2' : null,
    maximo_lotes: entero(valor(filas, 'Nº máximo de lotes')),
    maximo_adjudicables: entero(valor(filas, 'Nº máximo de lotes que pueden adjudicarse a un único licitador')),
    combinacion: null,
  };
}

const RESULTADOS: Record<string, string> = { Adjudicación: '8', Desierto: '3', 'Desistimiento/Renuncia': '4' };
const FORMALIZADO = '9';

function resultados(filas: Fila[], suyos: LoteLeido[], estado: string): LicitacionData['resultados'] {
  const inicios = filas.flatMap((f, i) => (!f.valor && Object.hasOwn(RESULTADOS, f.etiqueta) ? [i] : []));
  return inicios.flatMap((desde, i) => {
    const suyas = filas.slice(desde, inicios[i + 1]);
    const codigo = RESULTADOS[suyas[0]!.etiqueta]!;
    const nombre = valor(suyas, 'Lote');
    const lote = suyos.find((l) => l.identificador === nombre || l.nombre === nombre)?.id ?? null;
    // De un lote que no se reconoce no se sabe cuál es: pasaría por el resultado del contrato entero.
    if (suyos.length && !lote) return [];
    // Con lotes, la ficha no deja claro a cuál se refiere cada recuento de ofertas.
    const ofertas = suyos.length ? null : numero(valor(filas, 'Nº de licitadores presentados'));
    return [
      {
        lote,
        codigo: codigo === '8' && estado === 'RES' ? FORMALIZADO : codigo,
        fecha: dia(valor(suyas, 'Fecha adjudicación')),
        ofertas,
        oferta_min: null,
        oferta_max: null,
        adjudicatario_nif: valor(suyas, 'CIF')?.replace(/\s/g, '') || null,
        adjudicatario_nombre: valor(suyas, 'Razón social'),
        importe_sin_iva: importe(valor(suyas, 'Precio sin IVA')),
        importe_con_iva: importe(valor(suyas, 'Precio con IVA')),
        pyme: null,
        inicio: dia(valor(suyas, 'Fecha inicio plazo')),
      },
    ];
  });
}

/** La licitación con lo que dice su ficha, tal como se descarga. */
export function conFicha(l: LicitacionData, html: string): Result<LicitacionData> {
  const filas = leerFilas(html);
  const de = (pestana: number) => filas.filter((f) => f.pestana === pestana);
  const estado = estadoDeFase(valor(de(INTRODUCCION), 'Estado de la tramitación') ?? '');
  const codigos = cpvs(de(OBJETO));
  if (!estado || !codigos.length) return fail('ficha_invalida', 'La ficha no tiene la forma esperada.');
  const suyos = lotes(de(LOTES));
  const [lugar] = principales(valores(de(OBJETO), 'Código NUTS'));
  const [, nuts = null, sitio = null] = /^([A-Z]{2}[0-9A-Z]{0,3}) - (.+?)(?: \(principal\))?$/i.exec(lugar ?? '') ?? [];
  const limite = valor(de(TABLON), 'Fecha límite de presentación de ofertas o solicitudes de participación');
  const conCriterios = suyos.some((x) => x.criterios.length > 0);
  return ok({
    ...l,
    estado,
    presupuesto_sin_iva: importe(valor(de(ECONOMICOS), 'Presupuesto del contrato sin IVA')) ?? l.presupuesto_sin_iva,
    presupuesto_con_iva: importe(valor(de(ECONOMICOS), 'Presupuesto del contrato con IVA')),
    valor_estimado: importe(valor(de(ECONOMICOS), 'Valor estimado')),
    cpvs: codigos,
    nuts,
    lugar: sitio,
    ...duracion(valor(de(OBJETO), 'Duración del contrato')),
    fecha_limite: diaYHora(limite) ?? l.fecha_limite,
    // Los del contrato son la suma de los de todos los lotes, si los tienen.
    criterios: conCriterios
      ? porLote(suyos.map((x) => ({ lote: x.id, xs: x.criterios })))
      : criterios(de(OBJETO)).map((c) => ({ ...c, lote: null })),
    garantias: garantias(de(ECONOMICOS)),
    documentos: documentos(filas),
    lotes: suyos.map(({ id, nombre, presupuesto_sin_iva, valor_estimado, cpvs: codigosDelLote }) => ({
      id,
      nombre,
      presupuesto_sin_iva,
      valor_estimado,
      cpvs: codigosDelLote,
    })),
    presentacion: presentacion(de(LOTES)),
    resultados: ['ADJ', 'RES'].includes(estado) ? resultados(de(RESOLUCION), suyos, estado) : [],
  });
}
