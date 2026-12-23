// Una añadida a mano y la que ha traído después una fuente pueden ser la misma: lo dicen las dos fichas y la lista, y una
// persona las une o dice que son distintas.
import { test, expect } from '@playwright/test';
import { desbordeHorizontal, entrarComo, leerDatos, persona, servirFixture, USUARIOS } from './api.js';

const OFICIAL = {
  id: 'p-7',
  expediente: 'EJ12/2027',
  titulo: 'Servicio de panel de datos',
  organo: 'Presidencia del Patronato de Turismo de Isla Ejemplo',
  fuente: 'perfiles',
  fecha_limite: '2027-11-20T14:00:00',
};
const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** La ficha del caso E con el aviso, y la de la oficial. Devuelve la ficha con el aviso, que se puede cambiar. */
async function servirDuplicada(page, posibles = [OFICIAL]) {
  await servirFixture(page, 'casoE');
  const [clave, detalle] = Object.entries(leerDatos('casoE')).find(([k]) =>
    /^GET \/api\/licitaciones\/licitaciones\/[\w-]+$/.test(k),
  );
  const f = { ...detalle.body, posibles_duplicadas: posibles };
  await page.route(
    (url) => url.pathname === clave.slice('GET '.length),
    (route) => route.fulfill(json(f)),
  );
  await page.route(
    (url) => url.pathname === `/api/licitaciones/licitaciones/${OFICIAL.id}`,
    (route) => route.fulfill(json({ ...detalle.body, ...OFICIAL, posibles_duplicadas: [] })),
  );
  return f;
}
const alUnir = (page, respuesta) =>
  page.route(
    (url) => url.pathname.endsWith('/unir'),
    (route) => {
      page.__union = route.request().postDataJSON();
      return route.fulfill(respuesta);
    },
  );

