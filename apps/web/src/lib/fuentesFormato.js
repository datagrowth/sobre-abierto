// De dónde salen las licitaciones, en palabras y sin React: el nombre de cada fuente y la procedencia de una licitación.

import { fechaCorta, plural } from './formato.js';

/** Los dos feeds de la PLACSP: solo ellos tienen histórico e intervalos que recuperar. */
export const FUENTES_PLACSP = {
  perfiles: 'PLACSP (Estado y adheridos)',
  agregadas: 'Plataformas agregadas (CCAA y locales)',
};
/** Las plataformas que se leen directamente, sin esperar a que la PLACSP las agregue. */
export const FUENTES_DIRECTAS = {
  madrid: 'Portal de contratación de la Comunidad de Madrid',
  cataluna: 'Plataforma de contratación pública de la Generalitat de Catalunya',
  euskadi: 'Contratación pública en Euskadi',
};
export const NOMBRE_FUENTE = { ...FUENTES_PLACSP, ...FUENTES_DIRECTAS, boe: 'Boletín Oficial del Estado (BOE)' };

/** El estado de cada fuente: con la ingesta en marcha lo da ella; parada, lo guardado. */
export const fuentesDelEstado = (estado) => estado?.ingesta?.estado?.fuentes ?? estado?.ingesta?.fuentes ?? {};

/** Lo que falta por leer de cada licitación, que en alguna fuente va aparte de la lista. Null si no falta nada. */
export function textoDetalles(detalles, fuente) {
  const { pendientes = 0, fallidos = 0 } = detalles ?? {};
  const frases =
    fuente === 'euskadi'
      ? [
          pendientes > 0 && `${plural(pendientes, 'ficha', 'fichas')} por leer: se sigue en la próxima vuelta.`,
          fallidos > 0 &&
            `${plural(fallidos, 'ficha no se ha podido', 'fichas no se han podido')} leer: míralas en la plataforma.`,
        ]
      : [
          pendientes > 0 &&
            `${plural(pendientes, 'oportunidad espera', 'oportunidades esperan')} sus pliegos y criterios. Se leen de noche, el horario que admite la plataforma.`,
          fallidos > 0 &&
            `No se han podido leer los de ${plural(fallidos, 'oportunidad', 'oportunidades')}: míralos en su ficha de la plataforma.`,
        ];
  return frases.filter(Boolean).join(' ') || null;
}

const procedenciaDe = (f) => (f.procedencia?.length ? f.procedencia : [{ fuente: f.fuente, url: f.url }]);
const esManual = (p) => p.fuente === 'manual';

/** ¿La añadió una persona y aún no la ha traído ninguna fuente? */
export const soloAMano = (f) => procedenciaDe(f).every(esManual);

/** Lo que dice la ficha de su procedencia: [{ texto, enlaces: [{ texto, url }] }]. Vacío si la publica la PLACSP y nadie más. */
export function lineasProcedencia(f) {
  const todas = procedenciaDe(f);
  if (soloAMano(f))
    return [
      {
        texto: 'Añadida a mano: no ha llegado por ninguna fuente, así que los datos son los que se escribieron.',
        enlaces: [],
      },
    ];
  const lineas = lineasDeFuentes(
    f,
    todas.filter((p) => !esManual(p)),
  );
  return todas.some(esManual)
    ? [...lineas, { texto: 'Se añadió a mano antes de que llegara por su fuente.', enlaces: [] }]
    : lineas;
}

function lineasDeFuentes(f, fuentes) {
  const boe = fuentes.find((p) => p.fuente === 'boe');
  const anuncio = { texto: 'Anuncio en el BOE', url: boe?.url };
  if (boe && fuentes.length === 1)
    return [
      {
        texto: 'De momento solo la ha anunciado el BOE. Los pliegos están en su ficha de la PLACSP.',
        enlaces: [{ texto: 'Ficha en la PLACSP', url: f.url }, anuncio],
      },
    ];
  const lineas = [];
  // Las condiciones de los datos abiertos piden citar la fuente y la fecha de actualización.
  const directa = fuentes.find((p) => FUENTES_DIRECTAS[p.fuente]);
  if (directa) {
    const enPlacsp = fuentes.some((p) => FUENTES_PLACSP[p.fuente]);
    const placsp = enPlacsp ? 'La PLACSP también la recoge.' : 'La PLACSP todavía no la ha recogido.';
    const nombre = FUENTES_DIRECTAS[directa.fuente];
    lineas.push({ texto: `${nombre}, datos del ${fechaCorta(directa.actualizada_en)}. ${placsp}`, enlaces: [] });
  } else if (fuentes[0].fuente === 'agregadas')
    lineas.push({ texto: 'Publicada en una plataforma autonómica o local, agregada a la PLACSP.', enlaces: [] });
  if (boe) lineas.push({ texto: 'También la ha anunciado el BOE.', enlaces: [anuncio] });
  return lineas;
}
