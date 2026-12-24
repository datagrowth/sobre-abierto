// Oportunidades, sin React y con tests: las pestañas, los filtros del prefiltro a la
// vista (empiezan con los de Ajustes › Fuentes y filtros y se afinan sin tocarlos) y la consulta
// de GET /revision que salen de ellos.
import { euros, instanteLocal, plural } from './formato.js';

// Mientras nadie guarde los suyos, el prefiltro usa los de ejemplo (prefiltro.ts, FILTROS_INICIALES).
export const AJUSTA_TUS_CPV = 'Ajusta tus CPV: estos filtros son un ejemplo para una consultora de datos y tecnología.';

export const PESTANAS_OPORTUNIDADES = [
  { key: 'por_revisar', label: 'Por revisar' },
  { key: 'sin_cribar', label: 'Sin cribar' },
  { key: 'errores', label: 'Errores' },
  { key: 'descartadas', label: 'Descartadas' },
  // Sin número: sus cuentas no salen de /revision sino de /desiertas.
  { key: 'desiertas', label: 'Desiertas' },
];
export const PESTANA_INICIAL = 'por_revisar';

export const OPINIONES = [
  { key: 'interesa', label: 'Interesa' },
  { key: 'revisar', label: 'Revisar' },
  { key: 'descartar', label: 'Descarta' },
];
export const TIPOS_CONTRATO = [
  { key: '2', label: 'Servicios' },
  { key: '1', label: 'Suministros' },
  { key: '3', label: 'Obras' },
];
// Lo que puntúa el contrato (valoracion.ts): «Sin memoria técnica» incluye también las de solo precio.
export const VALORACIONES = [
  { key: 'solo_precio', label: 'Solo precio' },
  { key: 'sin_memoria', label: 'Sin memoria técnica (incluye solo precio)' },
];
export const IDIOMAS = [
  { key: 'ca', label: 'Catalán' },
  { key: 'eu', label: 'Euskera' },
  { key: 'gl', label: 'Gallego' },
];

/** Los filtros a la vista con los del prefiltro (GET /filtros) de partida; sin prefiltro, sin filtros. */
export function filtrosIniciales(prefiltro) {
  return {
    opinion: OPINIONES.map((o) => o.key),
    comunidades: [],
    importe_min: prefiltro?.importe_min ?? null,
    importe_max: prefiltro?.importe_max ?? null,
    cpv: prefiltro?.cpv_prefijos ?? [],
    palabras: prefiltro?.palabras ?? [],
    excluir: prefiltro?.excluir_palabras ?? [],
    tipos: prefiltro?.tipos_contrato ?? [],
    idiomas: prefiltro?.excluir_idiomas ?? [],
    valoracion: [],
  };
}

