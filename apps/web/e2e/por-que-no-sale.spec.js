// Oportunidades con texto escrito y sin resultados: está en otra lista, la dejó fuera un filtro o nunca llegó.
import { test, expect } from '@playwright/test';
import { desbordeHorizontal, servirFixture } from './api.js';

const LISTA = '/#/oportunidades';
const VACIA = {
  total: 0,
  items: [],
  cuentas: { por_revisar: 0, sin_cribar: 0, errores: 0, descartadas: 1 },
  opiniones: { interesa: 0, revisar: 0, descartar: 0 },
  orden: 'plazo',
};
const guardada = (id, lugar, extra = {}) => ({
  ...{ id, titulo: `Mantenimiento de faros ${id}`, organo: 'Cabildo de Isla Ejemplo', expediente: `EXP-${id}` },
  ...{ lugar, pestana: null, motivos: [] },
  ...extra,
});

/** Una lista vacía y lo que el servidor sabe de lo buscado. Devuelve las consultas que se han pedido explicar. */
async function servirSinResultados(page, items, total = items.length) {
  const consultas = [];
  const json = (route, cuerpo) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(cuerpo) });
  await servirFixture(page, 'casoE');
  await page.route(
    (url) => url.pathname === '/api/licitaciones/revision',
    (route) => json(route, VACIA),
  );
  await page.route(
    (url) => url.pathname === '/api/licitaciones/revision/por-que-no-sale',
    (route) => {
      consultas.push(new URL(route.request().url()).searchParams);
      return json(route, { total, items });
    },
  );
  return consultas;
}

async function buscar(page, texto) {
  await page.goto(LISTA);
  await page.getByRole('searchbox', { name: 'Buscar oportunidades' }).fill(texto);
}

