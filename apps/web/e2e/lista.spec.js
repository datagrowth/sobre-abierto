// Oportunidades con una lista sintética de GET /revision sobre el resto de respuestas
// reales (e2e/datos): las cuatro pestañas con sus cuentas, lo que descartó Hermes apagado en Descartadas, Aplicar
// y Descartar con motivo desde la fila, los filtros del prefiltro en la consulta y la ficha en su
// propia página con migas para volver, y «Ver más» pasadas las 50 primeras.
import { test, expect } from '@playwright/test';
import { desbordeHorizontal, entrarComo, persona, servirFixture, USUARIOS } from './api.js';

const CASO_E = 'p-91000080';
const LISTA = '/#/oportunidades';

const fila = (id, extra = {}) => ({
  id,
  expediente: `EXP-${id}`,
  titulo: `Título largo de ${id}`,
  titulo_corto: `Oportunidad ${id}`,
  organo: 'Cabildo',
  procedimiento: 'Abierto',
  estado_placsp: 'En plazo',
  importe: 40000,
  fecha_limite: '2026-10-30T14:00:00',
  fecha_solicitud: null,
  estado: 'nueva',
  opinion: 'interesa',
  motivo: null,
  apagada: false,
  con_ficha: false,
  lotes_interes: [],
  error_proceso: null,
  creada_en: null,
  ...extra,
});
const ITEMS = [
  fila('p-1', {
    opinion: 'descartar',
    apagada: true,
    motivo: 'No es de tu sector',
    estado: 'descartada',
    fecha_limite: '2026-10-27T23:59:00',
  }),
  fila(CASO_E, {
    titulo_corto: 'Formación FFI',
    valoracion: { origen: 'placsp', marcas: [{ tipo: 'solo_precio', lotes: ['2'], texto: 'Solo precio · lote 2' }] },
  }),
  fila('p-3', { opinion: 'revisar', desierta_de: 'p-7|2' }),
];
const CUENTAS = { por_revisar: 3, sin_cribar: 2, errores: 1, descartadas: 31 };

async function servirLista(page) {
  await servirFixture(page, 'casoE');
  const consultas = [];
  await page.route(
    (url) => url.pathname === '/api/licitaciones/revision',
    (route) => {
      consultas.push(new URL(route.request().url()).searchParams);
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          total: ITEMS.length,
          items: ITEMS,
          cuentas: CUENTAS,
          opiniones: { interesa: 1, revisar: 1, descartar: 1 },
        }),
      });
    },
  );
  return consultas;
}

// Una desierta de un lote, sin aviso pedido; `extra` cambia lo que cada test necesite.
const DESIERTA = {
  id: 'p-7|2',
  licitacion_id: 'p-7',
  lote: '2',
  titulo: 'Servicio de formación para personal municipal',
  titulo_corto: 'Formación municipal',
  nombre_lote: 'Formación en IA',
  organo: 'Ayuntamiento de Ejemplo',
  fecha: '2026-09-14',
  importe: 52000,
  ofertas: 2,
  que_paso: 'Se presentaron 2 y ninguna valió',
  avisar: false,
  encontrada_id: null,
  afinidad: { valor: 64, detalle: 'Título: 40 de 60, lo más parecido es «Curso de datos» · CPV: 24 de 40' },
  seguimiento: { estado: 'sin_contactar', nota: '', quien: null, cuando: null },
};

async function servirDesiertas(page, items = [DESIERTA], total = items.length) {
  const consultas = [];
  await page.route(
    (url) => url.pathname === '/api/licitaciones/desiertas',
    (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const q = new URL(route.request().url()).searchParams;
      consultas.push(q);
      const desde = (Number(q.get('pagina')) - 1) * Number(q.get('limite'));
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          total,
          items: items.slice(desde, desde + Number(q.get('limite'))),
          orden: 'tematica',
        }),
      });
    },
  );
  return consultas;
}

test('should_show_the_four_tabs_and_dim_what_hermes_discarded', async ({ page }) => {
  // Arrange
  await servirLista(page);

  // Act
  await page.goto(LISTA);

  // Assert
  for (const [k, n] of Object.entries(CUENTAS))
    await expect(page.getByTestId(`oportunidades-pestana-${k}`)).toContainText(String(n));
  await expect(page.locator('tr[data-fila="p-1"]')).toHaveAttribute('data-apagada', 'true');
  await expect(page.locator('tr[data-fila="p-1"]')).toContainText('No es de tu sector');
  await expect(page.locator(`tr[data-fila="${CASO_E}"]`)).not.toHaveAttribute('data-apagada', 'true');
  await expect(page.getByTestId('aplicar-p-1')).toBeVisible();
  await expect(page.getByTestId('lista-pie')).toHaveText('3 oportunidades');
  await expect(page.getByTestId('oportunidades-pestana-desiertas')).toHaveText('Desiertas');
});

