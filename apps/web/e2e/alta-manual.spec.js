// Oportunidades › Añadir a mano: primero se busca si ya está; si no, un formulario corto que acaba en su ficha.
import { test, expect } from '@playwright/test';
import { desbordeHorizontal, entrarComo, leerDatos, persona, servirFixture, USUARIOS } from './api.js';

const LISTA = '/#/oportunidades';
const ENLACE =
  'https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&idEvl=Ab%2B%2FcdEFghIJklMNopQRst%3D%3D';
const GUARDADA = {
  id: 'p-7',
  expediente: 'EJ 12/2027',
  titulo: 'Mantenimiento de faros',
  organo: 'Cabildo de Isla Ejemplo',
  fecha_limite: '2027-11-20T14:00:00',
};

/** encontradas: lo que responde la búsqueda; altas: lo que responde cada alta, en orden. Devuelve lo pedido. */
async function servirAlta(page, encontradas, altas = []) {
  const pedido = { busquedas: [], altas: [] };
  await servirFixture(page, 'casoE');
  await page.route(
    (url) => url.pathname === '/api/licitaciones/alta-manual',
    (route) => {
      const req = route.request();
      const alta = req.method() === 'POST';
      if (alta) pedido.altas.push(req.postDataJSON());
      else pedido.busquedas.push(Object.fromEntries(new URL(req.url()).searchParams));
      const body = alta ? altas[pedido.altas.length - 1] : encontradas;
      return route.fulfill({
        status: body.status ?? (body.nueva ? 201 : 200),
        contentType: 'application/json',
        body: JSON.stringify(body),
      });
    },
  );
  return pedido;
}
const NADA = { por: 'expediente', coincidencias: [], total: 0 };

async function buscar(page, texto) {
  await page.goto(LISTA);
  await page.getByTestId('anadir-a-mano').click();
  const dialogo = page.getByRole('dialog', { name: 'Añadir una licitación a mano' });
  await dialogo.getByLabel('Enlace o número de expediente').fill(texto);
  await dialogo.getByRole('button', { name: 'Buscar' }).click();
  return dialogo;
}

