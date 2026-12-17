// El contacto del órgano (teléfono y correo) es para que lo vea una persona en Oportunidades › Desiertas. No sale hacia
// Hermes ni a la carpeta del expediente en Drive, que Hermes también lee.

/** Los datos de la PLACSP de una licitación sin el contacto del órgano; lo demás, igual. */
export function sinContactoOrgano<T extends object>(datos: T): T {
  const { organo } = datos as { organo?: unknown };
  if (typeof organo !== 'object' || organo === null) return datos;
  const { contacto: _c, ...resto } = organo as Record<string, unknown>;
  return { ...datos, organo: resto };
}
