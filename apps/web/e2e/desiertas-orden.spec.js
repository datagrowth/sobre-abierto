// Desiertas por afinidad: la columna «Temática», el orden desde la cabecera y la temática mínima. Ordena y filtra el
// servidor, porque la lista llega de 50 en 50: aquí hace de servidor una lista de 60 que se ordena, se filtra y se parte
// como GET /desiertas.
import { test, expect } from '@playwright/test';
import { desbordeHorizontal, servirFixture } from './api.js';

const TOTAL = 60;
const DETALLE = 'Título: 30 de 60, lo más parecido es «Encuestas a turistas» · CPV: 0 de 40';
// De la más reciente a la más antigua, de la 1 a la 60. La temática va de 0 a 59 y la más alta no está entre las 50 primeras.
const FILAS = Array.from({ length: TOTAL }, (_, i) => ({
  ...{ id: `p-${i + 1}|`, licitacion_id: `p-${i + 1}`, lote: '', nombre_lote: null },
  ...{ titulo: `Desierta ${i + 1}`, titulo_corto: `Desierta ${i + 1}`, organo: 'Ayuntamiento de Ejemplo' },
  ...{ fecha: new Date(Date.UTC(2027, 8, 30 - i)).toISOString().slice(0, 10), importe: 52000, ofertas: 0 },
  ...{ que_paso: 'No se presentó nadie', avisar: false, encontrada_id: null, contacto: null, url: null },
  afinidad: { valor: ((i + 3) * 11 - 1) % TOTAL, detalle: DETALLE },
  seguimiento: { estado: 'sin_contactar', nota: '', quien: null, cuando: null },
}));
const MAS_AFIN = FILAS.find((f) => f.afinidad.valor === TOTAL - 1);

/** GET /desiertas. `sinDatos`: nada que comparar, y sin que nadie pida orden va por fecha. Devuelve las consultas pedidas. */
async function servirDesiertas(page, { sinDatos = false, tarda = () => 0 } = {}) {
  await servirFixture(page, 'casoE');
  const pedidos = [];
  await page.route(
    (url) => url.pathname === '/api/licitaciones/desiertas',
    async (route) => {
      const q = new URL(route.request().url()).searchParams;
      pedidos.push(q);
      const [campo, sentido] = (q.get('orden') ?? (sinDatos ? 'fecha.desc' : 'tematica.desc')).split('.');
      const signo = sentido === 'desc' ? -1 : 1;
      const dato = (f) => (campo === 'fecha' ? Date.parse(f.fecha) : f.afinidad.valor);
      const filas = FILAS.filter((f) => f.afinidad.valor >= Number(q.get('afinidad_min') ?? 0))
        .sort((a, b) => (dato(a) - dato(b)) * signo)
        .map((f) =>
          sinDatos ? { ...f, afinidad: { valor: null, detalle: 'Sin datos: aún no hemos presentado' } } : f,
        );
      const desde = (Number(q.get('pagina')) - 1) * Number(q.get('limite'));
      await new Promise((r) => setTimeout(r, tarda(q)));
      return route.fulfill({
        json: { total: filas.length, items: filas.slice(desde, desde + Number(q.get('limite'))), orden: campo },
      });
    },
  );
  return pedidos;
}
const DESIERTAS = '/#/oportunidades/desiertas';
const filasDe = (page) => page.getByTestId('tabla-desiertas').locator('tbody tr');
const cabecera = (page, nombre) => page.getByRole('columnheader', { name: nombre });
const boton = (page, nombre) => cabecera(page, nombre).getByRole('button');

test('should_put_the_closest_deserted_ones_first_and_keep_the_order_with_see_more', async ({ page }) => {
  // Arrange
  const pedidos = await servirDesiertas(page);

  // Act
  await page.goto(DESIERTAS);

  // Assert: nadie ha pedido orden y la cabecera dice por cuál va
  await expect(filasDe(page).first()).toContainText(MAS_AFIN.titulo);
  expect(pedidos.at(-1).get('orden')).toBeNull();
  await expect(cabecera(page, 'Temática')).toHaveAttribute('aria-sort', 'descending');
  await expect(cabecera(page, 'Fecha')).toHaveAttribute('aria-sort', 'none');
  const celda = page.getByTestId(`tematica-${MAS_AFIN.licitacion_id}-contrato`);
  await expect(celda).toHaveText('59');
  await expect(celda).toHaveAttribute('title', DETALLE);

  // Act
  await page.getByTestId('lista-ver-mas').click();

  // Assert
  await expect(filasDe(page)).toHaveCount(TOTAL);
  const valores = await page.locator('[data-testid^="tematica-p-"]').allTextContents();
  expect(valores.map(Number)).toEqual(Array.from({ length: TOTAL }, (_, i) => TOTAL - 1 - i));
});

