// El Pipeline sobre la respuesta real de GET /pipeline (e2e/datos): cinco columnas, la
// tarjeta mínima con su carpeta de Drive, abrir la ficha desde la tarjeta, la vista lista con su
// CSV y el aviso de lo que está por revisar.
import { Buffer } from 'node:buffer';
import { test, expect } from '@playwright/test';
import { desbordeHorizontal, entrarComo, leerDatos, persona, servirFixture, USUARIOS } from './api.js';

const CASO_E = 'p-91000080';
const COLUMNAS = ['en_preparacion', 'lista_para_firmar', 'presentada', 'en_evaluacion', 'resuelta'];

test('should_show_the_five_columns_with_the_offers_in_preparation', async ({ page }) => {
  // Arrange
  const pipeline = leerDatos('casoE')['GET /api/licitaciones/pipeline'].body;
  await servirFixture(page, 'casoE');

  // Act
  await page.goto('/#/pipeline');

  // Assert
  for (const c of COLUMNAS) await expect(page.getByTestId(`columna-${c}`)).toBeVisible();
  const enPreparacion = pipeline.columnas.find((c) => c.clave === 'en_preparacion').tarjetas;
  await expect(page.getByTestId('columna-en_preparacion').locator('[data-testid^="tarjeta-p-"]')).toHaveCount(
    enPreparacion.length,
  );
  const tarjeta = page.getByTestId(`tarjeta-${CASO_E}`);
  await expect(tarjeta).toContainText(enPreparacion.find((t) => t.id === CASO_E).expediente);
  await expect(tarjeta.getByTestId('tarjeta-cierre')).toContainText('Canarias');
  await expect(page.getByTestId(`tarjeta-drive-${CASO_E}`)).toHaveAccessibleName(/Abrir en Drive la carpeta de/);
});

test('should_open_the_ficha_from_a_card', async ({ page }) => {
  // Arrange
  await servirFixture(page, 'casoE');
  await page.goto('/#/pipeline');

  // Act
  await page.getByTestId(`tarjeta-abrir-${CASO_E}`).click();

  // Assert
  await expect(page).toHaveURL(new RegExp(`#/licitacion/${CASO_E}$`));
  await expect(page.getByTestId('ficha-licitacion')).toBeVisible();
});

test('should_export_the_list_view_to_csv', async ({ page }) => {
  // Arrange
  await servirFixture(page, 'casoE');
  // El CSV lo arma el servidor, que le pone el nombre con la fecha (exportar.test.ts). Una
  // navegación que acaba en descarga no pasa por page.route: aquí, el enlace y que descarga.
  await page.goto('/#/pipeline/lista');
  await expect(page.getByTestId('pipeline-lista')).toBeVisible();

  // Act
  const descarga = page.waitForEvent('download');
  await page.getByTestId('pipeline-csv').click();

  // Assert
  expect((await descarga).suggestedFilename()).toMatch(/^pipeline.*\.csv$/);
  await expect(page.getByTestId('pipeline-csv')).toHaveAttribute('href', '/api/licitaciones/pipeline.csv');
});

test('should_warn_of_opportunities_pending_review_and_go_to_them', async ({ page }) => {
  // Arrange: una respuesta con dos por revisar.
  await servirFixture(page, 'casoE');
  const base = leerDatos('casoE')['GET /api/licitaciones/pipeline'].body;
  const proximas = [
    {
      id: 'p-1',
      titulo_corto: 'Datos abiertos municipales',
      fecha_limite: '2026-10-30T14:00:00',
      importe: 64000,
      veredicto_ia: 'interesa',
    },
  ];
  await page.route('**/api/licitaciones/pipeline', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ...base, por_revisar: { total: 2, proximas } }),
    }),
  );
  await page.goto('/#/pipeline');

  // Act
  await expect(page.getByTestId('pipeline-por-revisar')).toContainText(
    '2 oportunidades pueden encajar y están pendientes de revisión',
  );
  await page.getByTestId('pipeline-revisar').click();

  // Assert
  await expect(page).toHaveURL(/#\/oportunidades$/);
});

