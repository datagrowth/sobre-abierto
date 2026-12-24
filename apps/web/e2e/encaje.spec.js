// «Encaje · cómo sale»: cada criterio, con sus puntos sobre el máximo, y un total que se explica con lo que se ve.
import { test, expect } from '@playwright/test';
import { desbordeHorizontal, leerDatos, servirFixture } from './api.js';

const criterio = (clave, etiqueta, peso, valor) => ({
  ...{ clave, etiqueta, peso, valor, detalle: 'De dónde sale', de_hermes: clave === 'tematica' },
});
const NO_ELEGIBLE = {
  valor: 20,
  elegible: false,
  etiqueta: 'no elegible',
  semaforo: { color: 'rojo', motivo: 'No cumplimos un requisito excluyente.' },
  tope: 20,
  componentes: [
    criterio('tematica', 'Tema y opinión de Hermes', 0.3, 70),
    criterio('solvencia', 'Solvencia y medios', 0.2, 83),
    criterio('competencia', 'Competencia', 0.15, 80),
    criterio('economia', 'Economía', 0.15, null),
    criterio('capacidad', 'Capacidad', 0.1, 100),
    criterio('historial', 'Historial', 0.1, 0),
  ],
};

/** La ficha del caso E con ese encaje, abierta en el Resumen. Devuelve la tarjeta. */
async function abrirCon(page, encaje) {
  await servirFixture(page, 'casoE');
  const [clave, { body }] = Object.entries(leerDatos('casoE')).find(([k]) =>
    /^GET \/api\/licitaciones\/licitaciones\/[\w-]+$/.test(k),
  );
  await page.route(
    (url) => url.pathname === clave.slice('GET '.length),
    (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...body, encaje }),
      }),
  );
  await page.goto(`/#/licitacion/${body.id}/resumen`);
  return page.getByTestId('encaje-desglose');
}

test('should_keep_the_eligibility_to_confirm_in_line_with_the_points @movil', async ({ page }) => {
  // Arrange y Act
  const semaforo = { color: 'ambar', motivo: '2 por confirmar.' };
  const tarjeta = await abrirCon(page, {
    ...NO_ELEGIBLE,
    valor: 70,
    elegible: true,
    etiqueta: null,
    semaforo,
    tope: null,
  });

  // Assert: ni se sale de su columna ni la ensancha
  const chip = tarjeta.getByText('Por confirmar', { exact: true });
  await expect(chip).toBeVisible();
  const derecha = async (x) => x.evaluate((n) => n.getBoundingClientRect().right);
  expect(await derecha(chip)).toBeLessThanOrEqual((await derecha(tarjeta.getByTestId('encaje-total'))) + 0.5);
});

test('should_explain_the_encaje_with_the_points_on_screen @movil', async ({ page }) => {
  const tarjeta = await abrirCon(page, NO_ELEGIBLE);

  await expect(tarjeta).toContainText('Encaje 20 · no elegible');
  for (const texto of ['Tope 20', '21 de 30', '16,6 de 20', '12 de 15', 'Sin datos', '10 de 10', '0 de 10'])
    await expect(tarjeta.getByText(texto, { exact: true })).toBeVisible();
  await expect(tarjeta.getByTestId('encaje-total')).toHaveText('Total59,6 de 85 → 20');
  await expect(tarjeta).toContainText('Economía no tiene datos y no cuenta: el máximo baja de 100 a 85.');
  await expect(tarjeta).toContainText('Los puntos darían 70, pero hay un excluyente que no cumplimos');
  expect(await desbordeHorizontal(page)).toBeLessThanOrEqual(0);
});