test('should_reload_the_list_twice_at_most_for_a_burst_of_events', async ({ page }) => {
  // Arrange
  const consultas = await servirLista(page);
  await page.goto(LISTA);
  await expect(page.locator(`tr[data-fila="${CASO_E}"]`)).toBeVisible();
  const antes = consultas.length;

  // Act: una criba de 40 avisa una vez por licitación; por el socket llegan de una en una
  await page.evaluate(async () => {
    for (let i = 0; i < 40; i += 1) {
      window.dispatchEvent(new CustomEvent('plataforma', { detail: { tipo: 'licitacion.criba', recurso: `p-${i}` } }));
      await new Promise((r) => setTimeout(r, 10));
    }
  });
  await expect.poll(() => consultas.length - antes).toBe(2);
  await page.waitForTimeout(2000);

  // Assert: una al momento y otra con lo que trajeron las demás
  expect(consultas.length - antes).toBe(2);
});

test('should_mark_a_pending_one_that_looks_like_a_deserted_one_that_someone_followed', async ({ page }) => {
  // Arrange
  await servirLista(page);

  // Act
  await page.goto(LISTA);

  // Assert
  await expect(page.getByTestId('desierta-p-3')).toHaveText('quedó desierta antes');
  await expect(page.locator('[data-testid^="desierta-"]')).toHaveCount(1);
});

test('should_show_and_filter_what_scores_only_the_price', async ({ page }) => {
  // Arrange
  const consultas = await servirLista(page);
  await page.goto(LISTA);

  // Assert
  const etiqueta = page.getByTestId(`valoracion-${CASO_E}-solo_precio`);
  await expect(etiqueta).toHaveText('Solo precio · lote 2');
  await expect(etiqueta).toHaveAttribute('title', /Según los criterios publicados en la PLACSP/);
  await expect(page.locator('[data-testid^="valoracion-"]')).toHaveCount(1);
  await expect(page.getByText('El pliego puede pedir una memoria aunque no la puntúe.')).toBeVisible();

  // Act
  await page.getByLabel('Solo precio', { exact: true }).check();

  // Assert
  await expect.poll(() => consultas.at(-1).get('valoracion')).toBe('solo_precio');
});

test('should_apply_an_opportunity_and_send_it_to_the_pipeline', async ({ page }) => {
  // Arrange
  await servirLista(page);
  await page.goto(LISTA);

  // Act
  await page.getByTestId('aplicar-p-3').click();

  // Assert
  await expect(page.getByText('«Oportunidad p-3» está en el Pipeline, en preparación.')).toBeVisible();
  expect(page.__escrituras).toEqual([
    { metodo: 'PATCH', ruta: '/api/licitaciones/oportunidades/p-3', cuerpo: { estado: 'en_preparacion' } },
  ]);
  await expect(page).toHaveURL(/#\/oportunidades$/, 'aplicar no saca de la lista');
});

test('should_discard_with_a_typed_reason_from_the_row', async ({ page }) => {
  // Arrange
  await servirLista(page);
  await page.goto(LISTA);

  // Act
  await page.getByTestId('descartar-p-3').click();
  const dialogo = page.getByRole('dialog', { name: 'Descartar «Oportunidad p-3»' });
  await dialogo.getByTestId('descarte-tipo').selectOption('encaje');
  await dialogo.getByTestId('descarte-motivo').fill('Es un suministro');
  await dialogo.getByTestId('descarte-confirmar').click();

  // Assert
  await expect(dialogo).toHaveCount(0);
  expect(page.__escrituras).toEqual([
    {
      metodo: 'PATCH',
      ruta: '/api/licitaciones/oportunidades/p-3',
      cuerpo: { estado: 'descartada', motivo_descarte: 'Es un suministro', categoria_descarte: 'encaje' },
    },
  ]);
});

test('should_send_the_prefilter_filters_and_refine_them_without_saving', async ({ page }) => {
  // Arrange
  const consultas = await servirLista(page);
  await page.goto(LISTA);
  await expect(page.getByTestId('tabla-oportunidades')).toBeVisible();

  // Act
  await page.getByRole('group', { name: 'Tipo de contrato' }).getByLabel('Obras').check();
  const comunidades = page.getByTestId('filtro-comunidades');
  await comunidades.getByLabel('Canarias').check();
  await comunidades.getByLabel('Madrid').check();

  // Assert
  await expect.poll(() => consultas.at(-1)?.get('tipos')).toContain('3');
  await expect.poll(() => consultas.at(-1)?.get('comunidad')).toBe('ES70,ES30');
  expect(consultas[0].get('cpv')).toBeTruthy();
  expect(page.__escrituras).toEqual([], 'afinar la lista no toca el prefiltro');
});

// Un prefiltro con lo más ancho que admiten los filtros: CPV con descripción larga y palabras de una pieza.
const CPV_LARGOS = {
  72: 'Servicios TI: consultoría, desarrollo de software, Internet y apoyo',
  79330: 'Servicios estadísticos y de tratamiento de encuestas',
};
const PALABRA_LARGA = 'administraciónelectrónicaymodernizacióndelosserviciospúblicos';

async function servirFiltrosLargos(page) {
  await servirLista(page);
  await page.route(
    (url) => url.pathname === '/api/licitaciones/filtros',
    (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          cpv_prefijos: Object.keys(CPV_LARGOS),
          palabras: ['analítica', PALABRA_LARGA],
          excluir_palabras: [PALABRA_LARGA],
          importe_min: 1000000,
          importe_max: 25000000,
          tipos_contrato: ['2'],
          nuts_prefijos: [],
          excluir_idiomas: [],
          de_ejemplo: false,
        }),
      }),
  );
  await page.route(
    (url) => url.pathname === '/api/licitaciones/cpv',
    (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          cpv: Object.entries(CPV_LARGOS).map(([prefijo, descripcion]) => ({ prefijo, descripcion })),
        }),
      }),
  );
}

