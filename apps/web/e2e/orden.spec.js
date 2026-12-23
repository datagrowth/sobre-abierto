// Ordenar Oportunidades desde la cabecera. Ordena el servidor, porque la lista llega de 50 en 50: aquí hace de servidor una
// lista de 60 que se ordena y se parte como GET /revision.
import { test, expect } from '@playwright/test';
import { desbordeHorizontal, servirFixture } from './api.js';

const TOTAL = 60;
const encaje = (valor) => ({ valor, elegible: true, etiqueta: null, tope: null, semaforo: null, componentes: [] });
// Por cierre salen de la 1 a la 60. El encaje va de 0 a 59 salteado y la más alta es la 53: no está entre las 50 primeras.
const FILAS = Array.from({ length: TOTAL }, (_, i) => ({
  ...{
    id: `p-${i + 1}`,
    expediente: `EXP-${i + 1}`,
    titulo: `Oportunidad ${i + 1}`,
    titulo_corto: `Oportunidad ${i + 1}`,
  },
  ...{
    organo: 'Ayuntamiento de Ejemplo',
    procedimiento: 'Abierto',
    importe: 40000,
    fecha_solicitud: null,
    estado: 'nueva',
  },
  ...{ fecha_limite: new Date(Date.UTC(2027, 9, 15 + i, 14)).toISOString().slice(0, 19), opinion: 'interesa' },
  ...{ motivo: null, apagada: false, lotes_interes: [], error_proceso: null, valoracion: null },
  encaje: encaje(((i + 8) * 7 - 1) % TOTAL),
}));
const MEJOR = FILAS.reduce((a, b) => (b.encaje.valor > a.encaje.valor ? b : a));
const PEOR = FILAS.reduce((a, b) => (b.encaje.valor < a.encaje.valor ? b : a));

/** GET /revision que ordena y parte. `porCalibracion`: lo que hace cuando nadie pide orden. Devuelve los órdenes pedidos. */
async function servirOrdenable(page, { porCalibracion = 'cierre.asc', tarda = () => 0 } = {}) {
  await servirFixture(page, 'casoE');
  const pedidos = [];
  await page.route(
    (url) => url.pathname === '/api/licitaciones/revision',
    async (route) => {
      const q = new URL(route.request().url()).searchParams;
      pedidos.push(q.get('orden'));
      const [campo, sentido] = (q.get('orden') ?? porCalibracion).split('.');
      const signo = sentido === 'desc' ? -1 : 1;
      const dato = (f) => (campo === 'encaje' ? f.encaje.valor : Number(f.id.slice(2)));
      const filas = [...FILAS].sort((a, b) => (dato(a) - dato(b)) * signo);
      const desde = (Number(q.get('pagina')) - 1) * 50;
      await new Promise((r) => setTimeout(r, tarda(q.get('orden'))));
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...{ total: TOTAL, items: filas.slice(desde, desde + 50), cuentas: { por_revisar: TOTAL }, opiniones: {} },
          orden: campo === 'encaje' ? 'encaje' : 'plazo',
        }),
      });
    },
  );
  return pedidos;
}
const filasDe = (page) => page.getByTestId('tabla-oportunidades').locator('tbody tr');
const cabecera = (page, nombre) => page.getByRole('columnheader', { name: nombre });
const pulsar = (page, nombre) => cabecera(page, nombre).getByRole('button').click();
const encajes = (page) =>
  page.locator('[data-testid^="encaje-p-"] b').evaluateAll((bs) => bs.map((b) => Number(b.textContent)));

