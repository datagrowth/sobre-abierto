// Las bases anteriores pueden guardar URL, respuestas HTTP o detalles del sistema operativo.
// Solo se muestran diagnósticos conocidos, nunca el cuerpo de una respuesta ni el cursor.
const MENSAJES = new Set([
  'Página incompleta',
  'Ciclo en los enlaces del feed.',
  'El orden de las páginas ha cambiado.',
  'Las fechas no siguen el orden del feed.',
  'La página contiene entradas inválidas.',
  'Aún faltan entradas rechazadas en una lectura anterior.',
  '304 sin validador para la página de enlace.',
  'La cabecera ya no alcanza el objetivo pendiente.',
  'El feed termina antes de alcanzar el corte anterior.',
  'Falta la página de enlace.',
  'Ha cambiado la página de enlace.',
  'Cursor no permitido para esta fuente.',
  '304 sin validador confirmado.',
]);

export function errorPublicoIngesta(error: string | null): string | null {
  if (!error) return null;
  if (MENSAJES.has(error)) return error;
  const http = /^(?:HTTP |(?:placsp|boe|madrid|cataluna|euskadi)_http_)([1-5]\d{2})(?:\b|$)/.exec(error);
  if (http) return `HTTP ${http[1]}`;
  if (error.startsWith('Entrada inválida en la página')) return 'Entrada inválida en la página.';
  if (error.startsWith('atom_invalido:')) return 'Formato Atom inválido.';
  if (error.startsWith('sumario_invalido:')) return 'El sumario del BOE no tiene la forma esperada.';
  if (error.startsWith('entradas_ilegibles:')) return 'Demasiadas entradas que no se saben leer.';
  if (error.startsWith('respuesta_invalida:')) return 'La respuesta no tiene la forma esperada.';
  if (error.startsWith('carga_cambiada:')) return 'La fuente se actualizó durante la lectura. Se repetirá.';
  if (error.startsWith('atom_vacio:')) return 'Página sin entradas ni bajas.';
  if (error.startsWith('url_no_permitida:')) return 'Enlace no permitido para esta fuente.';
  if (error.startsWith('demasiado_grande:')) return 'La página supera el tamaño permitido.';
  if (error.startsWith('demasiadas_redirecciones:')) return 'Demasiadas redirecciones.';
  if (error.startsWith('placsp_inalcanzable:')) return 'No se pudo conectar con la fuente.';
  return 'Fallo de ingesta. Revisa el estado de la fuente.';
}