test('should_join_both_from_the_notice_and_open_the_one_that_stays @movil', async ({ page }) => {
  // Arrange
  const f = await servirDuplicada(page);
  await alUnir(page, json({ id: OFICIAL.id }));

  // Act
  await page.goto(`/#/licitacion/${f.id}`);

  // Assert: dice cuál es, de dónde ha salido y lleva a ella
  const aviso = page.getByTestId('posible-duplicada');
  await expect(aviso).toContainText('Puede ser la misma que otra que ya está guardada');
  await expect(aviso.getByRole('link', { name: OFICIAL.titulo })).toHaveAttribute('href', '#/licitacion/p-7');
  await expect(aviso).toContainText(`${OFICIAL.organo} · EJ12/2027 · cierre sáb 20 nov`);
  await expect(aviso).toContainText('PLACSP (Estado y adheridos)');
  expect(await desbordeHorizontal(page)).toBeLessThanOrEqual(0);

  // Act: pregunta antes, porque no se puede deshacer
  await aviso.getByRole('button', { name: 'Es la misma: unirlas' }).click();
  await expect(aviso).toContainText('no se puede deshacer');
  expect(page.__union).toBeUndefined();
  await aviso.getByRole('button', { name: 'Unirlas', exact: true }).click();

  // Assert
  await expect(page).toHaveURL(/#\/licitacion\/p-7$/);
  await expect(page.getByTestId('ficha-licitacion')).toContainText(OFICIAL.titulo);
  await expect(page.getByTestId('posible-duplicada')).toHaveCount(0);
  expect(page.__union).toEqual({ otra: OFICIAL.id });
});

test('should_stop_warning_when_a_person_says_they_are_different', async ({ page }) => {
  // Arrange
  const f = await servirDuplicada(page);
  await page.goto(`/#/licitacion/${f.id}`);

  // Act
  const boton = page.getByTestId('posible-duplicada').getByRole('button', { name: 'Son distintas' });
  await expect(boton).toBeVisible();
  f.posibles_duplicadas = [];
  await boton.click();

  // Assert
  await expect(page.getByTestId('posible-duplicada')).toHaveCount(0);
  const [escritura] = page.__escrituras.filter((x) => x.ruta.endsWith('/distinta'));
  expect(escritura).toMatchObject({
    ruta: `/api/licitaciones/licitaciones/${f.id}/distinta`,
    cuerpo: { otra: OFICIAL.id },
  });
});

test('should_say_why_they_cannot_be_joined', async ({ page }) => {
  // Arrange
  const f = await servirDuplicada(page);
  await alUnir(page, json({ error: 'conflicto', message: 'Hay trabajo hecho en las dos.' }, 409));
  await page.goto(`/#/licitacion/${f.id}`);

  // Act
  const aviso = page.getByTestId('posible-duplicada');
  await aviso.getByRole('button', { name: 'Es la misma: unirlas' }).click();
  await aviso.getByRole('button', { name: 'Unirlas', exact: true }).click();

  // Assert
  await expect(aviso.getByText('Hay trabajo hecho en las dos.')).toBeVisible();
  await expect(aviso.getByRole('link', { name: OFICIAL.titulo })).toBeVisible();
});

test('should_let_a_lector_see_the_notice_but_not_decide', async ({ page }) => {
  const f = await servirDuplicada(page, [{ ...OFICIAL, id: 'x-1a2b3c4d5e6f', fuente: 'manual', fecha_limite: null }]);
  await entrarComo(page, persona(USUARIOS[2]));

  await page.goto(`/#/licitacion/${f.id}`);

  const aviso = page.getByTestId('posible-duplicada');
  await expect(aviso).toContainText('la añadió una persona');
  await expect(aviso.getByRole('button', { name: 'Es la misma: unirlas' })).toBeDisabled();
  await expect(aviso.getByRole('button', { name: 'Son distintas' })).toBeDisabled();
});

test('should_keep_an_old_link_up_to_date_with_the_one_that_stayed', async ({ page }) => {
  // Arrange: el enlace es de la que se quitó y el servidor responde con la que queda
  await servirDuplicada(page);
  let lecturas = 0;
  let caida = false;
  const { body } = Object.entries(leerDatos('casoE')).find(([k]) => /licitaciones\/licitaciones\/[\w-]+$/.test(k))[1];
  await page.route(
    (url) => url.pathname === '/api/licitaciones/licitaciones/x-1a2b3c4d5e6f',
    (route) => {
      if (caida) return route.fulfill(json({ message: 'Sin conexión' }, 503));
      lecturas += 1;
      return route.fulfill(json({ ...body, ...OFICIAL, titulo: `Lectura ${lecturas}`, posibles_duplicadas: [] }));
    },
  );
  await page.goto('/#/licitacion/x-1a2b3c4d5e6f');
  await expect(page.getByTestId('ficha-licitacion')).toContainText(/Lectura \d/);
  const antes = lecturas;
  const cambia = () =>
    page.evaluate(
      (recurso) =>
        window.dispatchEvent(new CustomEvent('plataforma', { detail: { tipo: 'licitacion-cambiada', recurso } })),
      OFICIAL.id,
    );

  // Act: Hermes acaba algo de la que queda
  await cambia();

  // Assert
  await expect(page.getByTestId('ficha-licitacion')).toContainText(`Lectura ${antes + 1}`);

  // Act: vuelve a cambiar, pero esta vez no se puede leer
  caida = true;
  await cambia();

  // Assert: la ficha sigue a la vista, con el aviso
  await expect(page.getByText('No se pudo actualizar (Sin conexión)')).toBeVisible();
  await expect(page.getByTestId('ficha-licitacion')).toContainText(`Lectura ${antes + 1}`);
});

test('should_mark_both_in_the_list', async ({ page }) => {
  // Arrange
  await servirFixture(page, 'casoE');
  const fila = {
    ...{ ...OFICIAL, titulo_corto: OFICIAL.titulo, estado: 'nueva', opinion: 'revisar' },
    ...{ lotes_interes: [], encaje: null, valoracion: null },
  };
  await page.route(
    (url) => url.pathname === '/api/licitaciones/revision',
    (route) =>
      route.fulfill(
        json({
          ...{ total: 2, cuentas: { por_revisar: 2 }, opiniones: {}, orden: 'plazo' },
          items: [
            { ...fila, posible_duplicada: true },
            { ...fila, id: 'p-8', posible_duplicada: false },
          ],
        }),
      ),
  );

  // Act
  await page.goto('/#/oportunidades');

  // Assert
  await expect(page.getByTestId('posible-duplicada-p-7')).toHaveText('posible duplicada');
  await expect(page.getByTestId('posible-duplicada-p-8')).toHaveCount(0);
});