test('should_open_the_presentation_register_when_a_card_is_dragged_to_presented', async ({ page }) => {
  // Arrange
  await servirFixture(page, 'casoE');
  await page.goto('/#/pipeline');

  // Act
  await page.getByTestId(`tarjeta-${CASO_E}`).dragTo(page.getByTestId('columna-presentada'));

  // Assert: arrastrar es la acción real, no un cambio de columna sin propuesta detrás.
  await expect(page.getByTestId('mover-tarjeta')).toContainText('Registrar la presentación');
});

test('should_offer_only_the_real_moves_in_the_move_menu', async ({ page }) => {
  // Arrange
  await servirFixture(page, 'casoE');
  await page.goto('/#/pipeline');

  // Act
  await page.getByTestId(`tarjeta-mover-${CASO_E}`).click();

  // Assert: desde En preparación solo se registra la presentación; las columnas automáticas no salen.
  await expect(page.getByRole('menuitem')).toHaveText(['A Presentada: registrar la presentación']);
});

// El CASO_E con el plazo pasado: en los e2e son las 22:34 del 13 de octubre de 2027 en la península.
async function servirVencida(page) {
  await servirFixture(page, 'casoE');
  const base = leerDatos('casoE')['GET /api/licitaciones/pipeline'].body;
  const vencer = (t) => (t.id === CASO_E ? { ...t, fecha_limite: '2027-10-12T14:00:00' } : t);
  await page.route('**/api/licitaciones/pipeline', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...base,
        columnas: base.columnas.map((c) => ({ ...c, tarjetas: c.tarjetas.map(vencer) })),
      }),
    }),
  );
}

test('should_say_an_offer_is_overdue_and_offer_to_register_its_presentation @movil', async ({ page }) => {
  // Arrange
  await servirVencida(page);

  // Act
  await page.goto('/#/pipeline');

  // Assert: solo la vencida lo dice, con su fecha
  const tarjeta = page.getByTestId(`tarjeta-${CASO_E}`);
  await expect(tarjeta.getByTestId('tarjeta-cierre')).toContainText('Plazo vencido');
  await expect(tarjeta.getByTestId('tarjeta-cierre')).toContainText('mar 12 oct, 14:00');
  await expect(page.getByText('Plazo vencido')).toHaveCount(1);

  // Act
  await tarjeta.getByRole('button', { name: /^Registrar la presentación/ }).click();

  // Assert
  await expect(page.getByTestId('mover-tarjeta')).toContainText('Registrar la presentación');
  expect(page.__escrituras).toEqual([]);
});

test('should_discard_an_overdue_offer_from_its_card_with_a_reason', async ({ page }) => {
  // Arrange
  await servirVencida(page);
  await page.goto('/#/pipeline');

  // Act
  await page
    .getByTestId(`tarjeta-${CASO_E}`)
    .getByRole('button', { name: /^Descartar/ })
    .click();
  const dialogo = page.getByTestId('mover-tarjeta');
  await dialogo.getByLabel('Motivo del descarte').selectOption('plazo');
  await dialogo.getByLabel('Dilo en pocas palabras').fill('No dio tiempo');
  await dialogo.getByTestId('descarte-confirmar').click();

  // Assert
  await expect(dialogo).toHaveCount(0);
  expect(page.__escrituras).toEqual([
    {
      metodo: 'PATCH',
      ruta: `/api/licitaciones/oportunidades/${CASO_E}`,
      cuerpo: { estado: 'descartada', motivo_descarte: 'No dio tiempo', categoria_descarte: 'plazo' },
    },
  ]);
});

