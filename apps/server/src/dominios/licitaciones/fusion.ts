// Una licitación que llega por varias fuentes: qué dato vale de cada una. Función pura; no toca la base.
import { horaLocalEspana } from '../../nucleo/fechas.js';
import { idiomaDelTexto } from '../../nucleo/idioma.js';
import { claveOrigen } from './claves.js';
import { autoridad, FUENTES_RADAR } from './fuentes.js';
import type { LicitacionData } from './placsp/mapper.js';

// Manda la fuente que publica el expediente, dato a dato; lo que ella no trae se completa con las demás. Un dato vacío
// no borra uno conocido. El resultado no depende del orden en que llegaron las fuentes.
export type Baja = { cuando: string; motivo: string | null };
/**
 * Lo último que dijo una fuente. `baja`: la retiró en esa versión o después. `mapper`: la versión del lector con la que
 * se leyeron sus documentos, o null si la fuente no los publica.
 */
export type Version = { l: LicitacionData; baja: Baja | null; mapper: number | null };

const FASES = ['PRE', 'PUB', 'EV', 'ADJ', 'RES'];
const ms = (v: Version) => Date.parse(v.l.actualizada_en);

const manda = (v: Version) => autoridad(v.l.fuente, claveOrigen(v.l.url));

// Si el original está parado desde `parada`, una copia posterior sabe cosas que él ya no puede contar: manda ella. Los
// boletines no relevan a nadie, porque solo traen el anuncio.
function porAutoridad(versiones: Version[], parada: string | null): Version[] {
  const orden = [...versiones].sort(
    (a, b) => manda(a) - manda(b) || FUENTES_RADAR.indexOf(a.l.fuente) - FUENTES_RADAR.indexOf(b.l.fuente),
  );
  const relevo = orden.find((v) => parada !== null && manda(v) === 1 && ms(v) > Date.parse(parada));
  return relevo ? [relevo, ...orden.filter((v) => v !== relevo)] : orden;
}

/** ¿Seguía admitiendo ofertas en ese instante, según ella misma? */
function enPlazo(l: LicitacionData, cuando: string): boolean {
  if (l.estado !== 'PRE' && l.estado !== 'PUB') return false;
  return l.fecha_limite === null || l.fecha_limite > horaLocalEspana(Date.parse(cuando));
}

/** ¿Da por cerrado lo que el original tenía en plazo en ese momento? */
const seAdelanta = (base: Version, { l }: Version) =>
  l.estado !== 'PRE' && l.estado !== 'PUB' && enPlazo(base.l, l.actualizada_en);

// Una copia puede ir por delante del original (la adjudicación o el anuncio llegan antes), pero no cierra ni anula lo que
// el original daba en plazo en ese momento.
function estado(base: Version, copias: Version[]): string {
  let actual = base.l.estado;
  for (const v of copias) {
    const { l } = v;
    if (actual === 'ANUL' || seAdelanta(base, v)) continue;
    if (l.estado === 'ANUL' || (FASES.includes(actual) && FASES.indexOf(l.estado) > FASES.indexOf(actual)))
      actual = l.estado;
  }
  return actual;
}

function retirada(base: Version, copias: Version[]): Baja | null {
  if (base.baja) return base.baja;
  const bajas = copias.flatMap((v) => (v.baja && !enPlazo(base.l, v.baja.cuando) ? [v.baja] : []));
  return bajas.sort((a, b) => Date.parse(b.cuando) - Date.parse(a.cuando))[0] ?? null;
}

// Un boletín posterior a la última versión del expediente puede traer la ampliación del plazo antes que él. Nunca lo
// acorta: sale días después de enviarse y puede repetir un plazo que el expediente ya había ampliado.
function fechaLimite(base: Version, copias: Version[]): string | null {
  const fechas = [base, ...copias].flatMap((v) => v.l.fecha_limite ?? []);
  // Unas plataformas dan las 23:59:59 y otras las 23:59:00: es el mismo plazo, no uno nuevo.
  const minuto = fechas[0]?.slice(0, 16);
  const conocida =
    fechas
      .filter((f) => f.startsWith(minuto!))
      .sort()
      .at(-1) ?? null;
  const boletin = copias.find((v) => v.l.fuente === 'boe' && ms(v) > ms(base))?.l.fecha_limite;
  return conocida && boletin && boletin > conocida ? boletin : conocida;
}

