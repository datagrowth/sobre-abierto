// Anuncios y fichas inventados, con la forma de los de la API y la web de contratación de Euskadi.
export const enlace = (n: number) =>
  `https://www.contratacion.euskadi.eus/webkpe00-kpeperfi/es/contenidos/anuncio_contratacion/expjaso${n}/es_doc/index.html`;

const base = (n: number) => ({
  id: n,
  code: `SER-${n}/2026`,
  object: `Servicio de datos ${n}`,
  firstPublicationDate: '2026-12-10',
  lastPublicationDate: '2026-12-20',
  contractingAuthority: { id: 1, name: 'Ayuntamiento de Ejemplo', identificationNumber: 'P0000004B' },
  entity: { id: 1, name: 'Ayuntamiento de Ejemplo', org: { id: 1, name: 'Alcaldía ' } },
  contractType: { id: 2, name: 'Servicios' },
  contractProcedureType: { id: 15, name: 'Abierto Simplificado' },
  contractProcedureStatus: { id: 3, name: 'Abierto / Plazo de presentación' },
  deadlineDate: '2027-01-15',
  budgetWithoutVAT: 38_235.96,
  mainEntityOfPage: enlace(n) as string | undefined,
});
export type Anuncio = ReturnType<typeof base>;
export const anuncio = (n: number, cambios: Partial<Anuncio> = {}): Anuncio => ({ ...base(n), ...cambios });

/** Una celda con su valor. `archivo`: el número del que enlaza. */
export const fila = (etiqueta: string, valor: string, archivo?: number) => `<div class="row">
  <div class="col-xs-12 col-sm-4 col-md-4">${etiqueta}</div>
  <div class="col-xs-6 col-md-8">${archivo ? `<a onclick="descargarFichero('${archivo}')"><i>${valor}</i></a>` : `<p>${valor}</p>`}</div>
</div>`;
export const titulo = (t: string) =>
  `<div class="row pl-0"><div class="col-xs-12 col-sm-12 col-md-12">${t}</div></div>`;
export const suelta = (t: string) => `<div class="row"><div class="col-xs-6 col-md-8">${t}</div></div>`;

export const PLIEGOS = [
  [
    fila('Nombre del fichero', 'PCAP.pdf', 11),
    fila('Tipo de fichero', 'Pliego de cl&aacute;usulas administrativas particulares'),
  ],
  [fila('Nombre del fichero', 'PPT.pdf', 12), fila('Tipo de fichero', 'Pliego de bases t&eacute;cnicas')],
].flat();

type Partes = {
  estado?: string;
  limite?: string;
  objeto?: string[];
  economicos?: string[];
  ficheros?: string[];
  lotes?: string[][];
  resolucion?: string[];
};

export function ficha(p: Partes = {}): string {
  const pestanas: Record<number, string[]> = {
    1: [
      fila('Expediente', 'SER-1/2026'),
      fila('Estado de la tramitaci&oacute;n', p.estado ?? 'Abierto / Plazo de presentación'),
    ],
    2: [fila('Nombre y Apellidos', 'Persona A'), fila('Email', 'persona.a@example.org')],
    3: p.objeto ?? [
      fila('CPV', '72310000-1 - Servicios de tratamiento de datos (Principal)'),
      fila('C&oacute;digo NUTS', 'ES213 - Bizkaia (Principal)'),
      fila('Duraci&oacute;n del contrato', '2 A&ntilde;os'),
    ],
    4: p.economicos ?? [
      fila('Valor estimado', '90.000'),
      fila('Presupuesto del contrato sin IVA', '38.235,9637'),
      fila('Presupuesto del contrato con IVA', '46.265,52'),
    ],
    5: p.ficheros ?? PLIEGOS,
    6: p.lotes
      ? [fila('Pueden presentarse ofertas para', 'Todos los lotes'), ...p.lotes.flat()]
      : [suelta('No existe informaci&oacute;n de lotes')],
    7: [
      fila(
        'Fecha l&iacute;mite de presentaci&oacute;n de ofertas o solicitudes de participaci&oacute;n',
        p.limite ?? '15/01/2027 13:00',
      ),
      fila('Fichero', 'Consulta 1.pdf', 21),
    ],
    9: p.resolucion ?? [suelta('No existe informaci&oacute;n de resoluci&oacute;n')],
  };
  const cuerpo = Object.entries(pestanas).map(([n, filas]) => `<div id="tabs-${n}">\n${filas.join('\n')}\n</div>`);
  return `<html><body><div class="cabecera">Contratación</div>${cuerpo.join('\n')}</body></html>`;
}