/** Lo que se sale por la derecha del hueco de los filtros (la columna de la rejilla, no lo que ellos midan). */
const fueraDeLosFiltros = (page) =>
  page.getByRole('group', { name: 'Filtros' }).evaluate((filtros) => {
    const rejilla = filtros.closest('[data-testid="lista-oportunidades"] > div');
    const hueco = getComputedStyle(rejilla).gridTemplateColumns.split(' ')[0];
    const borde = rejilla.getBoundingClientRect().left + parseFloat(hueco);
    return [...filtros.querySelectorAll('*')]
      .filter((e) => e.getClientRects().length && !e.closest('.sr-only') && e.getBoundingClientRect().right > borde + 1)
      .map((e) => `${e.tagName.toLowerCase()} «${(e.textContent || e.getAttribute('aria-label') || '').slice(0, 40)}»`);
  });

test('should_keep_every_filter_inside_its_column_with_long_labels @movil', async ({ page, isMobile }) => {
  // Arrange
  await servirFiltrosLargos(page);

  // Act
  await page.goto(LISTA);
  if (isMobile) await page.getByText('Filtros', { exact: true }).click();
  await expect(page.getByText(/^72 · Servicios TI/)).toBeVisible();

  // Assert
  expect(await fueraDeLosFiltros(page)).toEqual([]);
});

test('should_keep_the_remove_button_of_a_long_label_within_reach', async ({ page }) => {
  // Arrange
  await servirFiltrosLargos(page);
  await page.goto(LISTA);
  const quitar = page.getByRole('button', { name: `Quitar «${PALABRA_LARGA}» de las palabras clave` });

  // Assert: lo que no cabe se corta con «…» y se lee entero al pasar el ratón
  const texto = page
    .getByRole('group', { name: 'Palabras clave en el título' })
    .getByTitle(PALABRA_LARGA)
    .locator('span')
    .first();
  await expect(texto).toBeVisible();
  expect(await texto.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
  await expect(texto).toHaveCSS('overflow', 'hidden');
  await expect(texto).toHaveCSS('text-overflow', 'ellipsis');

  // Act
  await quitar.click();

  // Assert
  await expect(quitar).toHaveCount(0);
});

test('should_open_the_ficha_in_its_own_page_and_go_back_with_the_breadcrumb', async ({ page }) => {
  // Arrange: la ficha ya no va al lado de la lista; tiene su página con migas.
  await servirLista(page);
  await page.goto(LISTA);

  // Act
  await page.locator(`tr[data-fila="${CASO_E}"]`).click();

  // Assert
  await expect(page).toHaveURL(new RegExp(`#/licitacion/${CASO_E}$`));
  await expect(page.getByTestId('ficha-licitacion')).toBeVisible();
  await expect(page.getByTestId('lista-oportunidades')).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Migas' }).getByRole('button', { name: 'Pipeline' }).click();
  await expect(page).toHaveURL(/#\/pipeline$/);
});

test('should_load_more_than_fifty_with_see_more', async ({ page }) => {
  // Arrange: 120 por revisar, servidas de 50 en 50 como hace el servidor.
  await servirFixture(page, 'casoE');
  const todas = Array.from({ length: 120 }, (_, i) => fila(`p-${1000 + i}`));
  await page.route(
    (url) => url.pathname === '/api/licitaciones/revision',
    (route) => {
      const q = new URL(route.request().url()).searchParams;
      const desde = (Number(q.get('pagina')) - 1) * Number(q.get('limite'));
      const items = todas.slice(desde, desde + Number(q.get('limite')));
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          total: todas.length,
          items,
          cuentas: { ...CUENTAS, por_revisar: 120 },
          opiniones: { interesa: 120 },
        }),
      });
    },
  );
  await page.goto(LISTA);
  await expect(page.getByTestId('lista-pie')).toHaveText('50 de 120 oportunidades');

  // Act
  await page.getByTestId('lista-ver-mas').click();
  await expect(page.getByTestId('lista-pie')).toHaveText('100 de 120 oportunidades');
  await page.getByTestId('lista-ver-mas').click();

  // Assert
  await expect(page.getByTestId('lista-pie')).toHaveText('120 oportunidades');
  await expect(page.locator('tr[data-fila="p-1119"]')).toBeVisible();
  await expect(page.getByTestId('lista-ver-mas')).toHaveCount(0);
});

