// Catálogo de la Biblioteca: tipo, sector y revisión de cada nota en el listado, y «Editar
// antes» de aprobar una propuesta de Hermes.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'biblioteca-catalogo-'));
const vault = path.join(tmp, 'conocimiento');
fs.mkdirSync(vault);
process.env.VAULT_PATH = vault;
process.env.HERMES_VAULT_CONFIG_PATH = path.join(tmp, '__no_config__.json');
process.env.BIBLIOTECA_INDEX_DIR = path.join(tmp, 'index');
process.env.NODE_ENV = 'test';

const { catalogoDe } = await import('../../src/biblioteca/motor/catalogo.js');
const { listarNotas } = await import('../../src/biblioteca/motor/notas.js');
const { aprobar, crearPropuesta, editarPropuesta, leerPropuesta } =
  await import('../../src/biblioteca/motor/bandeja.js');

after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const AHORA = Date.parse('2026-10-23T10:00:00Z');

test('should_read_the_type_from_the_frontmatter_or_deduce_it_from_the_folder', () => {
  assert.deepEqual(
    catalogoDe(
      { tipo: 'metodologia', sector: 'formación', revisada_en: '2026-06-01' },
      'Varios/x.md',
      '2026-01-01T00:00:00.000Z',
      AHORA,
    ),
    {
      tipo: 'metodologia',
      tipo_deducido: false,
      sector: 'formación',
      revisada_en: '2026-06-01T00:00:00.000Z',
      revisar: false,
    },
  );
  const deducida = catalogoDe({}, 'Casos de éxito/Medio ambiente/aire.md', '2026-09-01T00:00:00.000Z', AHORA);
  assert.deepEqual([deducida.tipo, deducida.tipo_deducido], ['caso_exito', true]);
  assert.equal(
    catalogoDe({ tipo: 'otra cosa' }, 'Notas/x.md', '2026-09-01T00:00:00.000Z', AHORA).tipo,
    null,
    'un tipo desconocido no cuenta',
  );
});

test('should_not_take_a_case_of_suppliers_for_a_success_story', () => {
  const tipoEn = (ruta: string) => catalogoDe({}, ruta, '2026-09-01T00:00:00.000Z', AHORA).tipo;
  assert.equal(tipoEn('Proveedores/Casos de datos/Datos Ejemplo.md'), 'proveedor');
  assert.equal(tipoEn('Proveedores/Datos Ejemplo.md'), 'proveedor');
  assert.equal(tipoEn('Casos de éxito/Gestión de proveedores/Cabildo.md'), 'caso_exito', 'el tema no es la carpeta');
  assert.equal(tipoEn('Casos de éxito/Proveedores de energía/Cabildo.md'), 'caso_exito', 'manda la carpeta de fuera');
  assert.equal(tipoEn('Normativa/Proveedores/Condiciones.md'), 'normativa_cliente');
});

test('should_ask_to_review_a_note_untouched_for_more_than_twelve_months', () => {
  assert.equal(catalogoDe({}, 'x.md', '2025-03-01T00:00:00.000Z', AHORA).revisar, true);
  assert.equal(
    catalogoDe({ revisada_en: '2026-02-01' }, 'x.md', '2025-03-01T00:00:00.000Z', AHORA).revisar,
    false,
    'manda la fecha de revisión, no la del archivo',
  );
});

test('should_list_notes_with_their_catalog', async () => {
  fs.mkdirSync(path.join(vault, 'Plantillas'), { recursive: true });
  fs.writeFileSync(path.join(vault, 'Plantillas', 'Cronograma.md'), '---\nsector: formación\n---\nUna tabla semanal.');
  const n = (await listarNotas()).find((x) => x.path === 'Plantillas/Cronograma.md')!;
  assert.deepEqual([n.tipo, n.tipo_deducido, n.sector, n.revisar], ['plantilla', true, 'formación', false]);
});

const escribir = (ruta: string, texto: string) => {
  fs.mkdirSync(path.dirname(path.join(vault, ruta)), { recursive: true });
  fs.writeFileSync(path.join(vault, ruta), texto);
};
const proveedor = async (ruta: string) => (await listarNotas()).find((x) => x.path === ruta)!.proveedor;

