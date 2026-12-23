// Biblioteca › Proveedores con el motor de la bóveda simulado: agrupados por caso, con filtro y búsqueda; se añaden desde la
// web o, si las notas son de solo lectura, se explica cómo hacerlo en Drive. Proveedores inventados.
import { test, expect } from '@playwright/test';
import { desbordeHorizontal, entrarComo, persona, USUARIOS } from './api.js';
import { PROVEEDORES, VAULT, abrirBiblioteca } from './biblioteca-datos.js';

const abrir = (page, opciones) => abrirBiblioteca(page, '/proveedores', opciones);
const panel = (page) => page.getByTestId('biblioteca-proveedores');
const caso = (page, nombre) => panel(page).getByRole('region', { name: nombre });
const dialogo = (page) => page.getByTestId('proveedor-nuevo');

test('should_group_suppliers_by_case_and_open_their_note @movil', async ({ page }) => {
  // Act
  await abrir(page);

  // Assert: quien sirve para dos casos sale en los dos, y lo que falta no se inventa
  const datos = caso(page, 'Datos turísticos').locator('tbody tr');
  await expect(datos).toHaveCount(1);
  for (const t of [
    'Aforos diarios por municipio',
    'Desde 500 € al mes',
    'ventas@example.com',
    'Dan una muestra gratis.',
  ])
    await expect(datos).toContainText(t);
  await expect(datos.getByRole('link', { name: 'datos.example.com' })).toHaveAttribute(
    'href',
    'https://www.datos.example.com/',
  );
  await expect(caso(page, 'Encuestas').locator('tbody tr')).toHaveCount(2);
  await expect(caso(page, 'Sin caso')).toContainText('Revisar');
  expect(await desbordeHorizontal(page)).toBeLessThanOrEqual(0);

  // Act: con el teclado
  await datos.getByRole('button', { name: 'Datos Ejemplo' }).press('Enter');

  // Assert
  await expect(page).toHaveURL(/#\/biblioteca\/notas\/Proveedores/);
});

test('should_keep_a_supplier_with_long_notes_readable_on_a_phone @movil', async ({ page }) => {
  // Arrange: las notas llegan recortadas a 300 caracteres
  const [primero] = PROVEEDORES;
  const largas = {
    ...primero,
    proveedor: { ...primero.proveedor, notas: 'Entregan los datos cada lunes. '.repeat(10) },
  };

  // Act
  await abrir(page, { proveedores: [largas] });

  // Assert
  const fila = await caso(page, 'Encuestas').locator('tbody tr').boundingBox();
  expect(fila.height, 'ninguna columna se queda en una palabra por línea').toBeLessThan(300);
  expect(await desbordeHorizontal(page), 'se desplaza la tabla, no la página').toBeLessThanOrEqual(0);
});

test('should_not_link_an_address_that_is_not_a_web_page', async ({ page }) => {
  await abrir(page);

  await expect(caso(page, 'Encuestas')).toContainText('javascript:alert(1)');
  await expect(caso(page, 'Encuestas').getByRole('link')).toHaveCount(1);
});

test('should_filter_suppliers_by_case_and_text', async ({ page }) => {
  // Arrange
  await abrir(page);
  const filas = panel(page).locator('tbody tr');

  // Act y Assert
  await page.getByLabel('Caso', { exact: true }).selectOption('Encuestas');
  await expect(filas).toHaveCount(2);
  await page.getByLabel('Buscar proveedores').fill('telefonicas');
  await expect(filas).toHaveCount(1);
  await expect(filas).toContainText('Sondeos Ejemplo');
  await page.getByLabel('Buscar proveedores').fill('nada de esto');
  await expect(panel(page)).toContainText('Ningún proveedor con esos filtros.');
});

test('should_add_a_supplier_as_a_note_of_the_library', async ({ page }) => {
  // Arrange
  await abrir(page);
  await page.getByLabel('Buscar proveedores').fill('telefonicas');
  await page.getByLabel('Caso', { exact: true }).selectOption('Encuestas');
  await page.getByRole('button', { name: 'Añadir proveedor' }).click();
  const guardar = dialogo(page).getByTestId('proveedor-guardar');
  await dialogo(page).getByLabel('Nombre').fill('Mapas / Ejemplo');
  await expect(guardar, 'sin el caso no se sabría dónde ponerlo').toBeDisabled();
  await dialogo(page).getByLabel('Caso').fill('Cartografía');
  await dialogo(page).getByLabel('Enlace').fill('mapas.example.com');
  await expect(dialogo(page)).toContainText('Tiene que empezar por https://');
  await expect(guardar).toBeDisabled();

  // Act
  await dialogo(page).getByLabel('Enlace').fill('https://mapas.example.com');
  await dialogo(page).getByLabel('Precio orientativo').fill('Gratis: solo citar la fuente');
  await guardar.click();

  // Assert
  await expect(dialogo(page)).toHaveCount(0);
  await expect(panel(page)).toContainText('Guardado «Mapas / Ejemplo»');
  await expect(page.getByLabel('Buscar proveedores'), 'con el filtro puesto no se vería el nuevo').toHaveValue('');
  await expect(page.getByLabel('Caso', { exact: true })).toHaveValue('');
  expect(page.__escrituras).toContainEqual({
    metodo: 'POST',
    ruta: `${VAULT}/notes`,
    cuerpo: {
      path: 'Proveedores/Mapas - Ejemplo.md',
      content: [
        ...['---', 'tipo: proveedor', 'title: "Mapas / Ejemplo"', 'caso: "Cartografía"'],
        ...['precio: "Gratis: solo citar la fuente"', 'enlace: "https://mapas.example.com"', '---', '', '', ''],
      ].join('\n'),
    },
  });
});

test('should_say_that_the_supplier_already_exists_and_keep_what_was_typed', async ({ page }) => {
  // Arrange
  await abrir(page);
  await page.route(`**${VAULT}/notes`, (route) =>
    route.fulfill({ status: 409, json: { error: 'exists', message: 'Ya existe una nota en esa ruta.' } }),
  );
  await page.getByRole('button', { name: 'Añadir proveedor' }).click();
  await dialogo(page).getByLabel('Nombre').fill('Datos Ejemplo');
  await dialogo(page).getByLabel('Caso').fill('Encuestas');

  // Act
  await dialogo(page).getByTestId('proveedor-guardar').click();

  // Assert
  await expect(dialogo(page).getByRole('alert')).toContainText('Ya hay una nota en «Proveedores/Datos Ejemplo.md»');
  await expect(dialogo(page).getByLabel('Caso')).toHaveValue('Encuestas');
});

test('should_explain_how_to_add_them_in_drive_when_notes_are_read_only', async ({ page }) => {
  // Act
  await abrir(page, { modo: 'server', proveedores: [] });

  // Assert
  await expect(panel(page)).toContainText('Aún no hay proveedores');
  await expect(page.getByRole('button', { name: 'Añadir proveedor' })).toHaveCount(0);
  await expect(page.getByTestId('proveedores-drive')).toContainText('tipo: proveedor');
  const [descarga] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'Descarga la plantilla' }).click(),
  ]);
  expect(descarga.suggestedFilename()).toBe('Nombre del proveedor.md');
});

test('should_not_let_a_reader_add_suppliers', async ({ page }) => {
  await abrir(page);
  await entrarComo(page, persona(USUARIOS[2]));
  await page.reload();

  await expect(caso(page, 'Encuestas')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Añadir proveedor' })).toBeDisabled();
});