test('should_list_deserted_contracts_and_ask_to_be_told_if_they_come_back', async ({ page }) => {
  await servirLista(page);
  await servirDesiertas(page);
  await page.goto('/#/oportunidades/desiertas');
  await expect(page.getByTestId('oportunidades-pestana-desiertas')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('oportunidades-pestana-por_revisar')).toContainText('3');
  await expect(page.locator('tr[data-fila="p-7|2"]')).toContainText('Se presentaron 2 y ninguna valió');
  for (const id of ['guardar-busqueda', 'oportunidades-csv', 'buscar-en-pliegos'])
    await expect(page.getByTestId(id)).toHaveCount(0);
  for (const grupo of ['Opinión de Hermes', 'Qué puntúa']) await expect(page.getByText(grupo)).toHaveCount(0);
  await page.getByTestId('avisar-desierta-p-7-2').click();
  await expect(page.getByText('entrará en Por revisar como «quedó desierta antes»')).toBeVisible();
  expect(page.__escrituras).toEqual([
    { metodo: 'POST', ruta: '/api/licitaciones/desiertas/avisar', cuerpo: { licitacion_id: 'p-7', lote: '2' } },
  ]);
});

test('should_show_the_lot_the_date_and_the_amount_of_a_deserted_one_and_open_its_ficha', async ({ page }) => {
  // Arrange
  await servirLista(page);
  await servirDesiertas(page, [
    DESIERTA,
    { ...DESIERTA, id: 'p-8|', licitacion_id: 'p-8', lote: '', nombre_lote: null },
  ]);

  // Act
  await page.goto('/#/oportunidades/desiertas');

  // Assert
  const fila = page.locator('tr[data-fila="p-7|2"]');
  await expect(fila).toContainText('Lote 2 · Formación en IA');
  await expect(fila).toContainText('Ayuntamiento de Ejemplo');
  await expect(fila).toContainText('52.000 €');
  await expect(fila).toContainText('14 sept');
  await expect(page.locator('tr[data-fila="p-8|"]')).not.toContainText('Lote');
  await expect(page.getByTestId('avisar-desierta-p-8-contrato')).toBeVisible();
  await expect(page.getByTestId('lista-pie')).toHaveText('2 desiertas');

  // Act: el título es un botón, también para el teclado.
  await fila.getByRole('button', { name: 'Formación municipal', exact: true }).press('Enter');

  // Assert
  await expect(page).toHaveURL(/#\/licitacion\/p-7$/);
});

// Datos inventados: ni el teléfono ni el correo son de nadie.
const CONTACTO = { telefono: '000 000 000', email: 'contratacion@example.com' };

// Una pulsación en un enlace tel: o mailto: no debe sacar al navegador de la prueba: se cancela la navegación, no el clic.
async function sinAbrirEnlaces(page) {
  await page.evaluate(() =>
    document.addEventListener('click', (e) => e.target.closest?.('a') && e.preventDefault(), true),
  );
}

test('should_show_the_phone_and_the_mail_of_the_body_as_links_that_do_not_open_the_ficha', async ({ page }) => {
  // Arrange
  await servirLista(page);
  await servirDesiertas(page, [{ ...DESIERTA, contacto: CONTACTO, url: 'https://example.com/ficha/p-7' }]);
  await page.goto('/#/oportunidades/desiertas');
  const fila = page.locator('tr[data-fila="p-7|2"]');
  await sinAbrirEnlaces(page);

  // Assert: texto visible, enlaces y nombre accesible con el órgano
  const llamar = fila.getByRole('link', { name: /^Llamar a Ayuntamiento de Ejemplo/ });
  const escribir = fila.getByRole('link', { name: /^Escribir a Ayuntamiento de Ejemplo/ });
  await expect(llamar).toHaveText('000 000 000');
  await expect(llamar).toHaveAttribute('href', 'tel:000000000');
  await expect(escribir).toHaveText('contratacion@example.com');
  await expect(escribir).toHaveAttribute('href', 'mailto:contratacion@example.com');
  await expect(fila.getByTestId('contacto-desierta')).toHaveText('000 000 000 · contratacion@example.com');
  await expect(fila.getByRole('link', { name: 'Ver contacto en la plataforma' })).toHaveCount(0);

  // Act: con el ratón y con el teclado
  await llamar.click();
  await escribir.click();
  await llamar.press('Enter');
  await escribir.press('Enter');

  // Assert: ni una ni otra abre la ficha
  await expect(page).toHaveURL(/#\/oportunidades\/desiertas$/);
});

test('should_show_only_the_one_the_body_published', async ({ page }) => {
  // Arrange
  await servirLista(page);
  await servirDesiertas(page, [
    { ...DESIERTA, contacto: { telefono: null, email: CONTACTO.email } },
    { ...DESIERTA, id: 'p-8|', licitacion_id: 'p-8', lote: '', contacto: { telefono: CONTACTO.telefono, email: null } },
  ]);

  // Act
  await page.goto('/#/oportunidades/desiertas');

  // Assert
  await expect(page.locator('tr[data-fila="p-7|2"]').getByTestId('contacto-desierta')).toHaveText(CONTACTO.email);
  await expect(page.locator('tr[data-fila="p-8|"]').getByTestId('contacto-desierta')).toHaveText(CONTACTO.telefono);
});

test('should_link_to_the_platform_when_the_body_has_no_contact_and_show_nothing_without_a_link', async ({ page }) => {
  // Arrange
  await servirLista(page);
  await servirDesiertas(page, [
    { ...DESIERTA, contacto: null, url: 'https://example.com/ficha/p-7' },
    { ...DESIERTA, id: 'p-8|', licitacion_id: 'p-8', lote: '', contacto: null, url: null },
    { ...DESIERTA, id: 'p-9|', licitacion_id: 'p-9', lote: '', url: 'javascript:alert(1)' },
  ]);
  await page.goto('/#/oportunidades/desiertas');
  await sinAbrirEnlaces(page);

  // Assert
  const enlace = page.locator('tr[data-fila="p-7|2"]').getByRole('link', { name: 'Ver contacto en la plataforma' });
  await expect(enlace).toHaveAttribute('href', 'https://example.com/ficha/p-7');
  await expect(enlace).toHaveAttribute('target', '_blank');
  await expect(enlace).toHaveAttribute('rel', /noopener/);
  for (const id of ['p-8|', 'p-9|']) {
    const otra = page.locator(`tr[data-fila="${id}"]`);
    await expect(otra.getByRole('link')).toHaveCount(0);
    await expect(otra.getByTestId('contacto-desierta')).toHaveCount(0);
  }

  // Act
  await enlace.click();
  await enlace.press('Enter');

  // Assert: tampoco abre la ficha
  await expect(page).toHaveURL(/#\/oportunidades\/desiertas$/);
});

test('should_name_the_contract_in_the_notice_button_and_say_when_it_is_already_on', async ({ page }) => {
  // Arrange
  await servirLista(page);
  await servirDesiertas(page, [DESIERTA, { ...DESIERTA, id: 'p-9|', licitacion_id: 'p-9', lote: '', avisar: true }]);

  // Act
  await page.goto('/#/oportunidades/desiertas');

  // Assert
  const apagado = page.getByRole('button', { name: /^Avisarme si vuelve a salir: «Formación municipal», lote 2/ });
  await expect(apagado).toHaveText('Avisarme');
  const encendido = page.getByTestId('avisar-desierta-p-9-contrato');
  await expect(encendido).toHaveText('Avisando');
  await expect(encendido).toHaveAccessibleName(/^Avisando de «Formación municipal».*quitar el aviso/);
});

test('should_stop_following_a_deserted_one_with_a_second_press', async ({ page }) => {
  // Arrange
  await servirLista(page);
  await servirDesiertas(page, [{ ...DESIERTA, avisar: true }]);
  await page.goto('/#/oportunidades/desiertas');

  // Act
  await page.getByTestId('avisar-desierta-p-7-2').click();

  // Assert
  await expect(page.getByText('Ya no te avisamos de esta desierta.')).toBeVisible();
  expect(page.__escrituras).toEqual([
    { metodo: 'DELETE', ruta: '/api/licitaciones/desiertas/avisar', cuerpo: { licitacion_id: 'p-7', lote: '2' } },
  ]);
});

test('should_link_to_the_new_licitacion_when_a_followed_one_came_back', async ({ page }) => {
  // Arrange
  await servirLista(page);
  await servirDesiertas(page, [{ ...DESIERTA, avisar: true, encontrada_id: 'p-77' }]);
  await page.goto('/#/oportunidades/desiertas');

  // Act
  await page.getByRole('button', { name: 'Ver la nueva licitación de «Formación municipal», lote 2' }).click();

  // Assert
  await expect(page).toHaveURL(/#\/licitacion\/p-77$/);
});

test('should_say_why_the_notice_failed_and_leave_the_button_ready_to_try_again', async ({ page }) => {
  // Arrange
  await servirLista(page);
  await servirDesiertas(page);
  await page.route(
    (url) => url.pathname === '/api/licitaciones/desiertas/avisar',
    (route) =>
      route.fulfill({
        status: 422,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'sin_organo', message: 'La PLACSP no identifica al órgano de este contrato.' }),
      }),
  );
  await page.goto('/#/oportunidades/desiertas');

  // Act
  await page.getByTestId('avisar-desierta-p-7-2').click();

  // Assert
  await expect(page.getByRole('alert')).toContainText('La PLACSP no identifica al órgano de este contrato.');
  await expect(page.getByTestId('avisar-desierta-p-7-2')).toHaveText('Avisarme');
  await expect(page.getByTestId('avisar-desierta-p-7-2')).toBeEnabled();
});

test('should_not_offer_the_notice_to_a_reader', async ({ page }) => {
  // Arrange
  await servirLista(page);
  await servirDesiertas(page);
  await entrarComo(page, persona(USUARIOS[2]));

  // Act
  await page.goto('/#/oportunidades/desiertas');

  // Assert
  await expect(page.getByTestId('avisar-desierta-p-7-2')).toBeDisabled();
});

test('should_say_there_are_none_and_how_to_widen_the_search', async ({ page }) => {
  // Arrange
  await servirLista(page);
  await servirDesiertas(page, []);

  // Act
  await page.goto('/#/oportunidades/desiertas');

  // Assert
  await expect(page.getByText('Ninguna desierta en los últimos 12 meses')).toBeVisible();
  await expect(
    page.getByText('Con estos filtros no queda ninguna. Quita algún filtro o ajusta tus CPV en Ajustes.'),
  ).toBeVisible();
  await expect(page.getByText('Aún no hay oportunidades aquí')).toHaveCount(0);
});

test('should_say_the_request_failed_instead_of_saying_there_are_none', async ({ page }) => {
  // Arrange
  await servirLista(page);
  await page.route(
    (url) => url.pathname === '/api/licitaciones/desiertas',
    (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'fallo', message: 'No se pudo leer la base de datos.' }),
      }),
  );

  // Act
  await page.goto('/#/oportunidades/desiertas');

  // Assert
  await expect(page.getByRole('alert')).toContainText('No se pudo leer la base de datos.');
  await expect(page.getByText('Ninguna desierta en los últimos 12 meses')).toHaveCount(0);
});

