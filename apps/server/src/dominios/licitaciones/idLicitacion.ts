// El id corto de una licitación: «p-20571214». La letra es la fuente que la trajo primero, y no cambia aunque después
// llegue por otra. m, c y b (Madrid, Cataluña y BOE) se admiten antes de tener esas fuentes para que las rutas y las
// carpetas de esta versión sepan abrir lo que guarde una posterior.
const ID = '[pamcb]-[A-Za-z0-9_-]{1,30}';

export const ES_ID_LICITACION = new RegExp(`^${ID}$`);
/** El id entre paréntesis con el que acaba el nombre de la carpeta de una licitación. */
export const ID_EN_CARPETA = new RegExp(` \\((${ID})\\)$`);
