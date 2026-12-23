// Por qué una búsqueda de Oportunidades no da nada, en palabras y sin React (GET /revision/por-que-no-sale).
import { COMUNIDADES, euros, fechaCorta } from './formato.js';
import { IDIOMAS, PESTANAS_OPORTUNIDADES, textoOpinion } from './oportunidadesFormato.js';

/** ¿Hay algo que buscar? Al menos dos letras o cifras seguidas de lo que sea, como pide el servidor. */
export const buscable = (texto) => texto.trim().length >= 2 && /[\p{L}\p{N}]/u.test(texto);

const CIERRE = {
  cerrada: (v, ahora) => (v ? `cerró el ${fechaCorta(v, ahora)}` : 'ya no admite ofertas'),
  retirada: (v, ahora) => `su plataforma la retiró el ${fechaCorta(v, ahora)}`,
  sin_plazo: () => 'no publica su plazo, y sin él no entra sola',
};

const comunidad = (nuts) => COMUNIDADES.find(([c]) => nuts?.startsWith(c))?.[1];
const RAZONES = {
  tema: (v) =>
    v
      ? `ni su CPV (${v}) ni su título casan con los CPV y palabras elegidos`
      : 'su título no casa con las palabras elegidas y no publica su CPV',
  importe: (v) =>
    v === null
      ? 'ningún lote de los que encajan entra en los límites de importe'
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
  if (lugar === 'pestana') return `Está en ${nombrePestana(pestana)}.`;
  const cierre = motivos.find((m) => CIERRE[m.codigo]);
  const razones = motivos
    .filter((m) => RAZONES[m.codigo])
    .map((m) => RAZONES[m.codigo](m.valor))
    .join('; ');
  const porQueCerro = cierre && CIERRE[cierre.codigo](cierre.valor, ahora);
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

/** A dónde ir a verla en una lista: una pestaña de Oportunidades o el Pipeline (pestana null). Null si no sale en ninguna. */
export function accionDonde({ lugar, pestana }) {
  if (lugar === 'pipeline') return { texto: 'Ver el Pipeline', pestana: null };
  return lugar === 'pestana' ? { texto: `Ver en ${nombrePestana(pestana)}`, pestana } : null;
}