test('should_say_it_is_overdue_in_the_list_view_with_the_same_two_steps', async ({ page }) => {
  // Arrange
  await servirVencida(page);

  // Act
  await page.goto('/#/pipeline/lista');

  // Assert
  const fila = page.getByTestId('pipeline-lista').locator(`[data-fila="${CASO_E}"]`);
  await expect(fila).toContainText('Plazo vencido');
  await expect(fila.getByRole('button', { name: /^Registrar la presentación/ })).toBeVisible();

  // Act: el botón no abre también la ficha de la fila
  await fila.getByRole('button', { name: /^Descartar/ }).click();

  // Assert
  await expect(page.getByTestId('mover-tarjeta')).toBeVisible();
  await expect(page).toHaveURL(/#\/pipeline\/lista$/);
});

test('should_show_a_reader_that_it_is_overdue_without_the_steps', async ({ page }) => {
  // Arrange
  await servirVencida(page);
  await entrarComo(page, persona(USUARIOS[2]));

  // Act
  await page.goto('/#/pipeline');

  // Assert
  const tarjeta = page.getByTestId(`tarjeta-${CASO_E}`);
  await expect(tarjeta).toContainText('Plazo vencido');
  await expect(tarjeta.getByRole('button', { name: /^(Registrar|Descartar)/ })).toHaveCount(0);

  // Act
  await page.goto('/#/pipeline/lista');

  // Assert
  const fila = page.getByTestId('pipeline-lista').locator(`[data-fila="${CASO_E}"]`);
  await expect(fila).toContainText('Plazo vencido');
  await expect(fila.getByRole('button', { name: /^(Registrar|Descartar)/ })).toHaveCount(0);
});

// Sin memoria por lote: el CASO_B. El CASO_E pide una para el lote 2 y otra para el 4.
const CASO_B = 'p-91000740';
const PDF = { name: 'Memoria presentada.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 inventado') };
const SUBIDA = { version: 4, ruta: 'x.pdf', reconocidos: 0, total: 0, avisos: [], sustituye: null };
const botonSubir = (page, id) =>
  page.getByTestId(`tarjeta-${id}`).getByRole('button', { name: /^Subir memoria presentada/ });
const rutaSubida = (id) => `/api/licitaciones/licitaciones/${id}/oferta/memoria/presentada`;

/** Guarda lo que llega a la subida de la memoria presentada y responde como el servidor. */
async function servirSubida(page, id) {
  const subidas = [];
  await page.route(
    (url) => url.pathname === rutaSubida(id),
    (route) => {
      subidas.push(route.request().postDataBuffer().toString('latin1'));
      return route.fulfill({ status: 201, json: SUBIDA });
    },
  );
  return subidas;
}