// Los filtros buscan palabras en castellano: si quien manda publica el texto en otra lengua oficial y otra fuente no,
// vale el de esa otra.
function enCastellano<T extends string | null>(propio: T, otros: T[]): T {
  const lengua = (t: T) => (t && idiomaDelTexto(t) !== 'es' ? idiomaDelTexto(t) : null);
  return lengua(propio) === null ? propio : (otros.find((t) => t && lengua(t) === null) ?? propio);
}

function primero<T>(vs: Version[], de: (l: LicitacionData) => T | null | undefined): T | null {
  for (const v of vs) {
    const valor = de(v.l);
    if (valor !== null && valor !== undefined && valor !== '') return valor;
  }
  return null;
}

const primeraLista = <T>(vs: Version[], de: (l: LicitacionData) => T[]): T[] =>
  vs.map((v) => de(v.l)).find((x) => x.length > 0) ?? [];

const sinCeros = (lote: string) => lote.replace(/^0+(?=.)/, '');

/** Los lotes que cita una fuente, lista a lista: un resultado puede nombrar uno que no está entre los lotes. */
const lotesCitados = ({ l }: Version): string[][] => [
  l.lotes.map((x) => x.id),
  ...[l.resultados, l.criterios, l.requisitos].map((xs) => xs.flatMap((x) => (x.lote ? [x.lote] : []))),
];

/**
 * El código con el que se guarda cada lote: «01» y «1» son el mismo, y manda el que ya estaba guardado, porque de él
 * cuelgan los lotes elegidos. Si en una misma lista conviven los dos, son lotes distintos y no se toca ninguno.
 */
function codigosDeLote(vs: Version[], guardados: string[]): (lote: string) => string {
  const listas = [guardados, ...vs.flatMap(lotesCitados)];
  if (listas.some((ids) => new Set(ids.map(sinCeros)).size < new Set(ids).size)) return (lote) => lote;
  const codigos = new Map<string, string>();
  for (const id of listas.flat()) if (!codigos.has(sinCeros(id))) codigos.set(sinCeros(id), id);
  return (lote) => codigos.get(sinCeros(lote)) ?? lote;
}

function conCodigos(v: Version, codigo: (lote: string) => string): Version {
  const { l } = v;
  const de = <T extends { lote?: string | null | undefined }>(x: T): T => (x.lote ? { ...x, lote: codigo(x.lote) } : x);
  return {
    ...v,
    l: {
      ...l,
      lotes: l.lotes.map((x) => ({ ...x, id: codigo(x.id) })),
      criterios: l.criterios.map(de),
      requisitos: l.requisitos.map(de),
      resultados: l.resultados.map(de),
    },
  };
}

type Lote = LicitacionData['lotes'][number];

/** El código en `guia` de cada lote de `suyos`, por su nombre, si en cada lista lo lleva uno solo. */
function mismosLotes(suyos: Lote[], guia: Lote[]): Map<string, string> {
  // Sin espacios ni signos: la copia los cambia, y también las mayúsculas.
  const nombre = (x: Lote) =>
    (x.nombre ?? '')
      .normalize('NFD')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  const unico = (xs: Lote[], n: string) => {
    const iguales = xs.filter((x) => nombre(x) === n);
    return n && iguales.length === 1 ? iguales[0]! : null;
  };
  const parejas = suyos.map((x) => [x.id, unico(suyos, nombre(x)) && unico(guia, nombre(x))?.id] as const);
  return new Map(parejas.flatMap(([id, otro]) => (otro ? [[id, otro]] : [])));
}

