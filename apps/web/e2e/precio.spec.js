// Precio en línea por lote: el precio del lote 3 de Villaejemplo se fija en su
// fila de las comprobaciones, con la baja y el umbral a la vista, y se guarda solo la sección «precio» de
// las decisiones aunque el equipo tenga un problema abierto. Sobre e2e/datos/casoC.json: guion
// con el precio por hora (máximo 1,54 €), sin precio sugerido y con un tutor sin cubrir.
import { test, expect } from '@playwright/test';
import { leerDatos, servirFixture } from './api.js';

const CASO_C = 'p-91000770';
const API = `/api/licitaciones/licitaciones/${CASO_C}`;
const RUTA = `/#/licitaciones/oportunidades/${CASO_C}/revision`;
const PROBLEMA_EQUIPO = 'Tutor de topografía (lote 3): nadie del equipo lo tiene registrado.';
const PRECIO_GUARDADO = { lote: '3', pendiente: false, importe: null, unitarios: [{ concepto: 'hora', precio: 1.45 }] };

const json = (route, body) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

// Lo que respondería el servidor: el impacto de un precio (nada que rehacer), el PATCH con la
// versión nueva y lo pendiente de otras secciones, y la oferta ya con el precio tras guardarlo.
async function servirCasoC(page) {
  await servirFixture(page, 'casoC');
  const oferta = leerDatos('casoC')[`GET ${API}/oferta`].body;
  const escrituras = [];
  let guardado = false;
  await page.route(`**${API}/oferta/impacto`, (route) => {
    escrituras.push({ metodo: 'POST', ruta: `${API}/oferta/impacto`, cuerpo: route.request().postDataJSON() });
    return json(route, {
      afectadas: [],
      se_mantiene: ['la memoria: no puede mencionar el precio'],
      resumen: 'No cambia nada de lo hecho.',
    });
  });
  // Por el pathname: así casa aunque la ruta lleve consulta.
  await page.route(
    (url) => url.pathname === `${API}/oferta/decisiones/precio`,
    (route) => {
      const url = new URL(route.request().url());
      escrituras.push({
        metodo: route.request().method(),
        ruta: `${url.pathname}${url.search}`,
        cuerpo: route.request().postDataJSON(),
      });
      guardado = true;
      return json(route, {
        version: 2,
        datos: { ...oferta.decisiones.datos, ofertas: [PRECIO_GUARDADO] },
        avisos: [],
        problemas_otras: [PROBLEMA_EQUIPO],
      });
    },
  );
  await page.route(`**${API}/oferta`, (route) =>
    json(
      route,
      guardado
        ? {
            ...oferta,
            decisiones: {
              ...oferta.decisiones,
              version: 2,
              datos: { ...oferta.decisiones.datos, ofertas: [PRECIO_GUARDADO] },
            },
          }
        : oferta,
    ),
  );
  return escrituras;
}

async function abrirComprobaciones(page) {
  const escrituras = await servirCasoC(page);
  await page.goto(RUTA);
  await expect(page.getByTestId('veredicto')).toBeVisible();
  return escrituras;
}

const fila = (page) => page.getByTestId('bloqueo-precio:3');

test('should_show_threshold_live_and_decided_state_after_fixing_precio_lote_3_in_casoC', async ({ page }) => {
  // Arrange
  const escrituras = await abrirComprobaciones(page);
  const campo = fila(page).getByTestId('precio-lote-3');
  await expect(fila(page).getByTestId('precio-lote-3-estado')).toHaveAttribute('data-estado', 'pendiente');
  await expect(fila(page).getByTestId('precio-lote-3-sin-sugerencia')).toContainText('no hay adjudicaciones parecidas');

  // Act
  await campo.fill('1,45');

  // Assert
  await expect(fila(page).getByTestId('precio-lote-3-baja')).toContainText('Baja del 5,84 % sobre 1,54');
  await expect(fila(page).getByTestId('precio-lote-3-umbral')).toContainText('PCAP.pdf pág. 73');
  await expect(fila(page).getByTestId('precio-lote-3-estado')).toHaveAttribute('data-estado', 'pendiente');
  expect(escrituras).toEqual([]);
  expect(page.__escrituras).toEqual([]);
  await fila(page).getByTestId('precio-lote-3-guardar').click();
  await expect(fila(page).getByTestId('precio-lote-3-estado')).toHaveAttribute('data-estado', 'decidido');
  await expect(fila(page).getByTestId('precio-lote-3-estado')).toHaveText('Decidido');
  await expect(campo).toHaveValue('1,45');
});