test('should_link_to_the_tab_or_the_pipeline_where_the_tender_is', async ({ page }) => {
  // Arrange
  const consultas = await servirSinResultados(page, [
    guardada('p-1', 'pestana', { pestana: 'descartadas' }),
    guardada('p-2', 'pipeline'),
  ]);

  // Act
  await buscar(page, 'faros');

  // Assert: se explica la misma búsqueda, con sus filtros
  await expect(page.getByRole('heading', { name: '«faros» no sale aquí, pero hay 2 guardadas' })).toBeVisible();
  await expect(page.getByTestId('por-que-p-1')).toHaveText('Está en Descartadas.');
  await expect(page.getByTestId('por-que-p-2')).toHaveText('Está en el Pipeline.');
  expect(consultas.at(-1).get('texto')).toBe('faros');
  expect(consultas.at(-1).get('pestana')).toBe('por_revisar');
  expect(consultas.at(-1).get('cpv')).toBeTruthy();

  // Act y Assert: cada enlace lleva a su sitio, y la búsqueda sigue escrita
  await page.getByRole('button', { name: 'Ver en Descartadas' }).click();
  await expect(page).toHaveURL(/#\/oportunidades\/descartadas$/);
  await expect(page.getByRole('searchbox', { name: 'Buscar oportunidades' })).toHaveValue('faros');
  await page.getByRole('button', { name: 'Ver el Pipeline' }).click();
  await expect(page).toHaveURL(/#\/pipeline$/);
});

test('should_name_the_filter_that_left_it_out_and_open_its_ficha @movil', async ({ page }) => {
  // Arrange: una fuera por los filtros de Ajustes y otra escondida por los de la pantalla
  await servirSinResultados(page, [
    guardada('p-3', 'fuera', { motivos: [{ codigo: 'tipo', valor: 'Obras' }] }),
    guardada('p-4', 'oculta', { pestana: 'por_revisar', motivos: [{ codigo: 'comunidad', valor: 'ES300' }] }),
  ]);

  // Act
  await buscar(page, 'faros');

  // Assert
  await expect(page.getByTestId('por-que-p-3')).toHaveText(
    'La tenemos, pero los filtros de Ajustes la dejan fuera: es un contrato de tipo «Obras».',
  );
  await expect(page.getByTestId('por-que-p-4')).toHaveText(
    'Está en Por revisar, pero la esconden los filtros de esta pantalla: es de Madrid.',
  );
  expect(await desbordeHorizontal(page)).toBeLessThanOrEqual(0);

  // Act
  await page.getByRole('button', { name: 'Mantenimiento de faros p-3' }).click();

  // Assert
  await expect(page).toHaveURL(/#\/licitacion\/p-3$/);
});

test('should_not_say_it_never_arrived_when_there_are_more_than_the_ones_shown', async ({ page }) => {
  // Arrange
  await servirSinResultados(page, [guardada('p-1', 'presentadas'), guardada('p-2', 'pipeline')], 8);

  // Act
  await buscar(page, 'faros');

  // Assert: la que se busca puede ser cualquiera de las otras seis
  const aviso = page.getByTestId('por-que-no-sale');
  await expect(aviso).toContainText('Estas son las 2 primeras. Afina el texto para ver otras.');
  await expect(aviso).not.toContainText('recibido');
  await expect(aviso.getByRole('button', { name: 'Recuperar un intervalo' })).toHaveCount(0);

  // Act y Assert: lo ya resuelto se ve en Presentadas, no en el tablero
  await aviso.getByRole('button', { name: 'Ver Presentadas' }).click();
  await expect(page).toHaveURL(/#\/pipeline\/presentadas$/);
});

test('should_say_it_never_arrived_and_where_to_recover_it', async ({ page }) => {
  // Arrange
  await servirSinResultados(page, []);

  // Act
  await buscar(page, 'EXP 7/2026');

  // Assert
  const aviso = page.getByTestId('por-que-no-sale');
  await expect(aviso.getByRole('heading')).toHaveText('No hay ninguna licitación guardada con «EXP 7/2026»');
  await aviso.getByRole('button', { name: 'Recuperar un intervalo' }).click();
  await expect(page).toHaveURL(/#\/ajustes\/fuentes$/);
});

test('should_keep_the_usual_message_when_nothing_was_written', async ({ page }) => {
  // Arrange
  const consultas = await servirSinResultados(page, [guardada('p-1', 'pipeline')]);

  // Act
  await page.goto(LISTA);

  // Assert
  await expect(page.getByRole('heading', { name: 'Aún no hay oportunidades aquí' })).toBeVisible();
  expect(consultas).toEqual([]);
});

test('should_say_the_explanation_failed_instead_of_saying_it_never_arrived', async ({ page }) => {
  // Arrange
  await servirSinResultados(page, []);
  await page.route(
    (url) => url.pathname === '/api/licitaciones/revision/por-que-no-sale',
    (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"internal_error"}' }),
  );

  // Act
  await buscar(page, 'faros');

  // Assert
  await expect(page.getByRole('alert')).toContainText('No sale nada con «faros», y no se ha podido mirar por qué');
  await expect(page.getByText('No hay ninguna licitación guardada')).toHaveCount(0);
});

test('should_keep_the_explanation_when_the_answer_to_an_older_search_arrives_late', async ({ page }) => {
  // Arrange: la lista de «fa» tarda más que la de «faros»
  await servirSinResultados(page, [guardada('p-1', 'pipeline')]);
  let soltar;
  const espera = new Promise((r) => (soltar = r));
  await page.route(
    (url) => url.pathname === '/api/licitaciones/revision' && url.searchParams.get('texto') === 'fa',
    async (route) => {
      await espera;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(VACIA) });
    },
  );
  const deFa = (r) => r.url().includes('/revision?') && new URL(r.url()).searchParams.get('texto') === 'fa';
  const pedida = page.waitForRequest(deFa);
  await buscar(page, 'fa');
  await pedida;
  await page.getByRole('searchbox', { name: 'Buscar oportunidades' }).fill('faros');
  await expect(page.getByTestId('por-que-p-1')).toBeVisible();

  // Act
  const tardia = page.waitForResponse(deFa);
  soltar();
  await (await tardia).finished();

  // Assert
  await expect(page.getByText('Buscando…')).toHaveCount(0);
  await expect(page.getByTestId('por-que-p-1')).toBeVisible();
});
