// El BOE en la web: el cruce con la PLACSP y los anuncios por revisar en Ajustes › Fuentes y filtros, y la
// procedencia en la ficha de una licitación que solo ha anunciado el BOE.
import { test, expect } from '@playwright/test';
import { leerDatos, servirFixture } from './api.js';

const ANUNCIO = {
  id: 'BOE-B-2026-90002',
  fecha: '2026-10-20',
  titulo: 'Anuncio de licitación de: Junta de Contratación de Ejemplo. Objeto: Servicio de datos.',
  motivo: 'No enlaza a una ficha de la PLACSP.',
  expediente: 'EJ/2026/8',
  fecha_limite: '2026-11-20T14:00:00',
  url: 'https://www.boe.es/diario_boe/txt.php?id=BOE-B-2026-90002',
};
const json = (body) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

// La ingesta en marcha: los contadores y el estado de cada fuente.
const EN_MARCHA = (boe) => ({
  fase: 'esperando',
  contadores: { total: 0, abiertas: 0, adjudicaciones: 0 },
  fuentes: { boe },
});

async function conBoe(page, modo) {
  await servirFixture(page, 'casoE');
  const estado = leerDatos('casoE')['GET /api/licitaciones/estado'].body;
  const boe = { fuente: 'boe', hasta: '2026-10-23T08:00:00.000Z', cobertura_desde: '2026-09-08T00:00:00+02:00' };
  await page.route('**/api/licitaciones/estado', (r) =>
    r.fulfill(json({ ...estado, ingesta: { activa: true, error: null, estado: EN_MARCHA(boe) } })),
  );
  const revisados = [];
  await page.route('**/api/licitaciones/boe', (r) =>
    r.fulfill(
      json({
        modo,
        desde: '2026-09-23',
        anuncios: 119,
        en_placsp: 70,
        parecidas: 9,
        solo_boe: 39,
        sin_leer: 0,
        por_revisar: revisados.length ? { total: 0, items: [] } : { total: 1, items: [ANUNCIO] },
      }),
    ),
  );
  await page.route('**/api/licitaciones/boe/anuncios/*/revisado', (r) => {
    revisados.push(new URL(r.request().url()).pathname.split('/').at(-2));
    return r.fulfill(json({ id: ANUNCIO.id }));
  });
  return revisados;
}

test('should_show_what_the_gazette_adds_and_clear_a_reviewed_notice', async ({ page }) => {
  // Arrange
  const revisados = await conBoe(page, 'comparar');

  // Act
  await page.goto('/#/ajustes/fuentes');

  // Assert
  const boe = page.getByTestId('boe');
  await expect(boe).toContainText('sus licitaciones no entran en Oportunidades');
  await expect(page.getByTestId('boe-cruce')).toContainText('39');
  await expect(boe.getByRole('link', { name: ANUNCIO.titulo })).toHaveAttribute('href', ANUNCIO.url);
  await expect(page.getByRole('option', { name: /BOE/ }), 'el BOE no tiene intervalos que recuperar').toHaveCount(0);

  await page.getByTestId(`boe-revisado-${ANUNCIO.id}`).click();
  await expect(boe).toContainText('No hay anuncios por revisar.');
  expect(revisados).toEqual([ANUNCIO.id]);
});

test('should_not_mention_the_gazette_while_it_is_off', async ({ page }) => {
  await servirFixture(page, 'casoE');
  await page.goto('/#/ajustes/fuentes');
  await expect(page.getByTestId('cobertura')).toBeVisible();
  await expect(page.getByTestId('boe')).toHaveCount(0);
  expect(page.__sinFixture.filter((r) => r.includes('/boe'))).toEqual([]);
});

test('should_say_on_the_tender_page_that_only_the_gazette_announced_it', async ({ page }) => {
  // Arrange
  await servirFixture(page, 'casoE');
  const datos = leerDatos('casoE');
  const ruta = Object.keys(datos).find((k) => /^GET \/api\/licitaciones\/licitaciones\/[^/]+$/.test(k));
  const id = ruta.split('/').pop();
  const ficha = {
    ...datos[ruta].body,
    fuente: 'boe',
    url: 'https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion',
    procedencia: [{ fuente: 'boe', url: ANUNCIO.url, actualizada_en: '2026-10-20T00:00:00+02:00' }],
  };
  await page.route(`**/api/licitaciones/licitaciones/${id}`, (r) => r.fulfill(json(ficha)));

  // Act
  await page.goto(`/#/licitaciones/oportunidades/${encodeURIComponent(id)}/resumen`);

  // Assert
  const linea = page.getByTestId('procedencia');
  await expect(linea).toContainText('solo la ha anunciado el BOE');
  await expect(linea.getByRole('link', { name: 'Anuncio en el BOE' })).toHaveAttribute('href', ANUNCIO.url);
});
