// Los datos de una nota de tipo «proveedor», para la pestaña Proveedores: van en el frontmatter y el cuerpo son las notas.
// Puro: sin disco.

export type Proveedor = {
  /** Los temas o necesidades que cubre. */
  casos: string[];
  ofrece: string | null;
  precio: string | null;
  enlace: string | null;
  contacto: string | null;
  notas: string | null;
};

const MAX_NOTAS = 300;

// Sin comillas, YAML lee un precio o un teléfono como número.
const texto = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null;

// Sin `caso`, la carpeta que cuelga de la de proveedores («Proveedores/Encuestas/x.md»).
function casosDe(caso: unknown, rutaRelativa: string): string[] {
  const dichos = (Array.isArray(caso) ? (caso as unknown[]) : [caso]).map(texto).filter((c) => c !== null);
  if (dichos.length) return [...new Set(dichos)];
  const carpetas = rutaRelativa.split('/').slice(0, -1);
  const deProveedores = carpetas.findIndex((c) => /^proveedor/i.test(c));
  const deCaso = deProveedores < 0 ? undefined : carpetas[deProveedores + 1];
  return deCaso ? [deCaso] : [];
}

function resumenDe(cuerpo: string): string | null {
  const sinTitulos = cuerpo
    .replace(/^#{1,6}\s.*$/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!sinTitulos) return null;
  if (sinTitulos.length <= MAX_NOTAS) return sinTitulos;
  return `${sinTitulos.slice(0, MAX_NOTAS).replace(/\s\S*$/, '')}…`;
}

export function proveedorDe(fm: Record<string, unknown>, cuerpo: string, rutaRelativa: string): Proveedor {
  return {
    casos: casosDe(fm['caso'], rutaRelativa),
    ofrece: texto(fm['ofrece']),
    precio: texto(fm['precio']),
    enlace: texto(fm['enlace']),
    contacto: texto(fm['contacto']),
    notas: resumenDe(cuerpo),
  };
}
