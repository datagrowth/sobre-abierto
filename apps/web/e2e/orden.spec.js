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
  // La temática va de 0 a 59 en otro orden; la más alta, la 58.
  afinidad: {
    valor: ((i + 3) * 11 - 1) % TOTAL,
    detalle: `Título: ${i} de 60, lo más parecido es «Encuestas» · CPV: 0 de 40`,
  },
}));
const MEJOR = FILAS.reduce((a, b) => (b.encaje.valor > a.encaje.valor ? b : a));
const MAS_AFIN = FILAS.reduce((a, b) => (b.afinidad.valor > a.afinidad.valor ? b : a));
const PEOR = FILAS.reduce((a, b) => (b.encaje.valor < a.encaje.valor ? b : a));

/** GET /revision que ordena y parte. `porCalibracion`: lo que hace cuando nadie pide orden. Devuelve las consultas pedidas. */
async function servirOrdenable(page, { porCalibracion = 'cierre.asc', tarda = () => 0 } = {}) {
  await servirFixture(page, 'casoE');
  const pedidos = [];
  await page.route(
    (url) => url.pathname === '/api/licitaciones/revision',
    async (route) => {
      const q = new URL(route.request().url()).searchParams;
      pedidos.push(q);
      const [campo, sentido] = (q.get('orden') ?? porCalibracion).split('.');
      const signo = sentido === 'desc' ? -1 : 1;
      const dato = (f) => ({ encaje: f.encaje.valor, tematica: f.afinidad.valor })[campo] ?? Number(f.id.slice(2));
      const filas = [...FILAS].sort((a, b) => (dato(a) - dato(b)) * signo);
      const desde = (Number(q.get('pagina')) - 1) * Number(q.get('limite'));
      await new Promise((r) => setTimeout(r, tarda(q)));
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...{
            total: TOTAL,
            items: filas.slice(desde, desde + Number(q.get('limite'))),
            cuentas: { por_revisar: TOTAL },
            opiniones: {},
          },
          orden: campo === 'cierre' ? 'plazo' : campo,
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
  expect(pedidos.at(-1).get('orden')).toBe('encaje.desc');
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
  expect(pedidos.at(-1).get('orden')).toBeNull();

  // Act
  await pulsar(page, 'Cierre');

  // Assert
  await expect(filasDe(page).first()).toContainText('Oportunidad 1');
  await expect(page.getByTestId('orden-encaje')).toHaveCount(0);
});

test('should_ignore_a_late_answer_to_an_older_order', async ({ page }) => {
  // Arrange: ordenar por encaje tarda más que volver a la fecha
  await servirOrdenable(page, { tarda: (q) => (q.get('orden') === 'encaje.desc' ? 1000 : 0) });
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

// Un aviso en vivo del servidor, como cuando Hermes criba.
const cambiaAlgo = (page) =>
  page.evaluate(() =>
    window.dispatchEvent(new CustomEvent('plataforma', { detail: { tipo: 'licitacion.criba', recurso: 'p-1' } })),
  );

test('should_reload_all_the_rows_seen_in_one_request', async ({ page }) => {
  // Arrange: el servidor calcula el encaje de toda la pestaña en cada petición
  const pedidos = await servirOrdenable(page);
  await page.goto('/#/oportunidades');
  await pulsar(page, 'Encaje');
  await page.getByTestId('lista-ver-mas').click();
  await expect(filasDe(page)).toHaveCount(TOTAL);
  const antes = pedidos.length;

  // Act
  await cambiaAlgo(page);

  // Assert
  await expect.poll(() => pedidos.length).toBeGreaterThan(antes);
  await page.waitForTimeout(300);
  expect(pedidos.slice(antes).map((q) => `${q.get('pagina')} de ${q.get('limite')}`)).toEqual(['1 de 100']);
});

test('should_not_lose_see_more_when_something_changes_before_it_arrives', async ({ page }) => {
  // Arrange
  await servirOrdenable(page, { tarda: () => 400 });
  await page.goto('/#/oportunidades');
  await expect(filasDe(page)).toHaveCount(50);

  // Act
  await page.getByTestId('lista-ver-mas').click();
  await cambiaAlgo(page);

  // Assert
  await expect(filasDe(page)).toHaveCount(TOTAL);
  await page.waitForTimeout(800);
  await expect(filasDe(page)).toHaveCount(TOTAL);
});

test('should_keep_the_chosen_order_when_a_slow_apply_finishes', async ({ page }) => {
  // Arrange: Aplicar tarda, y mientras tanto se pulsa la cabecera
  await servirOrdenable(page);
  await page.route(
    (url) => url.pathname === '/api/licitaciones/oportunidades/p-1',
    async (route) => {
      await new Promise((r) => setTimeout(r, 600));
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    },
  );
  await page.goto('/#/oportunidades');
  await page.getByTestId('aplicar-p-1').click();

  // Act
  await pulsar(page, 'Encaje');
  await expect(page.getByText('está en el Pipeline, en preparación')).toBeVisible();
  await page.waitForTimeout(300);

  // Assert: la cabecera y las filas dicen lo mismo
  await expect(cabecera(page, 'Encaje')).toHaveAttribute('aria-sort', 'descending');
  await expect(filasDe(page).first()).toContainText(MEJOR.titulo);
});

test('should_show_that_the_rows_are_still_the_previous_ones_while_the_new_order_arrives', async ({ page }) => {
  // Arrange
  await servirOrdenable(page, { tarda: (q) => (q.get('orden') ? 700 : 0) });
  await page.goto('/#/oportunidades');
  await expect(filasDe(page)).toHaveCount(50);

  // Act
  await pulsar(page, 'Encaje');

  // Assert
  await expect(page.locator('[aria-busy="true"]').getByTestId('tabla-oportunidades')).toBeVisible();
  await expect(filasDe(page).first()).toContainText(MEJOR.titulo);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
});

test('should_put_the_closest_subject_of_all_first_and_say_why', async ({ page }) => {
  // Arrange
  const pedidos = await servirOrdenable(page);
  await page.goto('/#/oportunidades');
  await expect(filasDe(page)).toHaveCount(50);
  expect(Number(MAS_AFIN.id.slice(2)), 'la más alta no está entre las 50 primeras').toBeGreaterThan(50);

  // Act
  await pulsar(page, 'Temática');

  // Assert
  await expect(filasDe(page).first()).toContainText(MAS_AFIN.titulo);
  await expect(cabecera(page, 'Temática')).toHaveAttribute('aria-sort', 'descending');
  expect(pedidos.at(-1).get('orden')).toBe('tematica.desc');
  const celda = page.getByTestId(`tematica-${MAS_AFIN.id}`);
  await expect(celda).toHaveText('59');
  await expect(celda).toHaveAttribute('title', /lo más parecido es «Encuestas»/);

  // Act: las demás siguen el mismo orden
  await page.getByTestId('lista-ver-mas').click();

  // Assert
  await expect(filasDe(page)).toHaveCount(TOTAL);
  const valores = await page.locator('[data-testid^="tematica-p-"]').allTextContents();
  expect(valores.map(Number)).toEqual(Array.from({ length: TOTAL }, (_, i) => TOTAL - 1 - i));
});

test('should_say_why_a_row_has_no_subject_data', async ({ page }) => {
  // Arrange
  await servirFixture(page, 'casoE');
  const detalle = 'Sin datos: aún no hemos presentado ninguna oferta y no hay CPV con los que comparar.';
  const fila = { ...FILAS[0], afinidad: { valor: null, detalle } };
  await page.route(
    (url) => url.pathname === '/api/licitaciones/revision',
    (route) => route.fulfill({ json: { total: 1, items: [fila], cuentas: {}, opiniones: {}, orden: 'plazo' } }),
  );

  // Act
  await page.goto('/#/oportunidades');

  // Assert
  await expect(page.getByTestId('tematica-p-1')).toHaveText('—');
  await expect(page.getByTestId('tematica-p-1')).toHaveAttribute('title', detalle);
});

test('should_sort_from_the_header_on_a_phone_without_horizontal_scroll @movil', async ({ page }) => {
  await servirOrdenable(page);
  await page.goto('/#/oportunidades');

  await pulsar(page, 'Encaje');

  await expect(filasDe(page).first()).toContainText(MEJOR.titulo);
  expect(await desbordeHorizontal(page)).toBeLessThanOrEqual(0);
});