test('should_open_the_tender_that_is_already_stored_with_that_link', async ({ page }) => {
  // Arrange
  const pedido = await servirAlta(page, { por: 'enlace', coincidencias: [GUARDADA], total: 1 });

  // Act
  await buscar(page, ENLACE);

  // Assert
  await expect(page).toHaveURL(/#\/licitacion\/p-7$/);
  expect(pedido.busquedas).toEqual([{ enlace: ENLACE }]);
  expect(pedido.altas).toEqual([]);
});

test('should_add_what_is_not_stored_and_open_its_ficha @movil', async ({ page }) => {
  // Arrange
  const pedido = await servirAlta(page, NADA, [{ nueva: true, id: 'x-1a2b3c4d5e6f' }]);

  // Act
  const dialogo = await buscar(page, 'EJ 12/2027');

  // Assert: sigue con el foco en el formulario y no manda nada incompleto
  await expect(dialogo.getByLabel('Expediente')).toHaveValue('EJ 12/2027');
  await expect(dialogo.getByLabel('Expediente')).toBeFocused();
  await dialogo.getByLabel('Importe sin IVA (€)').fill('mucho');
  await dialogo.getByRole('button', { name: 'Añadir a Por revisar' }).click();
  await expect(dialogo.getByLabel('Título')).toBeFocused();
  await expect(dialogo.getByText('Escribe el título.')).toBeInViewport();
  await expect(dialogo.getByRole('button', { name: 'Añadir a Por revisar' })).toBeInViewport({ ratio: 1 });
  await expect(dialogo.getByText('Escribe solo la cifra')).toBeVisible();
  expect(pedido.altas).toEqual([]);
  expect(await desbordeHorizontal(page)).toBeLessThanOrEqual(0);

  // Act
  await dialogo.getByLabel('Título').fill('Mantenimiento de faros');
  await dialogo.getByLabel('Órgano de contratación').fill('Cabildo de Isla Ejemplo');
  await dialogo.getByLabel('Fin del plazo (hora peninsular)').fill('2027-11-20T14:00');
  await dialogo.getByLabel('Importe sin IVA (€)').fill('45.000,50');
  await dialogo.getByLabel('CPV').fill('72300000-8');
  await dialogo.getByRole('button', { name: 'Añadir a Por revisar' }).click();

  // Assert
  await expect(page).toHaveURL(/#\/licitacion\/x-1a2b3c4d5e6f$/);
  expect(pedido.altas).toEqual([
    {
      ...{ expediente: 'EJ 12/2027', titulo: 'Mantenimiento de faros', organo: 'Cabildo de Isla Ejemplo' },
      ...{ enlace: null, fecha_limite: '2027-11-20T14:00', importe: 45000.5, cpvs: ['72300000-8'], vistas: [] },
    },
  ]);
});

test('should_let_a_person_say_that_the_same_file_number_is_another_tender', async ({ page }) => {
  // Arrange
  const pedido = await servirAlta(page, { ...NADA, coincidencias: [GUARDADA, { ...GUARDADA, id: 'p-8' }], total: 30 }, [
    { nueva: true, id: 'x-1a2b3c4d5e6f' },
  ]);

  // Act
  const dialogo = await buscar(page, 'EJ 12/2027');

  // Assert
  await expect(
    dialogo.getByText('Hay 30 guardadas con ese expediente y estas son las 2 últimas. ¿Es alguna de estas?'),
  ).toBeFocused();
  await expect(dialogo.getByRole('listitem').first()).toContainText(
    'Cabildo de Isla Ejemplo · EJ 12/2027 · cierre sáb 20 nov',
  );

  // Act
  await dialogo.getByRole('button', { name: 'No es ninguna: añadirla' }).click();
  await dialogo.getByLabel('Título').fill('Otro contrato');
  await dialogo.getByLabel('Órgano de contratación').fill('Cabildo de Isla Ejemplo');
  await dialogo.getByRole('button', { name: 'Añadir a Por revisar' }).click();

  // Assert: dice cuáles ha visto, y el servidor mira las demás
  await expect(page).toHaveURL(/#\/licitacion\/x-1a2b3c4d5e6f$/);
  expect(pedido.altas.map((a) => a.vistas)).toEqual([['p-7', 'p-8']]);
});

test('should_ask_again_when_the_form_matches_one_that_the_search_did_not_find', async ({ page }) => {
  // Arrange: ese enlace no está guardado, pero el expediente y el órgano sí
  const pedido = await servirAlta(page, { por: 'enlace', coincidencias: [], total: 0 }, [
    { nueva: false, por: 'expediente', coincidencias: [GUARDADA], total: 1 },
    { nueva: true, id: 'x-1a2b3c4d5e6f' },
  ]);

  // Act
  const dialogo = await buscar(page, ENLACE);
  await expect(dialogo.getByLabel('Enlace a su ficha')).toHaveValue(ENLACE);
  await dialogo.getByLabel('Expediente').fill('EJ 12/2027');
  await dialogo.getByLabel('Título').fill('Mantenimiento de faros');
  await dialogo.getByLabel('Órgano de contratación').fill('Cabildo de Isla Ejemplo');
  await dialogo.getByRole('button', { name: 'Añadir a Por revisar' }).click();
  await dialogo.getByRole('button', { name: 'No es esta: añadirla' }).click();

  // Assert
  await expect(page).toHaveURL(/#\/licitacion\/x-1a2b3c4d5e6f$/);
  expect(pedido.altas.map((a) => a.vistas)).toEqual([[], ['p-7']]);
});

test('should_not_take_a_half_written_deadline_for_no_deadline', async ({ page }) => {
  // Arrange
  const pedido = await servirAlta(page, NADA);
  const dialogo = await buscar(page, 'EJ 12/2027');
  await dialogo.getByLabel('Título').fill('Mantenimiento de faros');
  await dialogo.getByLabel('Órgano de contratación').fill('Cabildo de Isla Ejemplo');

  // Act: la fecha, sin la hora
  const plazo = dialogo.getByLabel('Fin del plazo (hora peninsular)');
  await plazo.click();
  await plazo.pressSequentially('11202027');
  await dialogo.getByRole('button', { name: 'Añadir a Por revisar' }).click();

  // Assert
  await expect(dialogo.getByText('La fecha o la hora están a medias.')).toBeVisible();
  await expect(plazo).toBeFocused();
  expect(pedido.altas).toEqual([]);
});

test('should_say_why_a_link_is_not_accepted_and_keep_what_was_written', async ({ page }) => {
  await servirAlta(page, { status: 400, error: 'invalid_input', message: 'El enlace tiene que ser de la PLACSP.' });

  const dialogo = await buscar(page, 'https://ejemplo.invalid/licitacion/1');

  await expect(dialogo.getByText('El enlace tiene que ser de la PLACSP.')).toBeVisible();
  await expect(dialogo.getByLabel('Enlace o número de expediente')).toHaveValue('https://ejemplo.invalid/licitacion/1');
});

test('should_start_from_what_was_searched_when_nothing_matches', async ({ page }) => {
  // Arrange
  await servirAlta(page, NADA);
  await page.route(
    (url) => url.pathname === '/api/licitaciones/revision',
    (route) => {
      const { body } = leerDatos('casoE')['GET /api/licitaciones/revision'] ?? {};
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...body, cuentas: body?.cuentas ?? {}, total: 0, items: [] }),
      });
    },
  );
  await page.route(
    (url) => url.pathname === '/api/licitaciones/revision/por-que-no-sale',
    (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"total":0,"items":[]}' }),
  );

  // Act
  await page.goto(LISTA);
  await page.getByRole('searchbox', { name: 'Buscar oportunidades' }).fill('EXP 7/2026');
  await page.getByTestId('por-que-anadir').click();

  // Assert
  await expect(page.getByLabel('Enlace o número de expediente')).toHaveValue('EXP 7/2026');
});

