// «Añadir a mano» en Oportunidades: de lo escrito en el formulario a lo que se manda, sin React.
import { instanteLocal } from './formato.js';
import { leerImporte } from './oportunidadesFormato.js';

const CON_ESQUEMA = /^https?:\/\//i;
// «contrataciondelestado.es/wps/…», copiado sin el https://.
const DOMINIO = /^[a-z0-9-]+(\.[a-z0-9-]+)+\//i;

/** Lo que se busca antes de añadirla: { enlace } o { expediente }. */
export function busquedaDeAlta(texto) {
  const t = texto.trim();
  if (CON_ESQUEMA.test(t)) return { enlace: t };
  return DOMINIO.test(t) ? { enlace: `https://${t}` } : { expediente: t };
}

/** Lo que se estaba buscando en la lista, si puede ser un enlace o un expediente: los dos llevan cifras. */
export const textoInicial = (buscado) => (/\d/.test(buscado ?? '') ? buscado.trim() : '');

// «45000.50» y «45.000» usan el mismo punto: solo vale donde separa los miles, para no guardar otra cantidad.
const IMPORTE = /^(\d{1,3}(\.\d{3})+|\d+)(,\d+)?$/;

const OBLIGATORIOS = {
  expediente: 'Escribe el número de expediente.',
  titulo: 'Escribe el título.',
  organo: 'Escribe el órgano.',
};

/** { errores, cuerpo }: con errores ({ campo: texto }) no se manda. */
export function cuerpoDeAlta(f) {
  const errores = {};
  for (const [campo, texto] of Object.entries(OBLIGATORIOS)) if (!f[campo].trim()) errores[campo] = texto;
  const importe = f.importe.replace(/[€\s]/g, '');
  if (importe && !IMPORTE.test(importe)) errores.importe = 'Escribe solo la cifra, por ejemplo 45.000,50.';
  const cpvs = [...new Set(f.cpvs.split(/[\s,;]+/).filter(Boolean))];
  const malo = cpvs.find((c) => !/^\d{8}(-\d)?$/.test(c));
  if (malo) errores.cpvs = `«${malo}» no es un CPV: son ocho cifras.`;
  return {
    errores,
    cuerpo: {
      expediente: f.expediente.trim(),
      titulo: f.titulo.trim(),
      organo: f.organo.trim(),
      enlace: f.enlace.trim() || null,
      fecha_limite: f.fecha_limite || null,
      importe: leerImporte(importe),
      cpvs,
    },
  };
}

/** El formulario con lo que ya se escribió de esa licitación (el detalle de su ficha), para corregirlo. */
export const formularioDe = (f) => ({
  expediente: f.expediente,
  titulo: f.titulo,
  organo: f.organo,
  enlace: f.url ?? '',
  fecha_limite: f.fecha_limite?.slice(0, 16) ?? '',
  importe: f.importe?.toLocaleString('es-ES', { maximumFractionDigits: 2 }) ?? '',
  cpvs: f.cpvs.join(', '),
});

/** ¿Ya ha pasado ese plazo, que está en hora peninsular? */
export const plazoPasado = (plazo, ahora = Date.now()) => (instanteLocal(plazo) ?? Infinity) <= ahora;