test('should_upload_the_presented_memory_from_its_card @movil', async ({ page }) => {
  // Arrange
  await servirFixture(page, 'casoB');
  const subidas = await servirSubida(page, CASO_B);
  let tableros = 0;
  page.on('request', (r) => (tableros += r.url().endsWith('/api/licitaciones/pipeline') ? 1 : 0));
  await page.goto('/#/pipeline');

  // Act: también con el teclado, y sin abrir la ficha
  await botonSubir(page, CASO_B).press('Enter');
  const dialogo = page.getByTestId('subir-presentada-tarjeta');
  await expect(dialogo.getByTestId('subir-presentada-panel-comun')).toBeVisible();
  await expect(dialogo.getByRole('combobox')).toHaveCount(0);
  expect(await desbordeHorizontal(page)).toBeLessThanOrEqual(0);
  const alAbrir = tableros;
  await dialogo.getByLabel('Memoria presentada (PDF o Word)').setInputFiles(PDF);
  await dialogo.getByTestId('subir-presentada-enviar-comun').click();

  // Assert: subida, y el tablero se pide otra vez
  await expect(dialogo).toContainText('Subida como la memoria presentada (v4)');
  await expect.poll(() => tableros).toBeGreaterThan(alAbrir);
  expect(subidas).toHaveLength(1);
  expect(subidas[0]).toContain('Memoria presentada.pdf');
  expect(subidas[0]).not.toContain('name="lote"');
  await dialogo.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await expect(dialogo).toHaveCount(0);
  await expect(page).toHaveURL(/#\/pipeline$/);
});

test('should_ask_which_lot_when_the_specifications_want_a_memory_for_each', async ({ page }) => {
  // Arrange
  await servirFixture(page, 'casoE');
  const subidas = await servirSubida(page, CASO_E);
  await page.goto('/#/pipeline');

  // Act
  await botonSubir(page, CASO_E).click();

  // Assert: nada que subir hasta elegir el lote
  const dialogo = page.getByTestId('subir-presentada-tarjeta');
  const lote = dialogo.getByRole('combobox', { name: /^Lote/ });
  await expect(lote.getByRole('option')).toHaveText([
    'Elige el lote',
    'Lote 2',
    'Lote 4',
    'Una común a todos los lotes',
  ]);
  await expect(dialogo.getByLabel('Memoria presentada (PDF o Word)')).toHaveCount(0);

  // Act: el archivo elegido para un lote no pasa a otro
  await lote.selectOption({ label: 'Lote 2' });
  await dialogo.getByLabel('Memoria presentada (PDF o Word)').setInputFiles(PDF);
  await expect(dialogo).toContainText('Memoria presentada.pdf');
  await lote.selectOption({ label: 'Lote 4' });
  await expect(dialogo).not.toContainText('Memoria presentada.pdf');
  await dialogo.getByLabel('Memoria presentada (PDF o Word)').setInputFiles(PDF);
  await dialogo.getByTestId('subir-presentada-enviar-4').click();

  // Assert
  await expect(dialogo).toContainText('Subida como la memoria presentada (v4)');
  expect(subidas[0]).toMatch(/name="lote"\r\n\r\n4\r\n/);

  // Act: y una común, que va sin lote
  await lote.selectOption({ label: 'Una común a todos los lotes' });
  await dialogo.getByLabel('Memoria presentada (PDF o Word)').setInputFiles(PDF);
  await dialogo.getByTestId('subir-presentada-enviar-comun').click();
  await expect.poll(() => subidas.length).toBe(2);
  expect(subidas[1]).not.toContain('name="lote"');
});

test('should_say_that_the_new_one_replaces_the_one_already_presented', async ({ page }) => {
  // Arrange: el lote 2 ya tiene la suya
  await servirFixture(page, 'casoE');
  const ruta = `/api/licitaciones/licitaciones/${CASO_E}/oferta`;
  const { body } = leerDatos('casoE')[`GET ${ruta}`];
  const memorias = [{ ...body.memorias[0], version: 3, lote: '2', presentada: true }, ...body.memorias];
  await page.route(
    (url) => url.pathname === ruta,
    (route) => route.fulfill({ json: { ...body, memorias } }),
  );
  await servirSubida(page, CASO_E);
  await page.goto('/#/pipeline');

  // Act
  await botonSubir(page, CASO_E).click();
  const dialogo = page.getByTestId('subir-presentada-tarjeta');
  const lote = dialogo.getByRole('combobox', { name: /^Lote/ });
  await lote.selectOption({ label: 'Lote 2' });

  // Assert
  await expect(dialogo).toContainText('Ya hay una presentada (v3). Si subes otra, la sustituye');
  await lote.selectOption({ label: 'Lote 4' });
  await expect(dialogo).not.toContainText('Ya hay una presentada');

  // Act: ya subida, sobra el aviso
  await lote.selectOption({ label: 'Lote 2' });
  await dialogo.getByLabel('Memoria presentada (PDF o Word)').setInputFiles(PDF);
  await dialogo.getByTestId('subir-presentada-enviar-2').click();

  // Assert
  await expect(dialogo).toContainText('Subida como la memoria presentada (v4)');
  await expect(dialogo).not.toContainText('Ya hay una presentada');
});

test('should_warn_that_it_is_not_for_drafts_while_the_offer_is_not_presented', async ({ page }) => {
  // Arrange
  await servirFixture(page, 'casoB');
  const ruta = `/api/licitaciones/licitaciones/${CASO_B}/oferta`;
  const { body } = leerDatos('casoB')[`GET ${ruta}`];
  let cerrada = false;
  await page.route(
    (url) => url.pathname === ruta,
    (route) => route.fulfill({ json: { ...body, presentada_o_vencida: cerrada } }),
  );
  await page.goto('/#/pipeline');
  const dialogo = page.getByTestId('subir-presentada-tarjeta');

  // Act y Assert: en preparación, avisa de lo que se pierde
  await botonSubir(page, CASO_B).click();
  await expect(dialogo).toContainText('Aún no consta como presentada');
  await expect(dialogo).toContainText('las versiones de trabajo se descartan');
  await page.keyboard.press('Escape');

  // Act y Assert: presentada o con el plazo vencido, no
  cerrada = true;
  await botonSubir(page, CASO_B).click();
  await expect(dialogo.getByTestId('subir-presentada-panel-comun')).toBeVisible();
  await expect(dialogo).not.toContainText('Aún no consta como presentada');
});

test('should_not_close_nor_change_lot_while_it_is_uploading', async ({ page }) => {
  // Arrange: el servidor tarda y al final la rechaza
  await servirFixture(page, 'casoE');
  let responder;
  await page.route(
    (url) => url.pathname === rutaSubida(CASO_E),
    async (route) => {
      await new Promise((r) => (responder = r));
      return route.fulfill({ status: 400, json: { error: 'invalid_input', message: 'El PDF no se puede leer.' } });
    },
  );
  await page.goto('/#/pipeline');
  await botonSubir(page, CASO_E).click();
  const dialogo = page.getByTestId('subir-presentada-tarjeta');
  const lote = dialogo.getByRole('combobox', { name: /^Lote/ });
  await lote.selectOption({ label: 'Lote 2' });
  await dialogo.getByLabel('Memoria presentada (PDF o Word)').setInputFiles(PDF);
  await dialogo.getByTestId('subir-presentada-enviar-2').click();
  await expect.poll(() => typeof responder).toBe('function');

  // Act
  await page.keyboard.press('Escape');

  // Assert
  await expect(dialogo.getByRole('button', { name: 'Cancelar' })).toBeDisabled();
  await expect(lote).toBeDisabled();

  // Act: falla, y quien la subía se entera
  responder();

  // Assert
  await expect(dialogo).toContainText('El PDF no se puede leer.');
  await expect(lote).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(dialogo).toHaveCount(0);
});

test('should_say_why_the_presented_memory_cannot_be_uploaded_now', async ({ page }) => {
  await servirFixture(page, 'casoB');
  await page.route(
    (url) => url.pathname === `/api/licitaciones/licitaciones/${CASO_B}/oferta`,
    (route) => route.fulfill({ status: 500, json: { error: 'internal_error', message: 'La base está ocupada.' } }),
  );
  await page.goto('/#/pipeline');

  await botonSubir(page, CASO_B).click();

  await expect(page.getByTestId('subir-presentada-tarjeta')).toContainText('La base está ocupada.');
});

test('should_not_offer_a_reader_to_upload_the_presented_memory', async ({ page }) => {
  await servirFixture(page, 'casoE');
  await entrarComo(page, persona(USUARIOS[2]));

  await page.goto('/#/pipeline');

  await expect(page.getByTestId(`tarjeta-${CASO_E}`)).toBeVisible();
  await expect(botonSubir(page, CASO_E)).toHaveCount(0);
});

test('should_say_that_the_folder_button_opens_drive', async ({ page }) => {
  await servirFixture(page, 'casoE');

  await page.goto('/#/pipeline');

  await expect(page.getByTestId(`tarjeta-drive-${CASO_E}`)).toHaveText('Drive');
});