test('should_mark_it_in_the_list_and_keep_a_lector_from_adding', async ({ page }) => {
  // Arrange
  await servirFixture(page, 'casoE');
  await entrarComo(page, persona(USUARIOS[2]));
  const fila = { ...GUARDADA, id: 'x-1a2b3c4d5e6f', titulo_corto: GUARDADA.titulo, a_mano: true, estado: 'nueva' };
  await page.route(
    (url) => url.pathname === '/api/licitaciones/revision',
    (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...{ total: 1, cuentas: { por_revisar: 1 }, opiniones: {}, orden: 'plazo' },
          items: [{ ...fila, opinion: 'revisar', lotes_interes: [], encaje: null, valoracion: null }],
        }),
      }),
  );

  // Act
  await page.goto(LISTA);

  // Assert
  await expect(page.getByTestId('a-mano-x-1a2b3c4d5e6f')).toHaveText('añadida a mano');
  await expect(page.getByTestId('anadir-a-mano')).toBeDisabled();
});

test('should_correct_from_its_ficha_what_was_typed', async ({ page }) => {
  // Arrange: la ficha de una que solo se ha añadido a mano
  await servirFixture(page, 'casoE');
  const [clave, detalle] = Object.entries(leerDatos('casoE')).find(([k]) =>
    /^GET \/api\/licitaciones\/licitaciones\/[\w-]+$/.test(k),
  );
  const ruta = clave.slice('GET '.length);
  const manual = { fuente: 'manual', url: null, actualizada_en: '2027-10-13T10:00:00Z' };
  const f = { ...detalle.body, ...{ ...manual, procedencia: [manual], pliegos: [], estado: 'nueva' } };
  await page.route(
    (url) => url.pathname === ruta,
    (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(f) }),
  );
  await page.goto(`/#/licitacion/${f.id}/resumen`);
  await expect(page.getByTestId('procedencia')).toContainText('Añadida a mano: no ha llegado por ninguna fuente');

  // Act
  await page.getByRole('button', { name: 'Corregir los datos' }).click();
  const dialogo = page.getByRole('dialog', { name: 'Corregir los datos' });
  await expect(dialogo.getByLabel('Expediente')).toHaveValue(f.expediente);
  await dialogo.getByLabel('Fin del plazo (hora peninsular)').fill('2027-12-01T09:30');
  await dialogo.getByRole('button', { name: 'Guardar los cambios' }).click();

  // Assert
  await expect(dialogo).toBeHidden();
  const [escritura] = page.__escrituras.filter((x) => x.metodo === 'PUT');
  expect(escritura.ruta).toBe(`/api/licitaciones/alta-manual/${f.id}`);
  expect(escritura.cuerpo).toMatchObject({ titulo: f.titulo, organo: f.organo, fecha_limite: '2027-12-01T09:30' });
});
