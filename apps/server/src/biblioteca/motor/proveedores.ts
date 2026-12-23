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

const texto = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null;

// Sin comillas, YAML lee «1.500» como 1,5 y un teléfono que empieza por 00 en octal: se enseña lo que está escrito.
function campo(clave: string, v: unknown, cabecera: string): string | null {
  if (Array.isArray(v)) return (v as unknown[]).map(texto).filter(Boolean).join(', ') || null;
  if (typeof v !== 'number' && !(v instanceof Date)) return texto(v);
  const linea = cabecera.split(/\r?\n/).find((l) => l.startsWith(`${clave}:`));
  return texto(linea?.slice(clave.length + 1).split(/\s#/)[0]) ?? texto(v);
}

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

/** `crudo`: la nota entera, tal como está en el archivo. */
export function proveedorDe(
  nota: { data: Record<string, unknown>; content: string },
  crudo: string,
  rutaRelativa: string,
): Proveedor {
  const cabecera = crudo.slice(0, crudo.length - nota.content.length);
  const dato = (clave: string) => campo(clave, nota.data[clave], cabecera);
  return {
    casos: casosDe(nota.data['caso'], rutaRelativa),
    ofrece: dato('ofrece'),
    precio: dato('precio'),
    enlace: dato('enlace'),
    contacto: dato('contacto'),
    notas: resumenDe(nota.content),
  };
}
