// Muchos avisos seguidos de la plataforma (una criba de 40, un paquete con sus documentos) piden una o dos recargas, no
// una por aviso: el servidor atiende las peticiones de una en una y se notaba en toda la web.

export const ESPERA_EVENTOS_MS = 1500;

/** Llama a `fn` al momento y, si se vuelve a pedir antes de `ms`, una sola vez más al acabar la espera. */
export function agrupar(fn, ms) {
  let espera = null;
  let pendiente = false;
  const llamar = () => {
    pendiente = false;
    fn();
    espera = setTimeout(() => {
      espera = null;
      if (pendiente) llamar();
    }, ms);
  };
  const pedir = () => {
    if (espera === null) llamar();
    else pendiente = true;
  };
  const cancelar = () => {
    clearTimeout(espera);
    espera = null;
    pendiente = false;
  };
  return { pedir, cancelar };
}