test('should_list_a_supplier_with_what_it_offers_and_how_to_reach_it', async () => {
  // Arrange: los datos en el frontmatter y las notas en el cuerpo
  escribir(
    'Proveedores/Datos Ejemplo.md',
    [
      '---',
      'tipo: proveedor',
      'caso: "Datos turísticos"',
      'ofrece: "Aforos por municipio: diarios"',
      'precio: 500',
      'enlace: "https://datos.example.com"',
      'contacto: "ventas@example.com"',
      '---',
      '# Datos Ejemplo',
      '',
      'Dan una muestra gratis.',
      '',
      'Tardan una semana.',
    ].join('\n'),
  );

  // Act y Assert
  assert.deepEqual(await proveedor('Proveedores/Datos Ejemplo.md'), {
    casos: ['Datos turísticos'],
    ofrece: 'Aforos por municipio: diarios',
    precio: '500',
    enlace: 'https://datos.example.com',
    contacto: 'ventas@example.com',
    notas: 'Dan una muestra gratis. Tardan una semana.',
  });
  assert.equal((await listarNotas()).find((x) => x.path === 'Plantillas/Cronograma.md')!.proveedor, undefined);
});

test('should_show_a_price_or_a_phone_without_quotes_as_it_was_written', async () => {
  // Arrange: sin comillas, YAML lee 1.500 como 1,5, un 00 delante como octal y se come el «+»
  const con = (precio: string, contacto: string) =>
    `---\ntipo: proveedor\nprecio: ${precio}\ncontacto: ${contacto}\n---\nprecio: 9\n`;
  escribir('Proveedores/Miles.md', con('1.500', '0034000000000'));
  escribir('Proveedores/Comentado.md', con('1.500   # sin IVA', '+34000000000'));
  escribir('Proveedores/Lista.md', con('2026-10-01', '["ventas@example.com", " ", "Persona A"]'));

  // Act
  const datos = async (nombre: string) => {
    const p = (await proveedor(`Proveedores/${nombre}.md`))!;
    return [p.precio, p.contacto];
  };

  // Assert
  assert.deepEqual(await datos('Miles'), ['1.500', '0034000000000']);
  assert.deepEqual(await datos('Comentado'), ['1.500', '+34000000000']);
  assert.deepEqual(await datos('Lista'), ['2026-10-01', 'ventas@example.com, Persona A']);
});

test('should_take_the_case_from_the_folder_when_the_note_does_not_say_it', async () => {
  escribir('Proveedores/Encuestas/Sondeos Ejemplo.md', 'Hacen encuestas telefónicas.');
  escribir('Proveedores/Suelto.md', '');
  escribir('Proveedores/Encuestas/Varios.md', '---\ncaso: [Encuestas, " Datos turísticos ", "", 7]\n---\n');

  assert.deepEqual((await proveedor('Proveedores/Encuestas/Sondeos Ejemplo.md'))!.casos, ['Encuestas']);
  assert.deepEqual((await proveedor('Proveedores/Encuestas/Varios.md'))!.casos, ['Encuestas', 'Datos turísticos', '7']);
  assert.deepEqual(await proveedor('Proveedores/Suelto.md'), {
    ...{ casos: [], ofrece: null, precio: null, enlace: null, contacto: null, notas: null },
  });
});

test('should_cut_the_notes_of_a_supplier_in_the_list', async () => {
  escribir('Proveedores/Largo.md', 'palabra '.repeat(200));

  const { notas } = (await proveedor('Proveedores/Largo.md'))!;

  assert.ok(notas!.length <= 301, String(notas!.length));
  assert.match(notas!, /palabra…$/);
});

test('should_edit_a_pending_proposal_before_approving_it_keeping_its_origin', async () => {
  // Arrange
  const { path: ruta } = await crearPropuesta({
    title: 'Caso Cabildo',
    body: 'Borrador de Hermes.',
    source: 'Casos/informe.pdf',
    origin: 'licitaciones',
  });
  const archivo = path.basename(ruta);

  // Act
  await editarPropuesta(archivo, { title: 'Caso del Cabildo de Lanzarote', body: 'Texto revisado por una persona.' });
  const leida = await leerPropuesta(archivo);
  const { moved_to } = await aprobar(archivo);

  // Assert
  assert.deepEqual(
    [leida.title, leida.body.trim(), leida.frontmatter['origen'], leida.frontmatter['fuente']],
    ['Caso del Cabildo de Lanzarote', 'Texto revisado por una persona.', 'licitaciones', 'Casos/informe.pdf'],
  );
  assert.match(fs.readFileSync(path.join(vault, moved_to), 'utf8'), /Texto revisado por una persona/);
  await assert.rejects(() => leerPropuesta(archivo), /no encontrada/, 'ya aprobada, no se edita');
});
