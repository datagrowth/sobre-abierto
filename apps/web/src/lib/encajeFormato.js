// El encaje 0-100 de una licitación para la web: el número nunca va solo, siempre
// con su desglose en puntos. Sin React, con tests.

/** «Encaje 82», «Encaje 20 · no elegible»; null si no hay número (faltan datos). */
export function textoEncaje(e) {
  if (!e || e.valor === null || e.valor === undefined) return null;
  return e.elegible ? `Encaje ${e.valor}` : `Encaje ${e.valor} · ${e.etiqueta ?? 'no elegible'}`;
}

// Lo que se ve lleva un decimal como mucho. En décimas de punto, que son enteros, el total suma justo lo que se lee en las filas.
const maximo = (c) => Math.round(c.peso * 100);
const decimas = (c) => Math.round((maximo(c) * c.valor) / 10);
const enPuntos = (d) => (d / 10).toLocaleString('es-ES', { maximumFractionDigits: 1 });
const puntosDe = (c) => `${enPuntos(decimas(c))} de ${maximo(c)}`;
const suma = (lista, de) => lista.reduce((s, x) => s + de(x), 0);
const conDatos = (e) => e.componentes.filter((c) => c.valor !== null);

const ELEGIBILIDAD = { verde: { texto: 'Cumple', tono: 'ok' }, ambar: { texto: 'Por confirmar', tono: 'riesgo' } };

/** Las filas del desglose: la elegibilidad, que no puntúa, y cada criterio con sus puntos sobre el máximo o «sin datos». */
export function filasEncaje(e) {
  if (!e) return [];
  const elegibilidad = {
    clave: 'elegibilidad',
    etiqueta: 'Elegibilidad',
    valor: null,
    puntos: null,
    chip: e.elegible
      ? (ELEGIBILIDAD[e.semaforo?.color] ?? ELEGIBILIDAD.ambar)
      : { texto: `Tope ${e.tope}`, tono: 'impide' },
    detalle: e.semaforo?.motivo ?? null,
    de_hermes: false,
  };
  return [
    elegibilidad,
    ...e.componentes.map((c) => ({
      ...c,
      puntos: c.valor === null ? null : puntosDe(c),
      chip: c.valor === null ? { texto: 'Sin datos', tono: 'neutro' } : null,
    })),
  ];
}

/** «59,6 de 85 → 70»: los puntos conseguidos, los que se podían conseguir y el encaje. Null sin ningún dato. */
export function totalEncaje(e) {
  if (!e || e.valor === null) return null;
  return `${sobreMaximo(e)} → ${e.valor}`;
}
const sobreMaximo = (e) => `${enPuntos(suma(conDatos(e), decimas))} de ${suma(conDatos(e), maximo)}`;

// El encaje antes del tope. Si el tope no ha recortado es el del servidor: recalcularlo podría dar uno más o uno menos.
function sinTope(e) {
  if (e.elegible || e.valor < e.tope) return e.valor;
  const exactos = suma(conDatos(e), (c) => maximo(c) * c.valor);
  return Math.max(e.tope, Math.round(exactos / suma(conDatos(e), maximo)));
}
const recortado = (e) => sinTope(e) > e.valor;

/** Por qué el total da ese encaje: los criterios que no cuentan, el redondeo y el tope. */
export function pieEncaje(e) {
  if (!e) return [];
  if (e.valor === null) return ['Todavía no hay datos de ningún criterio.'];
  const max = suma(conDatos(e), maximo);
  const puntos = sinTope(e);
  const faltan = e.componentes.filter((c) => c.valor === null).map((c) => c.etiqueta);
  const nombres = new Intl.ListFormat('es', { type: 'conjunction' }).format(faltan);
  const frases = faltan.length
    ? [
        `${nombres} ${faltan.length === 1 ? 'no tiene datos y no cuenta' : 'no tienen datos y no cuentan'}: el máximo baja de 100 a ${max}. ` +
          `El encaje es lo conseguido sobre ese máximo: ${sobreMaximo(e)} equivale a ${puntos} de 100.`,
      ]
    : [];
  if (!faltan.length && !recortado(e)) frases.push('El encaje es la suma de los puntos, redondeada.');
  // Las filas se redondean y su suma puede caer al otro lado: que nadie eche la cuenta y crea que está mal.
  if (Math.round((suma(conDatos(e), decimas) * 10) / max) !== puntos)
    frases.push(`Cada fila se redondea a un decimal: con los puntos exactos sale ${puntos}.`);
  if (!e.elegible)
    frases.push(
      recortado(e)
        ? `Los puntos darían ${puntos}, pero hay un excluyente que no cumplimos y el encaje se queda en ${e.valor}.`
        : `Hay un excluyente que no cumplimos: aunque sumara más, el encaje no pasaría de ${e.tope}.`,
    );
  return frases;
}

/** El desglose en una línea, para el título de la celda de la lista: «Tema y opinión de Hermes 21 de 30 · Economía sin datos · … · Total …». */
export function resumenEncaje(e) {
  if (!e) return '';
  const criterios = e.componentes.map((c) => `${c.etiqueta} ${c.valor === null ? 'sin datos' : puntosDe(c)}`);
  const total = totalEncaje(e);
  return [...criterios, total && `Total ${total}${recortado(e) ? ', por un excluyente' : ''}`]
    .filter(Boolean)
    .join(' · ');
}
