// Los proveedores de la Biblioteca: notas de tipo «proveedor» agrupadas por caso (el tema o la necesidad que cubren). Sin
// React, con tests.

/** La carpeta donde se guardan los que se añaden desde la web. */
export const CARPETA_PROVEEDORES = 'Proveedores';
const SIN_CASO = 'Sin caso';

const plegar = (t) =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
const porNombre = (a, b) => a.localeCompare(b, 'es');

/** Las notas que son de un proveedor, con sus datos al lado del título y la ruta. */
export const proveedoresDe = (notas = []) => notas.filter((n) => n.proveedor).map((n) => ({ ...n, ...n.proveedor }));

// «Encuestas» y «encuestas» son el mismo caso, y se enseña con mayúscula inicial.
function porCaso(proveedores) {
  const grupos = new Map();
  for (const p of proveedores)
    for (const caso of p.casos) {
      const g = grupos.get(plegar(caso)) ?? { caso: caso[0].toUpperCase() + caso.slice(1), proveedores: [] };
      if (!g.proveedores.includes(p)) g.proveedores.push(p);
      grupos.set(plegar(caso), g);
    }
  return [...grupos.values()].sort((a, b) => porNombre(a.caso, b.caso));
}

/** Los casos que hay, para el filtro y para no escribir el mismo de dos formas. */
export const casosDe = (proveedores) => porCaso(proveedores).map((g) => g.caso);

/** [{ caso, proveedores }] por orden alfabético, con los que no dicen el caso al final. Uno con dos casos sale en los dos. */
export function agruparPorCaso(proveedores, { caso = '', texto = '' } = {}) {
  const busca = plegar(texto);
  const pasan = proveedores
    .filter((p) =>
      plegar([p.title, ...p.casos, p.ofrece, p.precio, p.enlace, p.contacto, p.notas].join('\n')).includes(busca),
    )
    .sort((a, b) => porNombre(a.title, b.title));
  const grupos = porCaso(pasan).filter((g) => !caso || plegar(g.caso) === plegar(caso));
  const sinCaso = caso ? [] : pasan.filter((p) => !p.casos.length);
  return sinCaso.length ? [...grupos, { caso: SIN_CASO, proveedores: sinCaso }] : grupos;
}

/**
 * La nota de un proveedor: los datos en el frontmatter, entre comillas para que dos puntos o un «+» no lo rompan (JSON es
 * YAML válido), y las notas en el cuerpo.
 */
export function notaDeProveedor({ nombre, caso, ofrece, precio, enlace, contacto, notas }) {
  const campos = Object.entries({ title: nombre, caso, ofrece, precio, enlace, contacto })
    .map(([clave, v]) => [clave, String(v ?? '').trim()])
    .filter(([, v]) => v)
    .map(([clave, v]) => `${clave}: ${JSON.stringify(v)}`);
  return ['---', 'tipo: proveedor', ...campos, '---', '', String(notas ?? '').trim(), ''].join('\n');
}

/** Para hacerla a mano en Drive. */
export const PLANTILLA_PROVEEDOR = notaDeProveedor({
  nombre: 'Nombre del proveedor',
  caso: 'Tema o necesidad que cubre',
  ofrece: 'Qué ofrece',
  precio: 'Desde 500 € al mes',
  enlace: 'https://www.example.com',
  contacto: 'Correo o teléfono',
  notas: 'Condiciones, plazos, qué tal fue…',
});
