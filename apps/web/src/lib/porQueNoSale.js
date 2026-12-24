// Por qué una búsqueda de Oportunidades no da nada, en palabras y sin React (GET /revision/por-que-no-sale).
import { COMUNIDADES, euros, fechaCorta, plural } from './formato.js';
import { IDIOMAS, PESTANAS_OPORTUNIDADES, textoOpinion } from './oportunidadesFormato.js';

/** ¿Hay algo que buscar? Al menos dos letras o cifras seguidas de lo que sea, como pide el servidor. */
export const buscable = (texto) => texto.trim().length >= 2 && /[\p{L}\p{N}]/u.test(texto);

const CIERRE = {
  cerrada: (v, ahora) => (v ? `cerró el ${fechaCorta(v, ahora)}` : 'ya no admite ofertas'),
  retirada: (v, ahora) => `su plataforma la retiró el ${fechaCorta(v, ahora)}`,
  sin_plazo: (_v, _ahora, lugar) =>
    `no publica su plazo, y sin él no ${lugar === 'oculta' ? 'sale en la lista' : 'entra sola'}`,
};

const CPV_A_LA_VISTA = 3;
function textoCpv(lista) {
  const cpv = lista.split(',');
  if (cpv.length === 1) return `su CPV (${lista})`;
  const resto = cpv.length - CPV_A_LA_VISTA;
  return `sus CPV (${cpv.slice(0, CPV_A_LA_VISTA).join(', ')}${resto > 0 ? ` y ${resto} más` : ''})`;
}

const comunidad = (nuts) => COMUNIDADES.find(([c]) => nuts?.startsWith(c))?.[1];
const RAZONES = {
  tema: (v) =>
    v
      ? `ni ${textoCpv(v)} ni su título casan con los CPV y palabras elegidos`
      : 'su título no casa con las palabras elegidas y no publica su CPV',
  tema_lotes: () => 'ninguno de sus lotes casa con los CPV y palabras elegidos',
  importe: (v, delTema) =>
    v === null
      ? `${delTema ? 'ningún lote de los que encajan' : 'ninguno de sus lotes'} entra en los límites de importe`
      : `su importe (${euros(v)}) se sale de los límites`,
  comunidad: (v) => (comunidad(v) ? `es de ${comunidad(v)}` : 'no dice de qué comunidad es'),
  tipo: (v) => (v ? `es un contrato de tipo «${v}»` : 'no dice de qué tipo de contrato es'),
  palabras: (v) => `lleva «${v}», una de las palabras que descartan`,
  idioma: (v) => `está escrita en ${(IDIOMAS.find((i) => i.key === v)?.label ?? v).toLowerCase()}`,
  opinion: (v) => `la opinión de Hermes es «${textoOpinion(v)}»`,
  valoracion: () => 'no consta que cumpla lo marcado en «Qué puntúa»',
};

const nombrePestana = (clave) => PESTANAS_OPORTUNIDADES.find((p) => p.key === clave)?.label ?? clave;

/** Dónde está una licitación guardada o qué la dejó fuera. Los filtros de la pantalla no son los de Ajustes: lo dice. */
export function explicacion({ lugar, pestana, motivos }, ahora = Date.now()) {
  if (lugar === 'pipeline') return 'Está en el Pipeline.';
  if (lugar === 'presentadas') return 'Está en Presentadas, en el Pipeline.';
  if (lugar === 'pestana') return `Está en ${nombrePestana(pestana)}.`;
  const cierre = motivos.find((m) => CIERRE[m.codigo]);
  const delTema = !motivos.some((m) => m.codigo === 'tema' || m.codigo === 'tema_lotes');
  const razones = motivos
    .filter((m) => RAZONES[m.codigo])
    .map((m) => RAZONES[m.codigo](m.valor, delTema))
    .join('; ');
  const porQueCerro = cierre && CIERRE[cierre.codigo](cierre.valor, ahora, lugar);
  if (lugar === 'oculta')
    return cierre
      ? `Estaba en ${nombrePestana(pestana)}, pero ${porQueCerro}.`
      : `Está en ${nombrePestana(pestana)}, pero la esconden los filtros de esta pantalla: ${razones}.`;
  if (cierre)
    return `La tenemos, pero ${porQueCerro}.${razones ? ` Además, los filtros de Ajustes la dejan fuera: ${razones}.` : ''}`;
  return razones
    ? `La tenemos, pero los filtros de Ajustes la dejan fuera: ${razones}.`
    : 'La tenemos y cumple los filtros de Ajustes: entrará sola en la próxima vuelta de la ingesta.';
}

/** Lo que resume una búsqueda sin resultados. */
export function titular(texto, total) {
  if (!total) return `No hay ninguna licitación guardada con «${texto}»`;
  return `«${texto}» no sale aquí, pero ${total === 1 ? 'la tenemos guardada' : `hay ${plural(total, 'guardada')}`}`;
}

/** A dónde ir a verla en una lista: una pestaña de Oportunidades (pestana) u otra página (ruta). Null si no sale en ninguna. */
export function accionDonde({ lugar, pestana }) {
  if (lugar === 'pipeline') return { texto: 'Ver el Pipeline', ruta: ['pipeline'] };
  if (lugar === 'presentadas') return { texto: 'Ver Presentadas', ruta: ['pipeline', 'presentadas'] };
  return lugar === 'pestana' ? { texto: `Ver en ${nombrePestana(pestana)}`, pestana } : null;
}
