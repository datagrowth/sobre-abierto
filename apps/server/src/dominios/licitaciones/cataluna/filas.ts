// Las filas de los datos abiertos de Cataluña → licitaciones. Funciones puras; no tocan la base ni la red.
import { z } from 'zod';
import { horaLocalEspana, isoConZonaEspana } from '../../../nucleo/fechas.js';
import { fail, ok, type Result } from '../../../nucleo/result.js';
import { claveOrigen } from '../claves.js';
import { esquemaLicitacion, type LicitacionData } from '../placsp/mapper.js';

// Hay una fila por lote, o una sola si el contrato no tiene lotes: todas las de un expediente comparten el UUID con el
// que empieza `id_intern`, que es también el de su ficha. Los códigos son los que la PLACSP da a estas mismas
// licitaciones cuando las agrega, para que al juntarlas no cambie nada por el formato.
const Texto = z.string().optional();
/** Cuándo se publicó cada fase. */
export const FECHAS_PUBLICACION = [
  'data_publicacio_futura',
  'data_publicacio_previ',
  'data_publicacio_anunci',
  'data_publicacio_avaluacio',
  'data_publicacio_adjudicacio',
  'data_publicacio_formalitzacio',
  'data_publicacio_anul',
] as const;
const Fila = z.object({
  id_intern: z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?:_\d+)?$/),
  enllac_publicacio: z.object({ url: z.string() }),
  codi_expedient: Texto,
  denominacio: Texto,
  objecte_contracte: Texto,
  nom_organ: Texto,
  nom_ambit: Texto,
  codi_dir3: Texto,
  tipus_contracte: Texto,
  procediment: Texto,
  racionalitzacio_contractacio: Texto,
  fase_publicacio: z.string(),
  resultat: Texto,
  termini_presentacio_ofertes: Texto,
  ...(Object.fromEntries(FECHAS_PUBLICACION.map((c) => [c, Texto])) as Record<
    (typeof FECHAS_PUBLICACION)[number],
    typeof Texto
  >),
  data_adjudicacio_contracte: Texto,
  numero_lot: Texto,
  descripcio_lot: Texto,
  codi_cpv: Texto,
  codi_nuts: Texto,
  lloc_execucio: Texto,
  durada_contracte: Texto,
  pressupost_licitacio_sense: Texto,
  pressupost_licitacio_sense_1: Texto,
  pressupost_licitacio_amb_1: Texto,
  valor_estimat_contracte: Texto,
  valor_estimat_expedient: Texto,
  ofertes_rebudes: Texto,
  identificacio_adjudicatari: Texto,
  denominacio_adjudicatari: Texto,
  import_adjudicacio_sense: Texto,
  import_adjudicacio_amb_iva: Texto,
  tipus_empresa: Texto,
  url_json_licitacio: z.object({ url: z.string() }).optional(),
});
export type Fila = z.infer<typeof Fila>;

/** Lo único que se pide: el conjunto trae además enlaces y datos que no se usan. */
export const CAMPOS = Object.keys(Fila.shape);

const FASES: Record<string, string> = {
  'Alerta futura': 'PRE',
  'Anunci previ': 'PRE',
  'Anunci de licitació': 'PUB',
  'Expedient en avaluació': 'EV',
  Adjudicació: 'ADJ',
  Formalització: 'RES',
  Execució: 'RES',
  'Anul·lació': 'ANUL',
};
const ORDEN = ['PRE', 'PUB', 'EV', 'ADJ', 'RES'];