test('should_send_the_filters_and_go_back_to_the_first_page_when_they_change', async ({ page }) => {
  // Arrange: 120 desiertas, servidas de 50 en 50.
  await servirLista(page);
  const todas = Array.from({ length: 120 }, (_, i) => ({
    ...DESIERTA,
    id: `p-${1000 + i}|`,
    licitacion_id: `p-${1000 + i}`,
    lote: '',
  }));
  const consultas = await servirDesiertas(page, todas);
  await page.goto('/#/oportunidades/desiertas');
  await expect(page.getByTestId('lista-pie')).toHaveText('50 de 120 desiertas');
  await page.getByTestId('lista-ver-mas').click();
  await expect(page.getByTestId('lista-pie')).toHaveText('100 de 120 desiertas');

  // Act
  await page.getByRole('group', { name: 'Tipo de contrato' }).getByLabel('Obras').check();

  // Assert
  await expect.poll(() => consultas.at(-1).get('tipos')).toContain('3');
  await expect(page.getByTestId('lista-pie')).toHaveText('50 de 120 desiertas');
  expect(consultas.at(-1).get('pagina')).toBe('1');
  expect(consultas.at(-1).has('pestana')).toBe(false);
  expect(consultas.at(-1).has('opinion')).toBe(false);
});

test('should_ask_once_for_all_the_rows_seen_and_announce_how_many_there_are', async ({ page }) => {
  // Arrange
  await servirLista(page);
  const todas = Array.from({ length: 170 }, (_, i) => ({
    ...DESIERTA,
    id: `p-${1000 + i}|`,
    licitacion_id: `p-${1000 + i}`,
    lote: '',
  }));
  const consultas = await servirDesiertas(page, todas);
  await page.goto('/#/oportunidades/desiertas');
  const pie = page.getByRole('status').filter({ hasText: 'desiertas' });
  await expect(pie).toHaveText('50 de 170 desiertas');
  await page.getByTestId('lista-ver-mas').click();
  await expect(pie).toHaveText('100 de 170 desiertas');
  const antes = consultas.length;

  // Act
  await page.getByTestId('lista-ver-mas').click();

  // Assert
  await expect(pie).toHaveText('150 de 170 desiertas');
  expect(consultas.slice(antes).map((q) => [q.get('pagina'), q.get('limite')])).toEqual([['1', '150']]);
  await expect(page.locator('tr[data-fila]')).toHaveCount(150);
});

