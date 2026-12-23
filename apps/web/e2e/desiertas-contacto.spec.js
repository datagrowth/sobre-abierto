// El contacto con el órgano de una desierta: cómo va, quién lo apuntó y si ya se le ha escrito por otra. Aquí hace de
// servidor una lista que guarda lo que se apunta y responde como PUT /desiertas/contacto. Datos inventados.
import { test, expect } from '@playwright/test';
import { desbordeHorizontal, entrarComo, persona, servirFixture, USUARIOS } from './api.js';

const SIN_CONTACTAR = { estado: 'sin_contactar', nota: '', quien: null, cuando: null };
const RESPONDIO = {
  ...{ estado: 'respondio', nota: 'La sacan otra vez en enero', quien: 'Elisa Editora' },
  cuando: '2027-10-01T09:30:00.000Z',
};
const POR_OTRA = {
  ...{ licitacion_id: 'p-2', lote: '', titulo_corto: 'Desierta 2', organo: 'Ayuntamiento de Ejemplo' },
  ...{ estado: RESPONDIO.estado, quien: RESPONDIO.quien, cuando: RESPONDIO.cuando },
};
const desierta = (n, cambios) => ({
  ...{ id: `p-${n}|`, licitacion_id: `p-${n}`, lote: '', nombre_lote: null },
  ...{ titulo: `Desierta ${n}`, titulo_corto: `Desierta ${n}`, organo: 'Ayuntamiento de Ejemplo' },
  ...{ fecha: '2027-09-14', importe: 52000, ofertas: 0, que_paso: 'No se presentó nadie', url: null },
  ...{ avisar: false, encontrada_id: null, afinidad: { valor: 64, detalle: 'x' }, encaje: null },
  ...{ contacto: { telefono: '000 000 000', email: 'contratacion@example.com' } },
  ...{ seguimiento: SIN_CONTACTAR, ya_contactado: null, ...cambios },
});

async function abrir(page, { usuario } = {}) {
  await servirFixture(page, 'casoE');
  if (usuario) await entrarComo(page, persona(usuario));
  const servidor = {
    filas: [desierta(1, { ya_contactado: POR_OTRA }), desierta(2, { seguimiento: RESPONDIO }), desierta(3)],
    pedidos: [],
    guardados: [],
  };
  await page.route(
    (url) => url.pathname === '/api/licitaciones/desiertas',
    (route) => {
      const q = new URL(route.request().url()).searchParams;
      servidor.pedidos.push(q);
      const estados = q.get('contacto')?.split(',');
      const items = servidor.filas.filter((f) => !estados || estados.includes(f.seguimiento.estado));
      return route.fulfill({ json: { total: items.length, items, orden: 'tematica' } });
    },
  );
  await page.route(
    (url) => url.pathname === '/api/licitaciones/desiertas/contacto',
    async (route) => {
      const leida = new URL(route.request().url()).searchParams.get('licitacion_id');
      const cambio = route.request().postDataJSON();
      const fila = servidor.filas.find((f) => f.licitacion_id === (cambio?.licitacion_id ?? leida));
      if (!cambio) return route.fulfill({ json: fila.seguimiento });
      await servidor.antesDeGuardar?.();
      if (fila.seguimiento.cuando !== cambio.visto)
        return route.fulfill({ status: 409, json: { error: 'conflicto', message: 'Elisa Editora lo ha cambiado.' } });
      servidor.guardados.push(cambio);
      const { estado, nota } = cambio;
      fila.seguimiento = { estado, nota, quien: 'Ana Admin', cuando: '2027-10-13T20:34:59.000Z' };
      return route.fulfill({ json: fila.seguimiento });
    },
  );
  await page.goto('/#/oportunidades/desiertas');
  await expect(page.getByTestId('tabla-desiertas')).toBeVisible();
  return servidor;
}
const boton = (page, n, estado) =>
  page.getByRole('button', { name: `${estado}: contacto con el órgano de «Desierta ${n}»` });
const dialogo = (page) => page.getByTestId('desierta-contacto');
const estadoDe = (page) => dialogo(page).getByLabel('Cómo va');
const notaDe = (page) => dialogo(page).getByLabel('Nota');
const guardar = (page) => dialogo(page).getByTestId('guardar-contacto');