test('should_save_only_the_price_section_while_the_team_has_a_problem', async ({ page }) => {
  // Arrange
  const escrituras = await abrirComprobaciones(page);
  await expect(page.getByTestId('bloqueo-medios:3:topografia')).toHaveAttribute('data-estado', 'impide');
  await fila(page).getByTestId('precio-lote-3').fill('1,45');

  // Act
  await fila(page).getByTestId('precio-lote-3-guardar').click();

  // Assert
  await expect(fila(page).getByTestId('precio-lote-3-estado')).toHaveAttribute('data-estado', 'decidido');
  expect(escrituras).toEqual([
    { metodo: 'POST', ruta: `${API}/oferta/impacto`, cuerpo: { cambio: { decisiones: { precio: { lote: '3' } } } } },
    // El coste estimado que ya tenía el lote (null en la captura) se conserva al guardar el precio.
    {
      metodo: 'PATCH',
      ruta: `${API}/oferta/decisiones/precio`,
      cuerpo: { version: 1, valor: [{ ...PRECIO_GUARDADO, coste_estimado: null }] },
    },
  ]);
  expect(page.__escrituras).toEqual([]);
  await expect(fila(page)).toContainText(PROBLEMA_EQUIPO);
});

test('should_reject_a_price_above_the_lot_maximum_without_writing', async ({ page }) => {
  // Arrange
  const escrituras = await abrirComprobaciones(page);
  await fila(page).getByTestId('precio-lote-3').fill('1,70');

  // Act
  await fila(page).getByTestId('precio-lote-3-guardar').click();

  // Assert
  await expect(fila(page)).toContainText('pasa del máximo por hora del lote');
  await expect(fila(page).getByTestId('precio-lote-3-estado')).toHaveAttribute('data-estado', 'pendiente');
  expect(escrituras).toEqual([]);
});

// El guion del lote 3 con una bolsa de horas que solo es parte del presupuesto, y la fila que da el servidor.
async function servirDescuadre(page) {
  await servirFixture(page, 'casoC');
  const datos = leerDatos('casoC');
  const oferta = datos[`GET ${API}/oferta`].body;
  const comprobaciones = datos[`GET ${API}/comprobaciones`].body;
  const lote3 = {
    ...oferta.guion.datos.oferta_economica,
    lotes: ['3'],
    presupuesto_base: 10_000,
    precios_unitarios: [{ concepto: 'Bolsa de horas', unidad: 'hora', maximo: 25, cantidad: 80 }],
  };
  const guion = { ...oferta.guion, datos: { ...oferta.guion.datos, ofertas_economicas: [lote3] } };
  const fila = {
    clave: 'guion_desglose:3',
    categoria: 'precio',
    lote: '3',
    gravedad: 'riesgo',
    titulo: 'El desglose del precio del lote 3 no suma el presupuesto',
    cita: null,
    actor: 'tu',
    accion: { tipo: 'fijar_precio', destino: 'precio-lote-3' },
    propuesta: null,
    minutos: 1,
    estado: 'abierto',
    huella: 'descuadre-lote-3',
  };
  await page.route(`**${API}/oferta`, (route) => json(route, { ...oferta, guion }));
  await page.route(`**${API}/comprobaciones`, (route) =>
    json(route, { ...comprobaciones, bloqueos: [...comprobaciones.bloqueos, fila] }),
  );
}

test('should_say_how_much_is_missing_when_the_breakdown_does_not_add_up_to_the_budget', async ({ page }) => {
  // Arrange
  await servirDescuadre(page);

  // Act
  await page.goto(RUTA);

  // Assert: la fila dice cuánto falta y no repite el formulario, que está en la del precio con su aviso
  const descuadre = page.getByTestId('bloqueo-guion_desglose:3');
  await expect(descuadre.getByTestId('bloqueo-descuadre')).toContainText('faltan 8.000,00 €');
  await expect(descuadre.getByTestId('precio-lote-3-guardar')).toHaveCount(0);
  await expect(fila(page).getByTestId('precio-lote-3-descuadre')).toContainText('faltan 8.000,00 €');
  expect(page.__escrituras).toEqual([]);
});

