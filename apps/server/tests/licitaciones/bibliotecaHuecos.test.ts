// Biblioteca en la web sobre el caso A: los huecos (lo que piden los pliegos y la Biblioteca
// no respalda), «Pedir nota» a Hermes y en cuántas ofertas se ha usado cada nota.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { arrancar, cerrar, db, ID, nucleo } from '../helpers/memoriaEntorno.js';

const { huecosBiblioteca, temasPedidos } = await import('../../src/dominios/licitaciones/huecosBiblioteca.js');
const { instruccionesNota, notaRecibida, pedirNotas, TIPO_NOTA, usosDeNotas } =
  await import('../../src/nucleo/bibliotecaGestion.js');

before(arrancar);
after(cerrar);

type Hit = Awaited<
  ReturnType<(typeof import('../../src/biblioteca/motor/documentos/busquedaHibrida.js'))['buscarEnBiblioteca']>
>[number];
const hit = (x: Partial<Hit>): Hit => ({
  path: 'x.md',
  title: 'x',
  score: 1,
  snippet: '',
  matched_in: ['semantic'],
  kind: 'document',
  passages: [],
  ...x,
});

test('should_take_the_themes_from_the_approved_fichas_of_the_last_six_months', () => {
  const temas = temasPedidos(db);
  assert.ok(temas.length > 0, 'la ficha del caso A pide cosas');
  assert.ok(temas.every((t) => t.licitaciones.has(ID)));
  assert.deepEqual(temasPedidos(db, Date.now() + 365 * 86_400_000), [], 'una ficha de hace más de 6 meses no cuenta');
});

test('should_report_as_gaps_what_the_library_does_not_back_up', async () => {
  // Arrange: el primer tema lo respalda un documento sin nota; el resto, nada.
  const [primero] = temasPedidos(db);
  const buscar = async (q: string) =>
    q === primero!.tema ? [hit({ kind: 'document', path: 'Casos/informe.pdf' })] : [];

  // Act
  const h = await huecosBiblioteca(db, { buscar, listo: () => true });
  const sinModelo = await huecosBiblioteca(db, { buscar, listo: () => false });

  // Assert
  assert.equal(h.estado, 'ok');
  assert.equal(h.huecos.find((x) => x.tema === primero!.tema)?.tenemos, 'solo_documentos');
  assert.ok(h.huecos.filter((x) => x.tema !== primero!.tema).every((x) => x.tenemos === 'nada' && x.pliegos === 1));
  assert.deepEqual(
    [sinModelo.estado, sinModelo.huecos],
    ['sin_busqueda', []],
    'sin búsqueda por significado no se inventan huecos',
  );
});

test('should_not_take_a_supplier_for_something_the_company_can_prove', async () => {
  // Arrange: tener a quién comprarlo no acredita experiencia propia
  const [primero, segundo, tercero] = temasPedidos(db);
  const nota = (ruta: string, tipo: string) => {
    const destino = path.join(process.env.VAULT_PATH!, ruta);
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(destino, `---\ntipo: ${tipo}\n---\nHacen encuestas telefónicas.\n`);
    return hit({ kind: 'note', path: ruta });
  };
  const deProveedor = nota('Proveedores/Sondeos Ejemplo.md', 'proveedor');
  const propia = nota('Metodologías/Encuestas.md', 'metodologia');
  const respuestas: Record<string, Hit[]> = {
    [primero!.tema]: [deProveedor],
    [segundo!.tema]: [deProveedor, hit({ kind: 'document', path: 'Casos/informe.pdf' })],
    [tercero!.tema]: [deProveedor, propia],
  };

  // Act
  const h = await huecosBiblioteca(db, { buscar: async (q) => respuestas[q] ?? [], listo: () => true });

  // Assert
  const de = (t: { tema: string } | undefined) => h.huecos.find((x) => x.tema === t!.tema)?.tenemos;
  assert.deepEqual([de(primero), de(segundo), de(tercero)], ['nada', 'solo_documentos', undefined]);
});