test('should_write_down_how_the_contact_goes_with_who_and_when @movil', async ({ page }) => {
  // Arrange
  const servidor = await abrir(page);

  // Act: también con el teclado
  await boton(page, 3, 'Sin contactar').press('Enter');
  await expect(dialogo(page)).toContainText('La aplicación no envía nada');
  await expect(dialogo(page).getByRole('link', { name: /contratacion@example\.com/ })).toBeVisible();
  expect(await desbordeHorizontal(page)).toBeLessThanOrEqual(0);
  await estadoDe(page).selectOption('contactado');
  await notaDe(page).fill('Llamar otra vez el lunes');
  await guardar(page).click();

  // Assert
  await expect(dialogo(page)).toBeHidden();
  expect(servidor.guardados).toEqual([
    { licitacion_id: 'p-3', lote: '', estado: 'contactado', nota: 'Llamar otra vez el lunes', visto: null },
  ]);
  await expect(boton(page, 3, 'Contactado')).toBeVisible();
  await expect(page.getByTestId('contacto-estado-p-3-contrato')).toContainText('Ana Admin');
  await expect(page.getByTestId('contacto-estado-p-3-contrato')).toContainText('13 oct');
  expect(await desbordeHorizontal(page)).toBeLessThanOrEqual(0);
});

test('should_warn_that_the_body_was_already_contacted_about_another_one', async ({ page }) => {
  await abrir(page);

  await expect(page.getByTestId('ya-contactado-p-1-contrato')).toHaveText('Ya contactado por otra desierta');
  await expect(page.getByTestId('ya-contactado-p-3-contrato')).toHaveCount(0);

  await boton(page, 1, 'Sin contactar').click();
  await expect(dialogo(page)).toContainText('Ya se ha contactado con este órgano por «Desierta 2»: Respondió');
  await expect(dialogo(page)).toContainText('Elisa Editora');
});

test('should_say_which_lot_was_contacted_when_it_is_the_same_contract', async ({ page }) => {
  const servidor = await abrir(page);
  servidor.filas[0].ya_contactado = { ...POR_OTRA, licitacion_id: 'p-1', lote: '2', titulo_corto: 'Desierta 1' };
  await page.reload();

  await boton(page, 1, 'Sin contactar').click();

  await expect(dialogo(page)).toContainText('por «Desierta 1», lote 2: Respondió');
});

test('should_name_the_other_body_when_it_is_not_written_the_same', async ({ page }) => {
  const servidor = await abrir(page);
  servidor.filas[0].ya_contactado = { ...POR_OTRA, organo: 'Alcaldía del Ayuntamiento de Ejemplo' };
  await page.reload();

  await boton(page, 1, 'Sin contactar').click();

  await expect(dialogo(page)).toContainText('por «Desierta 2» (Alcaldía del Ayuntamiento de Ejemplo): Respondió');
});

test('should_filter_by_how_the_contact_goes_only_in_the_deserted_ones', async ({ page }) => {
  // Arrange
  const servidor = await abrir(page);
  const filtro = page.getByRole('group', { name: 'Filtros' }).getByLabel('Respondió');
  expect(servidor.pedidos.at(-1).has('contacto')).toBe(false);

  // Act
  await filtro.check();

  // Assert
  await expect(page.getByTestId('tabla-desiertas').locator('tbody tr')).toHaveCount(1);
  expect(servidor.pedidos.at(-1).get('contacto')).toBe('respondio');
  await page.getByRole('tab', { name: 'Por revisar' }).click();
  await expect(filtro).toHaveCount(0);
});

test('should_only_let_a_reader_look', async ({ page }) => {
  await abrir(page, { usuario: USUARIOS[2] });

  await boton(page, 2, 'Respondió').click();

  await expect(estadoDe(page)).toBeDisabled();
  await expect(notaDe(page)).toHaveValue('La sacan otra vez en enero');
  await expect(notaDe(page)).not.toBeEditable();
  await expect(guardar(page)).toBeDisabled();
});