// La PLACSP da códigos suyos a los lotes de alguna plataforma que agrega («668887» por «1»). Si dos listas no comparten
// ninguno, son los mismos lotes con otro código: se emparejan por el nombre, y lo que no case se deja fuera porque saldría
// dos veces, también en las adjudicaciones. Hace de guía la lista guardada: de sus códigos cuelgan los lotes elegidos.
function conLosMismosLotes(vs: Version[], guardados: string[]): Version[] {
  const comparten = (xs: string[], ys: string[]) => xs.some((x) => ys.some((y) => sinCeros(x) === sinCeros(y)));
  const ids = (v: Version) => v.l.lotes.map((x) => x.id);
  const conLotes = vs.filter((v) => v.l.lotes.length > 0);
  const guia = conLotes.find((v) => comparten(ids(v), guardados)) ?? conLotes[0];
  return vs.map((v) => {
    if (!guia || !v.l.lotes.length || comparten(ids(v), ids(guia))) return v;
    const codigos = mismosLotes(v.l.lotes, guia.l.lotes);
    const casa = (x: { lote?: string | null | undefined }) => !x.lote || codigos.has(x.lote);
    const { lotes, criterios, requisitos, resultados } = v.l;
    const casados = {
      lotes: lotes.filter((x) => codigos.has(x.id)),
      criterios: criterios.filter(casa),
      requisitos: requisitos.filter(casa),
      resultados: resultados.filter(casa),
    };
    return conCodigos({ ...v, l: { ...v.l, ...casados } }, (lote) => codigos.get(lote) ?? lote);
  });
}

function lotes(vs: Version[]): Lote[] {
  const juntos = new Map<string, Lote>();
  for (const x of vs.flatMap((v) => v.l.lotes)) {
    const ya = juntos.get(x.id);
    juntos.set(
      x.id,
      ya
        ? {
            ...ya,
            nombre: enCastellano(ya.nombre ?? x.nombre, [x.nombre]),
            presupuesto_sin_iva: ya.presupuesto_sin_iva ?? x.presupuesto_sin_iva,
            valor_estimado: ya.valor_estimado ?? x.valor_estimado,
            cpvs: ya.cpvs.length ? ya.cpvs : x.cpvs,
          }
        : x,
    );
  }
  return [...juntos.values()];
}

type Resultado = LicitacionData['resultados'][number];
const nifCompleto = (nif: string | null) => nif !== null && !nif.includes('*');

// Lote a lote, los de quien más manda que tenga alguno: sumarlos contaría dos veces la misma adjudicación en Mercado. Por
// lo mismo no se mezclan los del contrato entero de una fuente con los de cada lote de otra.
function resultados(vs: Version[]): Resultado[] {
  const deLote = (v: Version, lote: string) => v.l.resultados.filter((r) => (r.lote ?? '') === lote);
  const guia = vs.find((v) => v.l.resultados.length > 0);
  if (!guia) return [];
  const entero = guia.l.resultados.some((r) => !r.lote);
  const lotesConResultado = [
    ...new Set([guia, ...(entero ? [] : vs)].flatMap((v) => v.l.resultados.map((r) => r.lote ?? ''))),
  ].filter((lote) => entero || lote !== '');
  return lotesConResultado.flatMap((lote) => {
    const grupos = vs.map((v) => deLote(v, lote)).filter((g) => g.length > 0);
    const [propios = [], ...otros] = grupos;
    const unico = propios.length === 1 ? propios[0]! : null;
    if (!unico || nifCompleto(unico.adjudicatario_nif)) return propios;
    // Alguna plataforma tapa el NIF: vale el completo de otra si solo hay un ganador en las dos.
    const nif = otros.find((g) => g.length === 1 && nifCompleto(g[0]!.adjudicatario_nif))?.[0]?.adjudicatario_nif;
    return nif ? [{ ...unico, adjudicatario_nif: nif }] : propios;
  });
}

// El mismo archivo puede tener otra dirección en la copia: si ya está con esa clase y ese nombre, no se repite.
function documentos(vs: Version[]): LicitacionData['documentos'] {
  type Documento = LicitacionData['documentos'][number];
  const nombre = (d: Documento) => `${d.clase} ${d.nombre.replace(/\s+/g, ' ').trim().toLowerCase()}`;
  return vs.reduce<Documento[]>((juntos, { l }) => {
    const nombres = new Set(juntos.map(nombre));
    const todos = [...juntos, ...l.documentos.filter((d) => !nombres.has(nombre(d)))];
    return todos.filter((d, i) => todos.findIndex((x) => x.url === d.url) === i);
  }, []);
}

