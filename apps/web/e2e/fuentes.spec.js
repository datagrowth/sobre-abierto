// Las fuentes además de la PLACSP en la web: lo que aporta cada una y los anuncios del BOE por revisar en Ajustes ›
// Fuentes y filtros, y la procedencia en la ficha de una licitación.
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
async function conFuente(page, fuente) {
  await servirFixture(page, 'casoE');
  const cuerpo = leerDatos('casoE')['GET /api/licitaciones/estado'].body;
  const estado = {
    fase: 'esperando',
    contadores: { total: 0, abiertas: 0, adjudicaciones: 0 },
    fuentes: { [fuente]: { fuente, hasta: '2026-10-23T08:00:00.000Z', cobertura_desde: '2026-09-08T00:00:00+02:00' } },
  };
  await page.route('**/api/licitaciones/estado', (r) =>
    r.fulfill(json({ ...cuerpo, ingesta: { activa: true, error: null, estado } })),
  );
}

async function conBoe(page, modo) {
  await conFuente(page, 'boe');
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

test('should_show_what_reading_a_regional_portal_directly_adds', async ({ page }) => {
  // Arrange
  await conFuente(page, 'madrid');
  const url = 'https://contratos-publicos.comunidad.madrid/contrato-publico/servicio-1';
  const items = [
    {
      id: 'm-1',
      titulo: 'Servicio de datos',
      organo: 'Consejería de Ejemplo',
      url,
      fecha_limite: '2026-11-20T14:00:00',
    },
  ];
  await page.route('**/api/licitaciones/originales/madrid', (r) =>
    r.fulfill(
      json({
        modo: 'comparar',
        desde: '2026-09-23T10:00:00.000Z',
        licitaciones: 412,
        en_placsp: 380,
        recientes: 27,
        solo_aqui: 5,
        adelanto: { licitaciones: 61, horas: 19 },
        en_plazo: { total: 1, items },
      }),
    ),
  );

  // Act
  await page.goto('/#/ajustes/fuentes');

  // Assert
  const madrid = page.getByTestId('directa-madrid');
  await expect(madrid).toContainText('Portal de contratación de la Comunidad de Madrid');
  await expect(madrid).toContainText('sus licitaciones no entran en Oportunidades');
  await expect(madrid).toContainText('19 h');
  await expect(madrid).toContainText('1 licitación en plazo que no está en la PLACSP');
  await expect(madrid.getByRole('link', { name: 'Servicio de datos' })).toHaveAttribute('href', url);
  await expect(page.getByTestId('boe')).toHaveCount(0);
});

test('should_not_mention_the_other_sources_while_they_are_off', async ({ page }) => {
  await servirFixture(page, 'casoE');
  await page.goto('/#/ajustes/fuentes');
  await expect(page.getByTestId('cobertura')).toBeVisible();
  await expect(page.getByTestId('boe')).toHaveCount(0);
  await expect(page.getByTestId(/^directa-/)).toHaveCount(0);
  expect(page.__sinFixture.filter((r) => /boe|originales/.test(r))).toEqual([]);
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

test('should_show_the_download_of_a_recovered_month_moving_on_its_own', async ({ page }) => {
  // Arrange: el ZIP de septiembre baja; el servidor anuncia el tamaño y va por 120 MB.
  await servirFixture(page, 'casoE');
  const { body: cuerpo } = leerDatos('casoE')['GET /api/licitaciones/estado'];
  const MB = 1_048_576;
  let bytes = 120 * MB;
  const pieza = (mes, estado, cambios) => ({
    ...{ mes, desde: `${mes}-01`, hasta: `${mes}-30`, estado, atoms_hechos: 0, entradas: 0, guardadas: 0, bajas: 0 },
    ...{ errores: 0, intentos: 0, bytes: 0, bytes_total: null, error: null },
    ...{ proximo_intento: '2027-10-13T19:00:00.000Z', actualizado_en: '2027-10-13T19:00:00.000Z' },
    ...cambios,
  });
  await page.route('**/api/licitaciones/estado', (r) => {
    const baja = { bytes, bytes_total: 400 * MB, actualizado_en: '2027-10-13T20:34:00.000Z' };
    const piezas = [pieza('2027-08', 'pendiente'), pieza('2027-09', 'descargando', baja)];
    const intervalo = { id: 1, fuente: 'perfiles', desde: '2027-08-01', hasta: '2027-09-30', motivo: 'manual' };
    return r.fulfill(json({ ...cuerpo, recuperaciones_intervalos: [{ ...intervalo, estado: 'descargando', piezas }] }));
  });

  // Act
  await page.goto('/#/ajustes/fuentes');

  // Assert
  const septiembre = page.getByTestId('recuperacion-1-2027-09');
  await expect(septiembre).toContainText('Descargando: 120 MB de 400 MB');
  await expect(septiembre).toContainText(/último avance: 13 oct 2027, 2\d:34/);
  await expect(page.getByText('próximo intento'), 'esa hora ya ha pasado').toHaveCount(0);

  // Act: sin tocar nada
  bytes = 260 * MB;
  await page.clock.fastForward(30_000);

  // Assert
  await expect(septiembre).toContainText('Descargando: 260 MB de 400 MB');
});

test('should_warn_of_the_days_a_source_brought_almost_nothing', async ({ page }) => {
  // Arrange: dos días flojos en una fuente, ninguno en la otra, y su recuperación ya pedida
  await servirFixture(page, 'casoE');
  const { body: cuerpo } = leerDatos('casoE')['GET /api/licitaciones/estado'];
  const revisado = { desde: '2027-07-15', hasta: '2027-10-10', revisada_en: '2027-10-13T05:00:00.000Z' };
  const dias = [
    { dia: '2027-09-14', entradas: 0, habitual: 410 },
    { dia: '2027-09-15', entradas: 31, habitual: 398 },
  ];
  const intervalo = { id: 1, fuente: 'perfiles', desde: '2027-09-01', hasta: '2027-09-30', motivo: 'hueco' };
  await page.route('**/api/licitaciones/estado', (r) =>
    r.fulfill(
      json({
        ...cuerpo,
        huecos_ingesta: [
          { fuente: 'perfiles', ...revisado, dias },
          { fuente: 'agregadas', ...revisado, dias: [] },
        ],
        recuperaciones_intervalos: [{ ...intervalo, estado: 'pendiente', piezas: [] }],
      }),
    ),
  );

  // Act
  await page.goto('/#/ajustes/fuentes');

  // Assert
  const perfiles = page.getByTestId('huecos-perfiles');
  await expect(perfiles).toHaveAttribute('data-tono', 'aviso');
  await expect(perfiles).toContainText('PLACSP (Estado y adheridos)');
  await expect(perfiles).toContainText(
    'mié 15 sept (31; lo normal son unas 398), mar 14 sept (ninguna; lo normal son unas 410).',
  );
  await expect(page.getByTestId('huecos-agregadas')).toContainText(
    'Sin días sospechosos entre el jue 15 jul y el dom 10 oct.',
  );
  await expect(page.getByText('2027-09-01 — 2027-09-30 · días sospechosos')).toBeVisible();
});