test('should_complete_the_total_and_save_the_missing_part_with_the_price', async ({ page }) => {
  // Arrange
  await servirDescuadre(page);
  const guardados = [];
  await page.route(`**${API}/oferta/impacto`, (route) =>
    json(route, { afectadas: [], se_mantiene: [], resumen: 'No cambia nada de lo hecho.' }),
  );
  await page.route(
    (url) => url.pathname === `${API}/oferta/decisiones/precio`,
    (route) => {
      guardados.push(route.request().postDataJSON().valor);
      return json(route, { version: 2, datos: {}, avisos: [], problemas_otras: [] });
    },
  );
  await page.goto(RUTA);
  const precio = fila(page);

  // Act: 22,50 €/h y la parte que falta la pone el pliego
  await precio.getByTestId('precio-lote-3').fill('22,5');
  await expect(precio.getByTestId('precio-lote-3-total')).toContainText('No es el total');
  await precio.getByTestId('precio-lote-3-parte-fija').click();

  // Assert: el total, con lo fijo
  await expect(precio.getByTestId('precio-lote-3-total')).toContainText('Total sin impuestos: 9.800,00 €');
  await expect(precio.getByTestId('precio-lote-3-descuadre')).toHaveCount(0);

  // Act: se deshace y también se oferta, con la misma baja
  await precio.getByText('Deshacer').click();
  await expect(precio.getByTestId('precio-lote-3')).toHaveValue('22,5');
  await precio.getByTestId('precio-lote-3-parte-ofertada').click();

  // Assert
  await expect(precio.getByTestId('precio-lote-3')).toHaveValue('9.000');
  await expect(precio.getByTestId('precio-lote-3-derivados')).toContainText('Bolsa de horas, 22,50 € por hora');
  expect(guardados).toEqual([]);
  await precio.getByTestId('precio-lote-3-guardar').click();
  await expect.poll(() => guardados.length).toBe(1);
  expect(guardados[0]).toMatchObject([
    { lote: '3', importe: 9_000, unitarios: [], ajuste: { tipo: 'ofertada', importe: 8_000 } },
  ]);
});

test('should_offer_a_percentage_and_never_save_it_as_euros', async ({ page }) => {
  // Arrange: en el lote 3 se oferta una comisión del 0 al 10 % sobre una bolsa que ya la incluye
  await servirFixture(page, 'casoC');
  const oferta = leerDatos('casoC')[`GET ${API}/oferta`].body;
  const comision = {
    concepto: 'Comisión de agencia',
    minimo: 0,
    maximo: 10,
    decimales: 0,
    gana: 'menor',
    base: { importe: 102_000, con_impuestos: false, incluye_porcentaje: true },
  };
  const lote3 = { ...oferta.guion.datos.oferta_economica, lotes: ['3'], precios_unitarios: [], porcentaje: comision };
  const guion = { ...oferta.guion, datos: { ...oferta.guion.datos, ofertas_economicas: [lote3] } };
  const guardados = [];
  await page.route(`**${API}/oferta`, (route) => json(route, { ...oferta, guion }));
  await page.route(`**${API}/oferta/impacto`, (route) =>
    json(route, { afectadas: [], se_mantiene: [], resumen: 'No cambia nada de lo hecho.' }),
  );
  await page.route(
    (url) => url.pathname === `${API}/oferta/decisiones/precio`,
    (route) => {
      guardados.push(route.request().postDataJSON().valor);
      return json(route, { version: 2, datos: {}, avisos: [], problemas_otras: [] });
    },
  );
  await page.goto(RUTA);
  const precio = fila(page);
  const campo = precio.getByTestId('precio-lote-3');

  // Assert: sin baja, umbral ni precio sugerido
  await expect(precio.getByTestId('precio-lote-3-limites')).toHaveText(
    'Comisión de agencia: del 0 % al 10 %, sin decimales. Puntúa más el menor.',
  );
  await expect(precio.getByTestId('precio-lote-3-umbral')).toHaveCount(0);
  await expect(precio.getByTestId('precio-lote-3-total')).toHaveCount(0);

  // Act: fuera de los límites no se guarda
  await campo.fill('12');
  await precio.getByTestId('precio-lote-3-guardar').click();
  await expect(precio).toContainText('la oferta se excluiría');
  expect(guardados).toEqual([]);

  // Act: un 2 %
  await campo.fill('2');
  await expect(precio.getByTestId('precio-lote-3-ingresos')).toContainText('Ingresos: 2.000,00 € sin impuestos');
  await precio.getByTestId('precio-lote-3-guardar').click();

  // Assert
  await expect.poll(() => guardados.length).toBe(1);
  expect(guardados[0]).toMatchObject([{ lote: '3', importe: null, unitarios: [], porcentaje: 2 }]);
});

