// Una página del feed de licitaciones de la Comunidad de Madrid: Atom con CODICE, como los de la PLACSP.
import { isoConZonaEspana } from '../../../nucleo/fechas.js';
import { ok, type Result } from '../../../nucleo/result.js';
import { claveOrigen } from '../claves.js';
import { idAtomValido, instanteAtomValido, leerPaginaAtom } from '../placsp/atom.js';
import { mapearEntrada, type LicitacionData } from '../placsp/mapper.js';

export type PaginaMadrid = { altas: LicitacionData[]; errores: number; siguiente: string | null };

// El feed escribe la hora peninsular y le añade «+02:00» todo el año. Se lee solo la hora, así que sigue valiendo si algún
// día publican el desfase bueno.
const HORA = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?\+0[12]:00$/;

function conHoraPeninsular(l: LicitacionData): LicitacionData | null {
  const hora = HORA.exec(l.actualizada_en)?.[1];
  const actualizada_en = hora ? isoConZonaEspana(hora) : null;
  const valida =
    actualizada_en !== null &&
    instanteAtomValido(actualizada_en) &&
    idAtomValido('madrid', l.atom_id) &&
    claveOrigen(l.url)?.startsWith('madrid:');
  return valida ? { ...l, actualizada_en } : null;
}

/** Las licitaciones de la página y cuántas entradas no se han podido leer o identificar. */
export function leerPaginaMadrid(xml: string): Result<PaginaMadrid> {
  const pagina = leerPaginaAtom('madrid', xml);
  if (pagina.error) return pagina;
  const { entradas, siguiente } = pagina.data;
  const altas = entradas.flatMap((e) => {
    const r = mapearEntrada('madrid', e);
    const l = r.data && conHoraPeninsular(r.data);
    return l ? [l] : [];
  });
  return ok({ altas, errores: entradas.length - altas.length, siguiente });
}