const TIPOS: Record<string, string> = {
  Subministraments: '1',
  Serveis: '2',
  // Los servicios sociales, educativos y culturales. La PLACSP los deja en «Otros» y un filtro por servicios los pierde.
  'Contracte de serveis especials (annex IV)': '2',
  Obres: '3',
  'Administratiu especial': '7',
  "Privat d'Administració Pública": '8',
  'Concessió de serveis': '22',
  'Concessió de serveis especials (annex IV)': '22',
  "Concessió d'obres": '32',
  'Col·laboració Públic-Privat': '40',
};
const PROCEDIMIENTOS: Record<string, string> = {
  Obert: '1',
  Restringit: '2',
  'Negociat sense publicitat': '3',
  'Negociat amb publicitat': '4',
  'Diàleg competitiu': '5',
  'Contracte menor': '6',
  'Concurs de projectes': '8',
  'Obert simplificat': '9',
  'Obert simplificat abreujat': '9',
  'Associació per a la innovació': '10',
  'Licitació amb negociació': '13',
  'Altres procediments segons instruccions internes': '100',
};
// Un contrato derivado solo es para quien ya está en el acuerdo marco o en el sistema dinámico.
const DERIVADOS: Record<string, string> = {
  'Contracte basat en acord marc': '7',
  "Específic de Sistema Dinàmic d'adquisició": '12',
};
const OTROS = '999';
const SIN_ADJUDICAR: Record<string, string> = { Desert: '3', Desistiment: '4', Renúncia: '5' };
const RESULTADOS: Record<string, string> = { ...SIN_ADJUDICAR, Adjudicació: '8', Formalització: '9' };

const SEPARADOR = '||';
const texto = (v: string | undefined) => v?.replace(/\s+/g, ' ').trim() || null;
const partes = (v: string | undefined) => (v ?? '').split(SEPARADOR).map((x) => x.trim());
const unicos = <T>(xs: T[]) => [...new Set(xs)];
const dia = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const hora = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(v) ? v.slice(0, 19) : null);
const ultima = (vs: (string | undefined)[]) =>
  vs
    .map(hora)
    .filter((x) => x !== null)
    .sort()
    .at(-1) ?? null;
const codigo = (tabla: Record<string, string>, v: string | undefined) =>
  v ? (Object.hasOwn(tabla, v) ? tabla[v]! : OTROS) : null;