test('should_ask_to_narrow_the_filters_when_a_thousand_rows_are_not_all', async ({ page }) => {
  // Arrange: el servidor da como mucho 1.000 filas.
  await servirLista(page);
  const filas = (n) =>
    Array.from({ length: n }, (_, i) => ({ ...DESIERTA, id: `p-${i}|`, licitacion_id: `p-${i}`, lote: '' }));
  await servirDesiertas(page, filas(1000), 1234);
  await page.goto('/#/oportunidades/desiertas');
  const pie = page.getByTestId('lista-pie');

  // Act
  for (let vistas = 50; vistas < 1000; vistas += 50) {
    await expect(pie).toHaveText(`${vistas} de 1234 desiertas`);
    await page.getByTestId('lista-ver-mas').click();
  }

  // Assert
  await expect(pie).toHaveText('1000 de 1234 desiertas. Afina los filtros para ver el resto.');
  await expect(page.getByTestId('lista-ver-mas')).toHaveCount(0);
});

test('should_ignore_a_late_answer_to_an_older_search', async ({ page }) => {
  // Arrange: la respuesta a la búsqueda vieja llega después que la de la nueva.
  await servirLista(page);
  await page.route(
    (url) => url.pathname === '/api/licitaciones/desiertas',
    async (route) => {
      const texto = new URL(route.request().url()).searchParams.get('texto');
      const item = {
        ...DESIERTA,
        id: `${texto ?? 'nada'}|`,
        licitacion_id: texto ?? 'nada',
        lote: '',
        titulo_corto: `Contrato ${texto ?? 'nada'}`,
      };
      if (texto === 'vieja') await new Promise((r) => setTimeout(r, 1200));
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ total: 1, items: texto ? [item] : [] }),
      });
    },
  );
  await page.goto('/#/oportunidades/desiertas');
  const buscador = page.getByLabel('Buscar oportunidades');

  // Act
  await buscador.fill('vieja');
  await page.waitForTimeout(450);
  await buscador.fill('nueva');

  // Assert
  await expect(page.getByText('Contrato nueva')).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page.getByText('Contrato nueva')).toBeVisible();
  await expect(page.getByText('Contrato vieja')).toHaveCount(0);
});

