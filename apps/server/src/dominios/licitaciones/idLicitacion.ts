// El id corto de una licitación: «p-20571214». La letra es la fuente que la trajo primero, y no cambia aunque después
// llegue por otra: p y a, los feeds de la PLACSP; m, Madrid; c, Cataluña; k, Euskadi; b, el BOE; x, una persona. No se usa la e,
// que en una carpeta «… (e-learning)» pasaría por un id.
const ID = '[pamckbx]-[A-Za-z0-9_-]{1,30}';

export const ES_ID_LICITACION = new RegExp(`^${ID}$`);
/** El de una añadida a mano (altaManual.ts), aunque después haya llegado por una fuente. */
export const ES_ID_MANUAL = /^x-/;
/** El id entre paréntesis con el que acaba el nombre de la carpeta de una licitación. */
export const ID_EN_CARPETA = new RegExp(` \\((${ID})\\)$`);