/** Un importe a cero es la forma de esta fuente de no darlo. */
function importe(v: string | undefined): number | null {
  const n = Number(v || Number.NaN);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** El código NUTS, o la parte que comparten si el contrato se ejecuta en varios. */
function nuts(filas: Fila[]): string | null {
  const codigos = unicos(filas.flatMap((f) => partes(f.codi_nuts))).filter((c) => /^[A-Z]{2}[0-9A-Z]{0,3}$/.test(c));
  let comun = codigos[0] ?? '';
  while (codigos.some((c) => !c.startsWith(comun))) comun = comun.slice(0, -1);
  return comun.length >= 2 ? comun : null;
}

/** Los CPV sin su dígito de control; el primero es el principal. */
const cpvs = (filas: Fila[]) =>
  unicos(filas.flatMap((f) => partes(f.codi_cpv)).map((c) => c.slice(0, 8))).filter((c) => /^\d{8}$/.test(c));

const fechaEspanola = (v: string) => v.split('/').reverse().join('-');

// «2 anys 3 mesos» o «01/01/2027 a 31/12/2027».
function duracion(durada: string | null): Pick<LicitacionData, 'duracion' | 'periodo'> {
  const fechas = /^(\d{2}\/\d{2}\/\d{4}) a (\d{2}\/\d{2}\/\d{4})$/.exec(durada ?? '');
  if (fechas) return { duracion: null, periodo: { inicio: fechaEspanola(fechas[1]!), fin: fechaEspanola(fechas[2]!) } };
  const cuanto: Record<string, number> = {};
  for (const [, n, unidad] of (durada ?? '').matchAll(/(\d+) (any|mes|dia|die)/g))
    cuanto[unidad === 'die' ? 'dia' : unidad!] = Number(n);
  const { any = 0, mes = 0, dia: dias = 0 } = cuanto;
  if (dias) return { duracion: { valor: any * 365 + mes * 30 + dias, unidad: 'DAY' }, periodo: null };
  if (mes) return { duracion: { valor: any * 12 + mes, unidad: 'MON' }, periodo: null };
  return { duracion: any ? { valor: any, unidad: 'ANN' } : null, periodo: null };
}

/** El código DIR3 del órgano, si es uno: hay fichas con un número de relleno. */
const dir3 = (v: string | undefined) => (v && /^[A-Z][A-Z0-9]\d{7}$/.test(v) && !v.endsWith('9999999') ? v : null);

/** Sin adjudicar o anulado: ese lote ya no cuenta para saber en qué punto está el expediente. */
const cerrado = (f: Fila) => FASES[f.fase_publicacio] === 'ANUL' || Object.hasOwn(SIN_ADJUDICAR, f.resultat ?? '');

// Los lotes pueden ir en fases distintas: mientras se pueda presentar oferta a uno, el expediente está en plazo.
function estado(filas: Fila[], ahora: string): string {
  const activas = filas.filter((f) => !cerrado(f));
  if (!activas.length) return filas.some((f) => f.resultat) ? 'RES' : 'ANUL';
  const fase = (f: Fila) => FASES[f.fase_publicacio]!;
  const abiertas = activas.filter((f) => {
    const plazo = hora(f.termini_presentacio_ofertes);
    return ['PRE', 'PUB'].includes(fase(f)) && (plazo === null || plazo > ahora);
  });
  const cuentan = abiertas.length ? abiertas : activas;
  return cuentan.map(fase).reduce((a, b) => (ORDEN.indexOf(b) > ORDEN.indexOf(a) ? b : a));
}

// Con varios adjudicatarios, cada campo los trae seguidos. Si los importes no van uno a uno, no se reparten.
function resultados(f: Fila): LicitacionData['resultados'] {
  if (!f.resultat) return [];
  const nombres = partes(f.denominacio_adjudicatari);
  const deCadaUno = <T>(v: string | undefined, leer: (x: string) => T): (T | null)[] => {
    const xs = partes(v);
    return nombres.map((_, i) => (xs.length === nombres.length ? leer(xs[i]!) : null));
  };
  const nifs = deCadaUno(f.identificacio_adjudicatari, (x) => x.replace(/\s/g, '') || null);
  const sinIva = deCadaUno(f.import_adjudicacio_sense, importe);
  const conIva = deCadaUno(f.import_adjudicacio_amb_iva, importe);
  const pymes = deCadaUno(f.tipus_empresa, (x) => (x === 'PIME' ? true : x === 'No PIME' ? false : null));
  const ofertas = Number(f.ofertes_rebudes || Number.NaN);
  return nombres.map((nombre, i) => ({
    lote: texto(f.numero_lot),
    codigo: codigo(RESULTADOS, f.resultat),
    fecha: dia(f.data_adjudicacio_contracte) ?? (cerrado(f) ? dia(f.data_publicacio_anul) : null),
    ofertas: Number.isFinite(ofertas) && ofertas >= 0 ? ofertas : null,
    oferta_min: null,
    oferta_max: null,
    adjudicatario_nif: nifs[i]!,
    adjudicatario_nombre: nombre || null,
    importe_sin_iva: sinIva[i]!,
    importe_con_iva: conIva[i]!,
    pyme: pymes[i]!,
    inicio: null,
  }));
}

/** Un dato que se da por lote, solo si es el mismo en todos. */
function comun(filas: Fila[], de: (f: Fila) => string | null): string | null {
  const valores = unicos(filas.map(de));
  return valores.length === 1 ? valores[0]! : null;
}

/** El UUID en base 36: los ids admiten 30 caracteres y acaban en el nombre de la carpeta. */
const idDe = (uuid: string) => `c-${BigInt(`0x${uuid.replaceAll('-', '')}`).toString(36)}`;

function construir(uuid: string, todas: Fila[], ahora: string, carga: string): unknown {
  // El anuncio previo se queda en una fila suelta cuando después se publican los lotes.
  const conLote = todas.filter((f) => f.numero_lot);
  const filas = conLote.length ? conLote : todas;
  const f = filas[0]!;
  const publicada = ultima(filas.flatMap((x) => FECHAS_PUBLICACION.map((c) => x[c])));
  return {
    id: idDe(uuid),
    atom_id: uuid,
    fuente: 'cataluna',
    expediente: texto(f.codi_expedient) ?? '',
    // El objeto, que es lo que la PLACSP toma como título: la denominación suele ser más corta, o solo un código.
    titulo: texto(f.objecte_contracte) ?? texto(f.denominacio) ?? '(sin título)',
    url: f.enllac_publicacio.url,
    estado: estado(filas, ahora),
    actualizada_en: (publicada && isoConZonaEspana(publicada)) ?? carga,
    organo: {
      nombre: texto(f.nom_organ) ?? 'Órgano sin nombre',
      nif: null,
      dir3: dir3(f.codi_dir3),
      ciudad: null,
      superior: texto(f.nom_ambit),
    },
    tipo_contrato: codigo(TIPOS, f.tipus_contracte),
    procedimiento: DERIVADOS[f.racionalitzacio_contractacio ?? ''] ?? codigo(PROCEDIMIENTOS, f.procediment),
    presupuesto_sin_iva: importe(f.pressupost_licitacio_sense_1),
    presupuesto_con_iva: importe(f.pressupost_licitacio_amb_1),
    valor_estimado: importe(f.valor_estimat_expedient),
    cpvs: cpvs(filas),
    nuts: nuts(filas),
    lugar: comun(filas, (x) => texto(x.lloc_execucio)),
    ...duracion(comun(filas, (x) => texto(x.durada_contracte))),
    publicada_en: dia(f.data_publicacio_anunci),
    fecha_limite: ultima(filas.map((x) => x.termini_presentacio_ofertes)),
    fecha_solicitud: null,
    criterios: [],
    requisitos: [],
    garantias: [],
    documentos: [],
    lotes: conLote.map((x) => ({
      id: texto(x.numero_lot)!,
      nombre: texto(x.descripcio_lot),
      presupuesto_sin_iva: importe(x.pressupost_licitacio_sense),
      valor_estimado: importe(x.valor_estimat_contracte),
      cpvs: cpvs([x]),
    })),
    presentacion: { codigo: null, maximo_lotes: null, maximo_adjudicables: null, combinacion: null },
    resultados: filas.flatMap(resultados),
  };
}

const uuidDe = (f: Fila) => f.id_intern.slice(0, 36);

/** Las filas que se entienden, por expediente, y cuántas no. */
export function agrupar(filas: unknown[]): { expedientes: Map<string, Fila[]>; ilegibles: number } {
  const expedientes = new Map<string, Fila[]>();
  let ilegibles = 0;
  for (const cruda of filas) {
    const fila = Fila.safeParse(cruda);
    const clave = fila.success ? claveOrigen(fila.data.enllac_publicacio.url) : null;
    if (
      !fila.success ||
      !Object.hasOwn(FASES, fila.data.fase_publicacio) ||
      clave !== `cataluna:${uuidDe(fila.data)}`
    ) {
      ilegibles += 1;
      continue;
    }
    const uuid = uuidDe(fila.data);
    expedientes.set(uuid, [...(expedientes.get(uuid) ?? []), fila.data]);
  }
  return { expedientes, ilegibles };
}

/**
 * ¿Puede tener más filas que estas? Las de sus otros lotes, o las que se añaden a un anuncio previo cuando sale la
 * licitación: al pedir solo lo que ha cambiado llegan unas y otras no.
 */
export const puedenFaltarFilas = (filas: Fila[]): boolean =>
  filas.some((f) => Boolean(f.numero_lot) || FASES[f.fase_publicacio] === 'PRE');

/** Un expediente con todas sus filas. `carga`: cuándo se publicaron estos datos, en ISO. */
export function leerExpediente(uuid: string, filas: Fila[], ahora: number, carga: string): Result<LicitacionData> {
  // El orden de los lotes no puede depender del de la respuesta: haría pasar por nuevo lo que no ha cambiado.
  const enOrden = [...filas].sort((a, b) => a.id_intern.localeCompare(b.id_intern, 'es', { numeric: true }));
  const r = esquemaLicitacion.safeParse(construir(uuid, enOrden, horaLocalEspana(ahora), carga));
  return r.success ? ok(r.data) : fail('entrada_invalida', z.prettifyError(r.error).slice(0, 500));
}