test('should_put_the_best_fit_of_all_first_and_keep_the_order_with_see_more', async ({ page }) => {
  // Arrange
  const pedidos = await servirOrdenable(page);
  await page.goto('/#/oportunidades');

  // Assert: por fecha de cierre, y las cabeceras que ordenan lo enseñan antes de pulsarlas
  await expect(filasDe(page).first()).toContainText('Oportunidad 1');
  await expect(cabecera(page, 'Cierre')).toHaveAttribute('aria-sort', 'ascending');
  await expect(cabecera(page, 'Encaje')).toHaveAttribute('aria-sort', 'none');
  await expect(cabecera(page, 'Encaje').locator('svg')).toBeVisible();
  await expect(page.getByText(MEJOR.titulo, { exact: true })).toHaveCount(0);

  // Act
  await pulsar(page, 'Encaje');

  // Assert
  await expect(filasDe(page).first()).toContainText(MEJOR.titulo);
  await expect(cabecera(page, 'Encaje')).toHaveAttribute('aria-sort', 'descending');
  await expect(page.getByTestId('orden-encaje')).toHaveCount(0);
  await expect(page.getByTestId('oportunidades-csv')).toHaveAttribute('href', /orden=encaje\.desc/);

  // Act
  await page.getByTestId('lista-ver-mas').click();

  // Assert
  await expect(filasDe(page)).toHaveCount(TOTAL);
  const vistos = await encajes(page);
  expect(vistos).toEqual([...vistos].sort((a, b) => b - a));
  expect(pedidos.at(-1)).toBe('encaje.desc');
});

test('should_invert_with_the_second_click_and_go_back_to_the_closing_date', async ({ page }) => {
  // Arrange
  await servirOrdenable(page);
  await page.goto('/#/oportunidades');

  // Act y Assert
  await pulsar(page, 'Encaje');
  await expect(filasDe(page).first()).toContainText(MEJOR.titulo);
  await pulsar(page, 'Encaje');
  await expect(filasDe(page).first()).toContainText(PEOR.titulo);
  await expect(cabecera(page, 'Encaje')).toHaveAttribute('aria-sort', 'ascending');
  await pulsar(page, 'Cierre');
  await expect(filasDe(page).first()).toContainText('Oportunidad 1');
  await expect(cabecera(page, 'Cierre')).toHaveAttribute('aria-sort', 'ascending');
});

test('should_remember_the_chosen_order_during_the_session', async ({ page }) => {
  // Arrange
  await servirOrdenable(page);
  await page.goto('/#/oportunidades');
  await pulsar(page, 'Encaje');
  await expect(filasDe(page).first()).toContainText(MEJOR.titulo);

  // Act
  await page.goto('/#/pipeline');
  await expect(page.getByTestId('lista-oportunidades')).toHaveCount(0);
  await page.goto('/#/oportunidades');

  // Assert
  await expect(filasDe(page).first()).toContainText(MEJOR.titulo);
});

test('should_explain_the_order_of_the_calibration_only_when_nobody_has_chosen_one', async ({ page }) => {
  // Arrange
  const pedidos = await servirOrdenable(page, { porCalibracion: 'encaje.desc' });
  await page.goto('/#/oportunidades');

  // Assert
  await expect(page.getByTestId('orden-encaje')).toBeVisible();
  await expect(cabecera(page, 'Encaje')).toHaveAttribute('aria-sort', 'descending');
  expect(pedidos.at(-1)).toBeNull();

  // Act
  await pulsar(page, 'Cierre');

  // Assert
  await expect(filasDe(page).first()).toContainText('Oportunidad 1');
  await expect(page.getByTestId('orden-encaje')).toHaveCount(0);
});

test('should_ignore_a_late_answer_to_an_older_order', async ({ page }) => {
  // Arrange: ordenar por encaje tarda más que volver a la fecha
  await servirOrdenable(page, { tarda: (orden) => (orden === 'encaje.desc' ? 1000 : 0) });
  await page.goto('/#/oportunidades');
  await expect(filasDe(page)).toHaveCount(50);

  // Act
  const tardia = page.waitForResponse((r) => r.url().includes('orden=encaje.desc'));
  await pulsar(page, 'Encaje');
  await pulsar(page, 'Cierre');
  await tardia;

  // Assert
  await page.waitForTimeout(200);
  await expect(filasDe(page).first()).toContainText('Oportunidad 1');
  await expect(cabecera(page, 'Cierre')).toHaveAttribute('aria-sort', 'ascending');
});

test('should_sort_from_the_header_on_a_phone_without_horizontal_scroll @movil', async ({ page }) => {
  await servirOrdenable(page);
  await page.goto('/#/oportunidades');

  await pulsar(page, 'Encaje');

  await expect(filasDe(page).first()).toContainText(MEJOR.titulo);
  expect(await desbordeHorizontal(page)).toBeLessThanOrEqual(0);
});