/** «15.000 €», «15000» o «15.000,50» → 15000 (o 15000.5); vacío o no numérico, null. */
export function leerImporte(texto) {
  const limpio = String(texto ?? '')
    .replace(/[€\s]/g, '')
    .replace(/\./g, '')
    .replace(',', '.');
  if (!limpio) return null;
  const n = Number(limpio);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Un importe para el campo: «15.000 €», o vacío. */
export const textoImporte = (n) => (n === null || n === undefined ? '' : euros(n));

/**
 * La consulta de GET /revision: solo lo que filtra (las listas vacías y lo nulo no se mandan). La
 * opinión solo cuenta en «Por revisar». Sin comunidades marcadas, todas. `orden`: el que elige una persona
 * ({ clave, sentido }); sin él decide el servidor.
 */
export function consultaRevision({
  pestana = PESTANA_INICIAL,
  texto = '',
  pliegos = false,
  filtros,
  orden = null,
  pagina = 1,
  limite = 50,
}) {
  const q = new URLSearchParams({ pestana, pagina: String(pagina), limite: String(limite) });
  if (texto.trim()) q.set('texto', texto.trim());
  if (texto.trim() && pliegos) q.set('pliegos', '1');
  const f = filtros ?? filtrosIniciales(null);
  if (pestana === 'por_revisar' && f.opinion.length < OPINIONES.length) q.set('opinion', f.opinion.join(','));
  if (f.comunidades?.length) q.set('comunidad', f.comunidades.join(','));
  if (f.importe_min !== null) q.set('importe_min', String(f.importe_min));
  if (f.importe_max !== null) q.set('importe_max', String(f.importe_max));
  for (const k of ['cpv', 'palabras', 'excluir', 'tipos', 'idiomas']) if (f[k].length) q.set(k, f[k].join(','));
  // Los filtros guardados en una sesión anterior no la traen.
  if (f.valoracion?.length) q.set('valoracion', f.valoracion.join(','));
  if (orden) q.set('orden', `${orden.clave}.${orden.sentido}`);
  return q.toString();
}

/**
 * La misma búsqueda para preguntar por qué no sale. La lista solo manda la opinión en «Por revisar»; aquí va siempre, o
 * se diría que está en esa pestaña cuando allí tampoco se ve.
 */
export function consultaPorQueNoSale(busqueda) {
  const q = new URLSearchParams(consultaRevision(busqueda));
  const { opinion } = busqueda.filtros;
  if (opinion.length < OPINIONES.length) q.set('opinion', opinion.join(','));
  return q.toString();
}

/**
 * La consulta de GET /desiertas: los filtros de Oportunidades que valen para algo ya resuelto. No llevan ni la
 * pestaña, ni la opinión de Hermes, ni qué puntúa, ni la búsqueda en los pliegos; sí la temática mínima y cómo va el contacto.
 */
export function consultaDesiertas({ texto = '', filtros, orden = null, pagina = 1, limite = 50 }) {
  const q = new URLSearchParams({ pagina: String(pagina), limite: String(limite) });
  if (texto.trim()) q.set('texto', texto.trim());
  const f = filtros ?? filtrosIniciales(null);
  if (f.comunidades?.length) q.set('comunidad', f.comunidades.join(','));
  if (f.importe_min !== null) q.set('importe_min', String(f.importe_min));
  if (f.importe_max !== null) q.set('importe_max', String(f.importe_max));
  for (const k of ['cpv', 'palabras', 'excluir', 'tipos', 'idiomas']) if (f[k].length) q.set(k, f[k].join(','));
  if (f.afinidad_min) q.set('afinidad_min', String(f.afinidad_min));
  if (f.contacto?.length) q.set('contacto', f.contacto.join(','));
  if (orden) q.set('orden', `${orden.clave}.${orden.sentido}`);
  return q.toString();
}

/** «Título», o «Título», lote 2» si la desierta es de un lote: de qué contrato habla el botón de avisar. */
export function contratoDesierta(d) {
  return `«${d.titulo_corto}»${d.lote ? `, lote ${d.lote}` : ''}`;
}

// Las cifras de un teléfono sin el prefijo de España.
const cifrasNacionales = (t) => t.replace(/^(\+|00)34/, '').replace(/\D/g, '').length;

/**
 * El enlace tel: de un teléfono tal como lo publica el órgano («000 000 000 / 000 000 001», «(+34) 000-000-000»): solo
 * el primer número, para no marcar dos juntos. Un guion separa dos números si lo de delante ya tiene 9 cifras; si no,
 * es de dentro del número. null si no hay ninguno.
 */
export function enlaceTelefono(telefono) {
  const primero = /\+?\d[\d\s().-]*/.exec(typeof telefono === 'string' ? telefono : '')?.[0] ?? '';
  const numero = primero.split('-').reduce((n, trozo) => (cifrasNacionales(n) >= 9 ? n : n + trozo));
  const marcado = numero.replace(/[^\d+]/g, '');
  return marcado ? `tel:${marcado}` : null;
}

/** El enlace mailto: de un correo, sin asunto. Un correo con parámetros o varios destinatarios no se enlaza. */
export function enlaceCorreo(email) {
  return typeof email === 'string' && /^[^\s@?&<>,;]+@[^\s@?&<>,;]+$/.test(email) ? `mailto:${email}` : null;
}

// Se ve en la nota del filtro, porque el título de la etiqueta no sale en táctil ni con teclado.
export const PUEDE_PEDIR_MEMORIA = 'El pliego puede pedir una memoria aunque no la puntúe.';

/** De dónde sale la etiqueta de «Qué puntúa», para su título; avisa de que la etiqueta no dice si hay memoria. */
export function tituloValoracion(valoracion) {
  const origen =
    valoracion?.origen === 'ficha'
      ? 'Según la ficha de Hermes, que ha leído el pliego.'
      : 'Según los criterios publicados en la PLACSP.';
  return `${origen} ${PUEDE_PEDIR_MEMORIA}`;
}

/** Añade un valor a una lista de etiquetas (sin repetirlo ni dejar vacíos). */
export function anadirEtiqueta(lista, valor) {
  const v = String(valor ?? '').trim();
  return v && !lista.includes(v) ? [...lista, v] : lista;
}

/** «Hermes: Interesa» o «Descarta» para la columna Hermes. */
export function textoOpinion(opinion) {
  return OPINIONES.find((o) => o.key === opinion)?.label ?? 'Revisar';
}

const FILAS_POR_PAGINA = 50;
/** Cómo va el contacto con el órgano de una desierta (ESTADOS_CONTACTO de desiertas/contacto.ts). */
export const ESTADOS_CONTACTO = [
  { key: 'sin_contactar', label: 'Sin contactar' },
  { key: 'contactado', label: 'Contactado' },
  { key: 'respondio', label: 'Respondió' },
  { key: 'invitados', label: 'Invitados' },
  { key: 'descartada', label: 'Descartada' },
];
export const etiquetaContacto = (estado) => ESTADOS_CONTACTO.find((e) => e.key === estado)?.label ?? estado;

/** otra: la desierta por la que ya se habló con el órgano, que allí puede venir con otro nombre. */
export function textoYaContactado(otra, organo) {
  const nombre = otra.organo === organo ? '' : ` (${otra.organo})`;
  return `Ya se ha contactado con este órgano por ${contratoDesierta(otra)}${nombre}: ${etiquetaContacto(otra.estado)}`;
}

/** Las filas que dan como mucho GET /revision y GET /desiertas en una petición (revision.ts y desiertas/lista.ts). */
export const MAX_FILAS = 1000;

// «12 de 40 …»; si ya no se pueden pedir más, cómo ver el resto.
function textoPie(vistas, total, singular, varias) {
  if (vistas === total) return plural(total, singular, varias);
  const cuenta = `${vistas} de ${plural(total, singular, varias)}`;
  return vistas >= MAX_FILAS ? `${cuenta}. Afina los filtros para ver el resto.` : cuenta;
}
/** «12 de 40 oportunidades» al pie de la lista. */
export const textoPieOportunidades = (vistas, total) => textoPie(vistas, total, 'oportunidad', 'oportunidades');
/** «12 de 40 desiertas» al pie de la lista de desiertas. */
export const textoPieDesiertas = (vistas, total) => textoPie(vistas, total, 'desierta');

/** La misma consulta (de GET /revision o GET /desiertas) con todas las filas de las `n` primeras páginas en una sola petición. */
export function conFilasVistas(consulta, n) {
  const q = new URLSearchParams(consulta);
  q.set('pagina', '1');
  q.set('limite', String(Math.min(n * FILAS_POR_PAGINA, MAX_FILAS)));
  return q.toString();
}

/** El orden a la vista: el que ha elegido la persona o, si no, el que ha puesto el servidor. */
export function ordenALaVista(elegido, delServidor) {
  if (elegido) return elegido;
  // Por cierre, lo más próximo primero; en lo demás, lo más alto o lo más reciente.
  return delServidor === 'plazo' ? { clave: 'cierre', sentido: 'asc' } : { clave: delServidor, sentido: 'desc' };
}

/**
 * El plazo que ordena la fila (como GET /revision): en un procedimiento en dos fases, la solicitud
 * de participación mientras siga abierta; si no, la presentación de la oferta.
 */
export function plazoQueManda(fila, ahora = Date.now()) {
  const solicitud = instanteLocal(fila.fecha_solicitud);
  return solicitud !== null && solicitud >= ahora
    ? { fecha: fila.fecha_solicitud, solicitud: true }
    : { fecha: fila.fecha_limite, solicitud: false };
}

const LARGO_ETIQUETA_CPV = 30;

/**
 * La etiqueta de un prefijo CPV con su descripción oficial, corta («72 · Servicios TI:
 * consultoría…»); la entera va en el título. Sin descripción, el prefijo solo.
 */
export function etiquetaCpv(prefijo, descripcion) {
  if (!descripcion) return { texto: prefijo, titulo: undefined };
  const corta =
    descripcion.length <= LARGO_ETIQUETA_CPV
      ? descripcion
      : `${descripcion.slice(0, LARGO_ETIQUETA_CPV).replace(/[\s,;:]+\S*$/, '')}…`;
  return { texto: `${prefijo} · ${corta}`, titulo: `${prefijo} · ${descripcion}` };
}

const NOMBRE_PLIEGO = {
  pcap: 'el PCAP',
  ppt: 'el PPT',
  adicional: 'un documento adicional',
  otro: 'otro documento',
  anuncio: 'un anuncio',
};

/** Dónde aparece lo buscado en los pliegos: «En el PPT, pág. 2: «…»». Nada si no viene de un pliego. */
export function textoEnPliego(enPliego) {
  if (!enPliego) return null;
  const donde = `${NOMBRE_PLIEGO[enPliego.clase] ?? 'un pliego'}${enPliego.pagina ? `, pág. ${enPliego.pagina}` : ''}`;
  return `En ${donde}: «${enPliego.texto}»`;
}