test('should_keep_what_was_typed_and_show_what_another_person_saved_meanwhile', async ({ page }) => {
  // Arrange: con el diálogo abierto, otra persona lo cambia
  const servidor = await abrir(page);
  await boton(page, 3, 'Sin contactar').click();
  await estadoDe(page).selectOption('contactado');
  await notaDe(page).fill('He escrito hoy');
  servidor.filas[2].seguimiento = RESPONDIO;

  // Act
  await guardar(page).click();

  // Assert: no se pisa, se ve lo suyo y lo mío sigue escrito
  const aviso = dialogo(page).getByRole('alert');
  await expect(aviso).toContainText('Elisa Editora lo ha cambiado mientras lo tenías abierto');
  await expect(aviso).toContainText('Respondió');
  await expect(aviso).toContainText('La sacan otra vez en enero');
  await expect(notaDe(page)).toHaveValue('He escrito hoy');
  expect(servidor.guardados).toEqual([]);

  // Act: con lo suyo a la vista, guarda lo mío
  await guardar(page).click();

  // Assert
  await expect(dialogo(page)).toBeHidden();
  expect(servidor.guardados.at(-1)).toMatchObject({ nota: 'He escrito hoy', visto: RESPONDIO.cuando });
});

test('should_show_what_another_person_saved_even_if_the_filter_takes_the_row_away', async ({ page }) => {
  // Arrange: solo se ven las que están sin contactar; otra persona contacta con una mientras la tengo abierta
  const servidor = await abrir(page);
  await page.getByRole('group', { name: 'Filtros' }).getByLabel('Sin contactar').check();
  await expect(page.getByTestId('tabla-desiertas').locator('tbody tr')).toHaveCount(2);
  await boton(page, 3, 'Sin contactar').click();
  await notaDe(page).fill('He escrito hoy');
  servidor.filas[2].seguimiento = RESPONDIO;

  // Act
  await guardar(page).click();

  // Assert: la fila ya no sale, pero se ve lo que puso
  await expect(page.getByTestId('tabla-desiertas').locator('tbody tr')).toHaveCount(1);
  await expect(dialogo(page).getByRole('alert')).toContainText('La sacan otra vez en enero');
  await expect(notaDe(page)).toHaveValue('He escrito hoy');

  // Act: y se puede guardar lo mío
  await guardar(page).click();

  // Assert
  await expect(dialogo(page)).toBeHidden();
  expect(servidor.guardados.at(-1)).toMatchObject({ nota: 'He escrito hoy', visto: RESPONDIO.cuando });
});

test('should_not_close_while_it_is_being_saved', async ({ page }) => {
  // Arrange: el servidor tarda
  const servidor = await abrir(page);
  let seguir;
  servidor.antesDeGuardar = () => new Promise((r) => (seguir = r));
  await boton(page, 3, 'Sin contactar').click();
  await notaDe(page).fill('Preguntar en enero');
  await guardar(page).click();
  await expect.poll(() => typeof seguir).toBe('function');

  // Act
  await page.keyboard.press('Escape');

  // Assert: quien escribe se entera de lo que ha pasado
  await expect(dialogo(page).getByRole('button', { name: 'Cancelar' })).toBeDisabled();
  await expect(notaDe(page)).toHaveValue('Preguntar en enero');
  seguir();
  await expect(dialogo(page)).toBeHidden();
  expect(servidor.guardados).toHaveLength(1);
});

test('should_say_why_it_was_not_saved_and_keep_the_dialog', async ({ page }) => {
  await abrir(page);
  await page.route(
    (url) => url.pathname === '/api/licitaciones/desiertas/contacto',
    (route) => route.fulfill({ status: 404, json: { error: 'not_found', message: 'Ya no está entre las desiertas.' } }),
  );
  await boton(page, 3, 'Sin contactar').click();
  await notaDe(page).fill('Preguntar en enero');

  await guardar(page).click();

  await expect(dialogo(page).getByRole('alert')).toHaveText('Ya no está entre las desiertas.');
  await expect(notaDe(page)).toHaveValue('Preguntar en enero');
});
