// De dónde salen las licitaciones, en palabras y sin React: el nombre de cada fuente y la procedencia de una licitación.

/** Los dos feeds de la PLACSP: solo ellos tienen histórico e intervalos que recuperar. */
export const FUENTES_PLACSP = {
  perfiles: 'PLACSP (Estado y adheridos)',
  agregadas: 'Plataformas agregadas (CCAA y locales)',
};
export const NOMBRE_FUENTE = { ...FUENTES_PLACSP, boe: 'Boletín Oficial del Estado (BOE)' };

/** El estado de cada fuente: con la ingesta en marcha lo da ella; parada, lo guardado. */
export const fuentesDelEstado = (estado) => estado?.ingesta?.estado?.fuentes ?? estado?.ingesta?.fuentes ?? {};

/** Lo que dice la ficha de su procedencia: [{ texto, enlaces: [{ texto, url }] }]. Vacío si la publica la PLACSP y nadie más. */
export function lineasProcedencia(f) {
  const fuentes = f.procedencia?.length ? f.procedencia : [{ fuente: f.fuente, url: f.url }];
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
  if (f.fuente === 'agregadas')
    lineas.push({ texto: 'Publicada en una plataforma autonómica o local, agregada a la PLACSP.', enlaces: [] });
  if (boe) lineas.push({ texto: 'También la ha anunciado el BOE.', enlaces: [anuncio] });
  return lineas;
}