test('should_keep_the_tabs_reachable_by_link_and_keyboard', async ({ page }) => {
  // Arrange
  await servirLista(page);
  await servirDesiertas(page);
  await page.goto('/#/oportunidades/descartadas');

  // Act
  await page.getByTestId('oportunidades-pestana-descartadas').focus();
  await page.keyboard.press('ArrowRight');

  // Assert
  await expect(page).toHaveURL(/#\/oportunidades\/desiertas$/);
  await expect(page.getByTestId('oportunidades-pestana-desiertas')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('oportunidades-pestana-desiertas')).toBeFocused();
});

test('should_not_scroll_sideways_at_400px_in_the_deserted_tab', async ({ page }) => {
  // Arrange
  await page.setViewportSize({ width: 400, height: 900 });
  await servirLista(page);
  await servirDesiertas(page, [
    DESIERTA,
    { ...DESIERTA, id: 'p-9|', licitacion_id: 'p-9', lote: '', avisar: true, encontrada_id: 'p-99' },
    {
      ...DESIERTA,
      id: 'p-10|',
      licitacion_id: 'p-10',
      lote: '',
      contacto: {
        telefono: CONTACTO.telefono,
        email: `${'direccionmuylargasinningunsitiodondecortar'.repeat(2)}@example.com`,
      },
    },
    { ...DESIERTA, id: 'p-11|', licitacion_id: 'p-11', lote: '', url: `https://example.com/${'ficha/'.repeat(20)}` },
  ]);

  // Act
  await page.goto('/#/oportunidades/desiertas');
  await expect(page.locator('tr[data-fila="p-10|"]').getByTestId('contacto-desierta')).toBeVisible();

  // Assert
  expect(await desbordeHorizontal(page)).toBeLessThanOrEqual(0);
  // El correo largo (más de 700 px de una línea) se parte y se ve entero dentro de la pantalla.
  const correo = await page
    .locator('tr[data-fila="p-10|"]')
    .getByRole('link', { name: /^Escribir a/ })
    .boundingBox();
  expect(correo.x + correo.width).toBeLessThanOrEqual(400);
});

// El POST de avisar tarda: lo que la persona hace mientras tanto no se pierde cuando termina.
async function servirAvisarLento(page, ms = 1200) {
  await page.route(
    (url) => url.pathname === '/api/licitaciones/desiertas/avisar',
    async (route) => {
      await new Promise((r) => setTimeout(r, ms));
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    },
  );
}

test('should_keep_the_list_of_the_new_search_when_a_slow_notice_finishes_after_changing_it', async ({ page }) => {
  // Arrange
  await servirLista(page);
  await page.route(
    (url) => url.pathname === '/api/licitaciones/desiertas',
    (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const texto = new URL(route.request().url()).searchParams.get('texto');
      const item = texto
        ? { ...DESIERTA, id: `${texto}|`, licitacion_id: texto, lote: '', titulo_corto: `Contrato ${texto}` }
        : DESIERTA;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ total: 1, items: [item] }),
      });
    },
  );
  await servirAvisarLento(page);
  await page.goto('/#/oportunidades/desiertas');
  await page.getByTestId('avisar-desierta-p-7-2').click();

  // Act: mientras viaja el aviso, cambia la búsqueda.
  await page.getByLabel('Buscar oportunidades').fill('nueva');
  await expect(page.getByText('Contrato nueva')).toBeVisible();

  // Assert: cuando termina el aviso, la lista sigue siendo la de la búsqueda nueva.
  await page.waitForTimeout(1800);
  await expect(page.getByText('Contrato nueva')).toBeVisible();
  await expect(page.getByRole('status', { name: 'Cargando desiertas…' })).toHaveCount(0);
});