test('should_go_back_to_the_date_from_the_header_and_remember_it', async ({ page }) => {
  // Arrange
  const pedidos = await servirDesiertas(page);
  await page.goto(DESIERTAS);

  // Act
  await boton(page, 'Fecha').click();

  // Assert
  await expect(filasDe(page).first()).toContainText('Desierta 1');
  await expect(cabecera(page, 'Fecha')).toHaveAttribute('aria-sort', 'descending');
  expect(pedidos.at(-1).get('orden')).toBe('fecha.desc');

  // Act: va y vuelve; el orden de Desiertas no es el de las demás pestañas
  const deRevision = page.waitForRequest((r) => r.url().includes('/api/licitaciones/revision'));
  await page.goto('/#/oportunidades/descartadas');
  expect((await deRevision).url()).not.toContain('orden=');
  await page.goto(DESIERTAS);

  // Assert
  await expect(filasDe(page).first()).toContainText('Desierta 1');
  await expect(cabecera(page, 'Fecha')).toHaveAttribute('aria-sort', 'descending');
});

test('should_keep_the_focus_on_the_header_while_the_new_order_arrives', async ({ page }) => {
  // Arrange
  await servirDesiertas(page, { tarda: (q) => (q.get('orden') ? 700 : 0) });
  await page.goto(DESIERTAS);
  await expect(filasDe(page)).toHaveCount(50);

  // Act
  await boton(page, 'Fecha').press('Enter');

  // Assert: las filas de antes, apagadas, y nunca sin tabla
  await expect(page.locator('[aria-busy="true"]').getByTestId('tabla-desiertas')).toBeVisible();
  await expect(filasDe(page).first()).toContainText('Desierta 1');
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await expect(boton(page, 'Fecha')).toBeFocused();
});

test('should_show_only_the_ones_over_the_minimum_affinity', async ({ page }) => {
  // Arrange
  const pedidos = await servirDesiertas(page);
  await page.goto(DESIERTAS);
  await expect(page.getByTestId('lista-pie')).toHaveText('50 de 60 desiertas');
  const minimo = page.getByLabel('Temática mínima');
  await expect(minimo).toHaveValue('');
  expect(pedidos.at(-1).has('afinidad_min')).toBe(false);

  // Act
  await minimo.selectOption('40');

  // Assert: el total es el de las que pasan
  await expect(page.getByTestId('lista-pie')).toHaveText('20 desiertas');
  await expect(filasDe(page)).toHaveCount(20);
  expect(pedidos.at(-1).get('afinidad_min')).toBe('40');

  // Act y Assert: no está en las demás pestañas y se vuelve a quitar
  await page.goto('/#/oportunidades/descartadas');
  await expect(minimo).toHaveCount(0);
  await page.goto(DESIERTAS);
  await expect(minimo).toHaveValue('40');
  await minimo.selectOption({ label: 'Cualquiera' });
  await expect(page.getByTestId('lista-pie')).toHaveText('50 de 60 desiertas');
});

test('should_go_by_date_and_say_why_when_there_is_nothing_to_compare_with', async ({ page }) => {
  // Arrange
  await servirDesiertas(page, { sinDatos: true });

  // Act
  await page.goto(DESIERTAS);

  // Assert
  await expect(filasDe(page).first()).toContainText('Desierta 1');
  await expect(cabecera(page, 'Fecha')).toHaveAttribute('aria-sort', 'descending');
  await expect(page.getByTestId('tematica-p-1-contrato')).toHaveText('—');
  await expect(page.getByTestId('tematica-p-1-contrato')).toHaveAttribute('title', /aún no hemos presentado/);
});

test('should_sort_the_deserted_ones_on_a_phone_without_horizontal_scroll @movil', async ({ page }) => {
  await servirDesiertas(page);
  await page.goto(DESIERTAS);

  await boton(page, 'Fecha').click();

  await expect(filasDe(page).first()).toContainText('Desierta 1');
  expect(await desbordeHorizontal(page)).toBeLessThanOrEqual(0);
});