test('should_count_in_how_many_offers_a_note_was_read', () => {
  // Arrange: el agente de la oferta lee la nota mientras trabaja en tres licitaciones distintas, una de otra fuente.
  const n = nucleo().db;
  n.exec('DELETE FROM auditoria_agentes');
  const ins = n.prepare(
    "INSERT INTO auditoria_agentes (agente, herramienta, dominio, recurso, resultado, creado_en) VALUES ('oferta-licitaciones', ?, 'x', ?, 'ok', ?)",
  );
  ins.run('licitaciones_memoria_apartado', `${ID}#m3`, '2026-10-20T10:00:00.000Z');
  ins.run('biblioteca_leer', 'Metodologías/Formación.md', '2026-10-20T10:20:00.000Z');
  ins.run('licitaciones_memoria_apartado', 'p-otra#m4', '2026-10-21T09:00:00.000Z');
  ins.run('biblioteca_leer', 'Metodologías/Formación.md', '2026-10-21T09:05:00.000Z');
  ins.run('biblioteca_leer', 'Metodologías/Formación.md', '2026-10-21T09:06:00.000Z');
  ins.run('licitaciones_memoria_apartado', 'a-9', '2026-10-22T09:00:00.000Z');
  ins.run('biblioteca_leer', 'Metodologías/Formación.md', '2026-10-22T09:05:00.000Z');
  ins.run('biblioteca_leer', 'Casos/sin oferta.md', '2026-10-25T09:06:00.000Z');

  // Act + Assert
  assert.deepEqual(
    usosDeNotas(n),
    { 'Metodologías/Formación.md': 3 },
    'ofertas distintas; una lectura lejos de cualquier oferta no cuenta',
  );
});

test('should_look_for_the_offer_of_each_reading_by_agent_and_date', (t) => {
  const n = nucleo().db;
  const espia = t.mock.method(n, 'prepare');
  usosDeNotas(n);
  const sql = String(espia.mock.calls.at(-1)!.arguments[0]);

  const plan = (n.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map((p) => p.detail);

  assert.ok(
    plan.some((d) =>
      /SEARCH o USING INDEX auditoria_agente_fecha \(agente=\? AND creado_en>\? AND creado_en<\?\)/.test(d),
    ),
    `sin la fecha recorre la auditoría entera por cada lectura: ${plan.join(' | ')}`,
  );
});

test('should_ask_hermes_for_a_draft_of_a_gap_and_know_when_it_arrived', async () => {
  const n = nucleo().db;
  const r = await pedirNotas(n, { tema: 'Casos de IA en el sector salud' });
  assert.deepEqual(r.data, { pedidas: 1, no_se_pueden_leer: [] });
  const t = n.prepare('SELECT payload FROM trabajos_ia WHERE tipo = ? ORDER BY id DESC').get(TIPO_NOTA) as {
    payload: string;
  };
  const p = JSON.parse(t.payload);
  assert.match(instruccionesNota(p, 'Analítica Ejemplo'), /carpeta «Borradores»[\s\S]*«tipo» \(uno de: caso_exito/);
  assert.equal(notaRecibida(n, p), false);
  n.prepare(
    "INSERT INTO auditoria_agentes (agente, herramienta, dominio, recurso, resultado, creado_en) VALUES ('licitaciones', 'biblioteca_proponer', 'biblioteca', 'Borradores', 'ok', ?)",
  ).run(new Date(Date.now() + 1000).toISOString());
  assert.equal(notaRecibida(n, p), true);
  assert.match(
    instruccionesNota({ ruta: 'Casos/informe.pdf', tema: null, pedida_en: 'x' }, 'Analítica Ejemplo'),
    /fuente «Casos\/informe\.pdf»/,
  );
});

test('should_tell_hermes_what_a_supplier_note_needs_and_not_offer_it_for_a_gap', () => {
  const deDocumento = instruccionesNota(
    { ruta: 'Tarifas/tarifa.pdf', tema: null, pedida_en: 'x' },
    'Analítica Ejemplo',
  );
  const deHueco = instruccionesNota({ ruta: null, tema: 'Encuestas', pedida_en: 'x' }, 'Analítica Ejemplo');

  assert.match(deDocumento, /plantilla, proveedor\)/);
  assert.match(deDocumento, /proveedor[^.]*«caso»[^.]*«ofrece»[^.]*«precio»[^.]*«enlace»/);
  assert.doesNotMatch(deDocumento, /«contacto»/, 'Hermes no apunta datos de personas');
  assert.doesNotMatch(deHueco, /proveedor/, 'un proveedor no respalda lo que pide el pliego');
});