test('should_show_the_pages_asked_for_when_a_slow_notice_finishes_during_see_more', async ({ page }) => {
  // Arrange: 120 desiertas; las 100 primeras tardan.
  await servirLista(page);
  const todas = Array.from({ length: 120 }, (_, i) => ({
    ...DESIERTA,
    id: `p-${1000 + i}|`,
    licitacion_id: `p-${1000 + i}`,
    lote: '',
  }));
  await page.route(
    (url) => url.pathname === '/api/licitaciones/desiertas',
    async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const q = new URL(route.request().url()).searchParams;
      const desde = (Number(q.get('pagina')) - 1) * Number(q.get('limite'));
      if (q.get('limite') === '100') await new Promise((r) => setTimeout(r, 2500));
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ total: todas.length, items: todas.slice(desde, desde + Number(q.get('limite'))) }),
      });
    },
  );
  await servirAvisarLento(page);
  await page.goto('/#/oportunidades/desiertas');
  await expect(page.getByTestId('lista-pie')).toHaveText('50 de 120 desiertas');

  // Act: se pide el aviso y, antes de que termine, «Ver más».
  await page.getByTestId('avisar-desierta-p-1000-contrato').click();
  await page.getByTestId('lista-ver-mas').click();

  // Assert
  await expect(page.getByTestId('lista-pie')).toHaveText('100 de 120 desiertas', { timeout: 20_000 });
});

test('should_keep_the_rows_seen_when_see_more_fails_and_let_it_be_pressed_again', async ({ page }) => {
  // Arrange: pedir las 100 primeras falla la primera vez.
  await servirLista(page);
  const todas = Array.from({ length: 120 }, (_, i) => ({
    ...DESIERTA,
    id: `p-${1000 + i}|`,
    licitacion_id: `p-${1000 + i}`,
    lote: '',
  }));
  let falla = true;
  await page.route(
    (url) => url.pathname === '/api/licitaciones/desiertas',
    (route) => {
      const q = new URL(route.request().url()).searchParams;
      if (q.get('limite') === '100' && falla) {
        falla = false;
        return route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'fallo', message: 'No se pudo leer la lista.' }),
        });
      }
      const desde = (Number(q.get('pagina')) - 1) * Number(q.get('limite'));
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ total: todas.length, items: todas.slice(desde, desde + Number(q.get('limite'))) }),
      });
    },
  );
  await page.goto('/#/oportunidades/desiertas');
  await expect(page.getByTestId('lista-pie')).toHaveText('50 de 120 desiertas');

  // Act
  await page.getByTestId('lista-ver-mas').click();

  // Assert: las 50 primeras siguen y el error va encima.
  await expect(page.getByRole('alert')).toContainText('No se pudo leer la lista.');
  await expect(page.getByTestId('lista-pie')).toHaveText('50 de 120 desiertas');
  await expect(page.locator('tr[data-fila="p-1000|"]')).toBeVisible();

  // Act: se vuelve a pulsar.
  await page.getByTestId('lista-ver-mas').click();

  // Assert
  await expect(page.getByTestId('lista-pie')).toHaveText('100 de 120 desiertas');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('should_show_each_row_busy_on_its_own_while_two_notices_travel', async ({ page }) => {
  // Arrange
  await servirLista(page);
  await servirDesiertas(page, [DESIERTA, { ...DESIERTA, id: 'p-8|', licitacion_id: 'p-8', lote: '' }]);
  await servirAvisarLento(page, 1500);
  await page.goto('/#/oportunidades/desiertas');

  // Act
  await page.getByTestId('avisar-desierta-p-7-2').click();
  await page.getByTestId('avisar-desierta-p-8-contrato').click();

  // Assert
  await expect(page.getByTestId('avisar-desierta-p-7-2')).toHaveAttribute('aria-busy', 'true');
  await expect(page.getByTestId('avisar-desierta-p-8-contrato')).toHaveAttribute('aria-busy', 'true');
});

test('should_drop_the_notice_of_a_previous_action_when_the_search_changes', async ({ page }) => {
  // Arrange
  await servirLista(page);
  await servirDesiertas(page);
  await page.goto('/#/oportunidades/desiertas');
  await page.getByTestId('avisar-desierta-p-7-2').click();
  await expect(page.getByText(/entrará en Por revisar/)).toBeVisible();

  // Act
  await page.getByLabel('Buscar oportunidades').fill('otra cosa');

  // Assert
  await expect(page.getByText(/entrará en Por revisar/)).toHaveCount(0);
});

test('should_show_that_a_notice_failed_even_if_the_search_has_changed', async ({ page }) => {
  // Arrange: el aviso tarda y falla.
  await servirLista(page);
  const consultas = await servirDesiertas(page);
  let soltar;
  const espera = new Promise((r) => (soltar = r));
  await page.route(
    (url) => url.pathname === '/api/licitaciones/desiertas/avisar',
    async (route) => {
      await espera;
      return route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'fallo', message: 'No se pudo guardar el aviso.' }),
      });
    },
  );
  await page.goto('/#/oportunidades/desiertas');
  await page.getByTestId('avisar-desierta-p-7-2').click();

  // Act: mientras viaja, cambia la búsqueda.
  await page.getByLabel('Buscar oportunidades').fill('otra cosa');
  await expect.poll(() => consultas.at(-1).get('texto')).toBe('otra cosa');
  soltar();

  // Assert
  await expect(page.getByRole('alert')).toContainText('No se pudo guardar el aviso.');
});