// El lote 3 a tanto alzado, con lo que dan los contratos parecidos y la fórmula que ve el servidor.
async function servirPuntos(page, { formula, vigente, guardados }) {
  await servirFixture(page, 'casoC');
  const oferta = leerDatos('casoC')[`GET ${API}/oferta`].body;
  const lote3 = {
    ...oferta.guion.datos.oferta_economica,
    lotes: ['3'],
    formula,
    presupuesto_base: 34_500,
    precios_unitarios: [],
    precio_unitario: null,
  };
  const servida = {
    ...oferta,
    guion: { ...oferta.guion, datos: { ...oferta.guion.datos, ofertas_economicas: [lote3] } },
    precios_sugeridos: {
      3: {
        base: 34_500,
        unidad: null,
        referencia: 'lote',
        comparables: 12,
        bajas: { habitual: 0.18, fuerte: 0.25 },
        ofertas_esperadas: 3,
        umbral_anormal: null,
        equilibrio: null,
        maxima: null,
        avisos: [],
      },
    },
    puntuacion_precio: { 3: vigente },
  };
  await page.route(`**${API}/oferta`, (route) => json(route, servida));
  await page.route(
    (url) => url.pathname === `${API}/oferta/decisiones/precio`,
    (route) => {
      const { valor } = route.request().postDataJSON();
      guardados.push(valor);
      const { formula: _f, ...puntuacion } = valor[0].puntuacion;
      servida.puntuacion_precio = { 3: { puntuacion, origen: 'persona', motivo: null, propuesta: puntuacion } };
      return json(route, { version: 2, datos: {}, avisos: [], problemas_otras: [] });
    },
  );
}

test('should_show_the_points_by_scenario_while_typing_the_price', async ({ page }) => {
  // Arrange
  const guardados = [];
  const p = { forma: 'proporcional', puntos: 40, tope_baja: null };
  await servirPuntos(page, {
    formula: 'P = 40 × (oferta más baja / oferta que se valora)',
    vigente: { puntuacion: p, origen: 'hermes', motivo: null, propuesta: p },
    guardados,
  });
  await page.goto(RUTA);
  const precio = fila(page);

  // Act
  await precio.getByTestId('precio-lote-3').fill('30.000');

  // Assert
  await expect(precio.getByTestId('precio-lote-3-puntos-solos')).toContainText('40,00 de 40');
  await expect(precio.getByTestId('precio-lote-3-puntos-habitual')).toContainText('18 %, 28.290,00 €): 37,72 de 40');
  await expect(precio.getByTestId('precio-lote-3-puntos-fuerte')).toContainText('25 %, 25.875,00 €): 34,50 de 40');
  await precio.getByTestId('precio-lote-3-puntos-rival').fill('27.000');
  await expect(precio.getByTestId('precio-lote-3-puntos')).toContainText('€: 36,00 de 40');
  expect(guardados).toEqual([]);
});

test('should_give_no_points_until_a_person_chooses_the_formula', async ({ page }) => {
  // Arrange: lo que clasificó Hermes no casa con el texto
  const guardados = [];
  const formula = 'P = 65 × mín(B; S) / S, con S = 3.450 €';
  await servirPuntos(page, {
    formula,
    vigente: {
      puntuacion: null,
      origen: 'hermes',
      motivo: 'no_coincide',
      propuesta: { forma: 'proporcional', puntos: 65, tope_baja: null },
    },
    guardados,
  });
  await page.goto(RUTA);
  const precio = fila(page);
  await precio.getByTestId('precio-lote-3').fill('32.775');
  await expect(precio.getByTestId('precio-lote-3-puntos-motivo')).toContainText('no casa con el texto del pliego');
  await expect(precio.getByTestId('precio-lote-3-puntos-solos')).toHaveCount(0);

  // Act
  await precio.getByRole('button', { name: 'Elegir la fórmula' }).click();
  await precio.getByTestId('precio-lote-3-puntos-forma').selectOption('tope_de_baja');
  await precio.getByTestId('precio-lote-3-puntos-guardar-formula').click();
  await expect(precio).toContainText('la baja que ya da todos los puntos');
  await precio.getByTestId('precio-lote-3-puntos-tope').fill('10');
  await precio.getByTestId('precio-lote-3-puntos-guardar-formula').click();

  // Assert: la mitad de la baja, la mitad de los puntos; y lo escrito en el precio sigue ahí
  await expect(precio.getByTestId('precio-lote-3-puntos-exactos')).toContainText('32,50 de 65');
  await expect(precio.getByTestId('precio-lote-3')).toHaveValue('32.775');
  expect(guardados[0]).toMatchObject([
    { lote: '3', puntuacion: { forma: 'tope_de_baja', puntos: 65, tope_baja: 0.1, formula } },
  ]);
});
