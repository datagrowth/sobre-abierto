// El encaje que tendríamos en una desierta: el número en su fila y, al pulsarlo, cómo sale en puntos.
import { test, expect } from '@playwright/test';
import { desbordeHorizontal, servirFixture } from './api.js';

const criterio = (clave, etiqueta, peso, valor, detalle = 'De dónde sale') => ({
  ...{ clave, etiqueta, peso, valor, detalle, de_hermes: false },
});
const ENCAJE = {
  ...{ valor: 72, elegible: true, etiqueta: null, tope: null },
  semaforo: { color: 'ambar', motivo: '1 por confirmar.' },
  componentes: [
    criterio('tematica', 'Temática', 0.35, 64, 'Título: 40 de 60, lo más parecido es «Curso de datos» · CPV: 24 de 40'),
    criterio('solvencia', 'Solvencia y medios', 0.2, 75),
    criterio(
      'hueco',
      'Hueco',
      0.15,
      100,
      'No se presentó nadie · el órgano tiene otros 3 contratos desiertos en 12 meses',
    ),
    criterio('economia', 'Economía', 0.15, null),
    criterio('historial', 'Historial', 0.15, 60),
  ],
};
const desierta = (n, encaje) => ({
  ...{ id: `p-${n}|2`, licitacion_id: `p-${n}`, lote: '2', nombre_lote: 'Formación en IA' },
  ...{ titulo: `Desierta ${n}`, titulo_corto: `Desierta ${n}`, organo: 'Ayuntamiento de Ejemplo' },
  ...{ fecha: '2027-09-14', importe: 52000, ofertas: 0, que_paso: 'No se presentó nadie' },
  ...{ avisar: false, encontrada_id: null, contacto: null, url: null, afinidad: { valor: 64, detalle: 'x' }, encaje },
  seguimiento: { estado: 'sin_contactar', nota: '', quien: null, cuando: null },
});

async function abrir(page) {
  await servirFixture(page, 'casoE');
  const items = [
    desierta(1, ENCAJE),
    desierta(2, { ...ENCAJE, valor: 20, elegible: false, etiqueta: 'no elegible', tope: 20 }),
    desierta(3, null),
  ];
  await page.route(
    (url) => url.pathname === '/api/licitaciones/desiertas',
    (route) => route.fulfill({ json: { total: items.length, items, orden: 'tematica' } }),
  );
  await page.goto('/#/oportunidades/desiertas');
  await expect(page.getByTestId('tabla-desiertas')).toBeVisible();
}

test('should_say_the_fit_we_would_have_and_how_it_adds_up @movil', async ({ page }) => {
  // Arrange
  await abrir(page);
  const boton = page.getByRole('button', { name: 'Encaje 72 de «Desierta 1», lote 2: ver cómo sale' });

  // Act: también con el teclado
  await boton.press('Enter');

  // Assert
  const dialogo = page.getByRole('dialog');
  await expect(dialogo).toContainText('«Desierta 1», lote 2');
  for (const texto of ['Por confirmar', '22,4 de 35', '15 de 20', '15 de 15', 'Sin datos', '9 de 15'])
    await expect(dialogo.getByText(texto, { exact: true })).toBeVisible();
  await expect(dialogo).toContainText('el órgano tiene otros 3 contratos desiertos en 12 meses');
  await expect(dialogo.getByTestId('encaje-total')).toHaveText('Total61,4 de 85 → 72');
  await expect(dialogo).not.toContainText('Hermes');
  expect(await desbordeHorizontal(page)).toBeLessThanOrEqual(0);

  // Act y Assert: al cerrar se vuelve a la fila, sin haber abierto la ficha
  await page.keyboard.press('Escape');
  await expect(dialogo).toHaveCount(0);
  await expect(boton).toBeFocused();
  await expect(page).toHaveURL(/#\/oportunidades\/desiertas$/);
});

test('should_mark_the_ones_we_could_not_bid_for_and_the_ones_without_fit', async ({ page }) => {
  // Arrange y Act
  await abrir(page);

  // Assert
  await expect(page.locator('tr[data-fila="p-2|2"]')).toContainText('no elegible');
  await expect(page.getByRole('button', { name: /^Encaje .* de «Desierta 3»/ })).toHaveCount(0);
  await expect(page.getByTestId('encaje-p-3-2')).toHaveText('—');
  await expect(page.getByRole('columnheader', { name: 'Encaje' }).getByRole('button')).toHaveCount(0);
});