// Sin NIF, las licitaciones anteriores de un órgano se encuentran por su nombre, y casi todas son de la PLACSP: vale el que
// le da ella, que a veces añade el cargo o lo escribe de otra forma.
function nombreDeOrgano(vs: Version[], nif: string | null): Pick<LicitacionData['organo'], 'nombre' | 'superior'> {
  const copia = vs.find((v) => v.l.fuente === 'perfiles' || v.l.fuente === 'agregadas');
  if (nif === null && copia) return { nombre: copia.l.organo.nombre, superior: copia.l.organo.superior };
  return { nombre: vs[0]!.l.organo.nombre, superior: primero(vs, (l) => l.organo.superior) };
}

function organo(vs: Version[]): LicitacionData['organo'] {
  const base = { ...vs[0]!.l.organo };
  const nif = primero(vs, (l) => l.organo.nif);
  return {
    ...base,
    ...nombreDeOrgano(vs, nif),
    nif,
    dir3: primero(vs, (l) => l.organo.dir3),
    ciudad: primero(vs, (l) => l.organo.ciudad),
    cp: primero(vs, (l) => l.organo.cp),
    contacto: primero(vs, (l) => l.organo.contacto),
  };
}

/**
 * Junta lo último que dijo cada fuente (una versión por fuente, al menos una). `lotesGuardados`: los códigos de lote con
 * los que la licitación está ya en la base. `parada`: la última vez que se supo algo del original, si no va al día
 * (relevo.ts). El id, el id de origen y la fuente son los de quien más manda; quien guarda pone los de la fila que ya
 * existe.
 */
export function fusionar(versiones: Version[], lotesGuardados: string[] = [], parada: string | null = null): Version {
  const orden = conLosMismosLotes(porAutoridad(versiones, parada), lotesGuardados);
  const codigo = codigosDeLote(orden, lotesGuardados);
  const vs = orden.map((v) => conCodigos(v, codigo));
  const [base, ...copias] = vs as [Version, ...Version[]];
  // Lo escrito a mano solo rellena huecos: no adelanta la fase, ni cambia el título, ni pone un enlace que se vaya a abrir.
  const deFuente = copias.filter((v) => v.l.fuente !== 'manual');
  return {
    baja: retirada(base, copias),
    mapper: vs.find((v) => v.mapper !== null)?.mapper ?? null,
    l: {
      ...base.l,
      actualizada_en: vs.reduce((a, b) => (ms(b) > ms(a) ? b : a)).l.actualizada_en,
      estado: estado(base, deFuente),
      titulo: enCastellano(
        base.l.titulo,
        deFuente.map((v) => v.l.titulo),
      ),
      expediente: primero(vs, (l) => l.expediente) ?? '',
      url: primero([base, ...deFuente], (l) => l.url),
      organo: organo(vs),
      tipo_contrato: primero(vs, (l) => l.tipo_contrato),
      procedimiento: primero(vs, (l) => l.procedimiento),
      presupuesto_sin_iva: primero(vs, (l) => l.presupuesto_sin_iva),
      presupuesto_con_iva: primero(vs, (l) => l.presupuesto_con_iva),
      valor_estimado: primero(vs, (l) => l.valor_estimado),
      cpvs: primeraLista(vs, (l) => l.cpvs),
      nuts: primero(vs, (l) => l.nuts),
      lugar: primero(vs, (l) => l.lugar),
      duracion: primero(vs, (l) => l.duracion),
      periodo: primero(vs, (l) => l.periodo),
      // El primer anuncio: alguna plataforma da la fecha del último.
      publicada_en:
        vs
          .map((v) => v.l.publicada_en)
          .filter((x) => x !== null)
          .sort()[0] ?? null,
      fecha_limite: fechaLimite(base, copias),
      fecha_solicitud: primero(vs, (l) => l.fecha_solicitud),
      criterios: primeraLista(vs, (l) => l.criterios),
      requisitos: primeraLista(vs, (l) => l.requisitos),
      garantias: primeraLista(vs, (l) => l.garantias),
      documentos: documentos(vs),
      lotes: lotes(vs),
      presentacion: vs.find((v) => v.l.presentacion.codigo !== null)?.l.presentacion ?? base.l.presentacion,
      resultados: resultados([base, ...copias.filter((v) => !seAdelanta(base, v))]),
    },
  };
}
