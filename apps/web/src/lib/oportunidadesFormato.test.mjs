import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  anadirEtiqueta,
  conFilasVistas,
  etiquetaCpv,
  textoEnPliego,
  consultaDesiertas,
  consultaRevision,
  contratoDesierta,
  MAX_FILAS,
  enlaceCorreo,
  enlaceTelefono,
  etiquetaContacto,
  plazoQueManda,
  PESTANAS_OPORTUNIDADES,
  filtrosIniciales,
  leerImporte,
  ordenALaVista,
  textoOpinion,
  textoPieDesiertas,
  textoPieOportunidades,
  textoYaContactado,
  tituloValoracion,
} from './oportunidadesFormato.js';

const PREFILTRO = {
  cpv_prefijos: ['72', '80'],
  palabras: ['datos'],
  excluir_palabras: ['obra'],
  importe_min: 15000,
  importe_max: null,
  tipos_contrato: ['2'],
  nuts_prefijos: [],
  excluir_idiomas: ['eu'],
};

test('should_start_the_visible_filters_from_the_prefilter', () => {
  // Act
  const f = filtrosIniciales(PREFILTRO);

  // Assert
  assert.deepEqual(f, {
    opinion: ['interesa', 'revisar', 'descartar'],
    comunidades: [],
    importe_min: 15000,
    importe_max: null,
    cpv: ['72', '80'],
    palabras: ['datos'],
    excluir: ['obra'],
    tipos: ['2'],
    idiomas: ['eu'],
    valoracion: [],
  });
  assert.deepEqual(filtrosIniciales(null).cpv, [], 'sin prefiltro, sin filtros');
});

test('should_send_only_what_filters', () => {
  // Arrange
  const filtros = { ...filtrosIniciales(PREFILTRO), opinion: ['interesa', 'revisar'], comunidades: ['ES70', 'ES30'] };

  // Act
  const q = new URLSearchParams(consultaRevision({ pestana: 'por_revisar', texto: ' cabildo ', filtros }));
  const enErrores = new URLSearchParams(consultaRevision({ pestana: 'errores', filtros }));
  const sinNada = new URLSearchParams(consultaRevision({ filtros: filtrosIniciales(null) }));

  // Assert
  assert.equal(q.get('texto'), 'cabildo');
  assert.equal(q.get('opinion'), 'interesa,revisar');
  assert.equal(q.get('cpv'), '72,80');
  assert.equal(q.get('importe_min'), '15000');
  assert.equal(q.has('importe_max'), false);
  assert.equal(q.get('comunidad'), 'ES70,ES30');
  assert.equal(enErrores.has('opinion'), false, 'la opinión solo filtra en Por revisar');
  assert.deepEqual([...sinNada.keys()], ['pestana', 'pagina', 'limite']);
});

test('should_send_the_order_only_when_a_person_has_chosen_one', () => {
  const orden = (o) =>
    new URLSearchParams(consultaRevision({ filtros: filtrosIniciales(null), orden: o })).get('orden');
  assert.equal(orden({ clave: 'encaje', sentido: 'desc' }), 'encaje.desc');
  assert.equal(orden(null), null);
});

test('should_show_the_order_of_the_server_until_a_person_chooses_one', () => {
  assert.deepEqual(ordenALaVista(null, 'plazo'), { clave: 'cierre', sentido: 'asc' });
  assert.deepEqual(ordenALaVista(null, 'encaje'), { clave: 'encaje', sentido: 'desc' });
  assert.deepEqual(ordenALaVista(null, 'tematica'), { clave: 'tematica', sentido: 'desc' });
  assert.deepEqual(ordenALaVista(null, 'fecha'), { clave: 'fecha', sentido: 'desc' });
  const elegido = { clave: 'fecha', sentido: 'asc' };
  assert.equal(ordenALaVista(elegido, 'tematica'), elegido);
});

test('should_send_the_order_and_the_minimum_affinity_of_the_deserted_ones_only_when_chosen', () => {
  // Arrange
  const pedir = (cambios, orden = null) =>
    new URLSearchParams(consultaDesiertas({ filtros: { ...filtrosIniciales(null), ...cambios }, orden }));

  // Act y Assert
  assert.equal(pedir({ afinidad_min: 40 }).get('afinidad_min'), '40');
  assert.equal(pedir({}, { clave: 'fecha', sentido: 'desc' }).get('orden'), 'fecha.desc');
  assert.deepEqual([...pedir({}).keys()], ['pagina', 'limite']);
  assert.equal(pedir({ afinidad_min: null }).has('afinidad_min'), false, 'Cualquiera');
  assert.equal(
    new URLSearchParams(consultaRevision({ filtros: { ...filtrosIniciales(null), afinidad_min: 40 } })).has(
      'afinidad_min',
    ),
    false,
    'en las demás pestañas no filtra',
  );
});

test('should_ask_for_how_the_contact_goes_only_in_the_deserted_ones', () => {
  const filtros = { ...filtrosIniciales(null), contacto: ['sin_contactar', 'respondio'] };
  const valor = (consulta) => new URLSearchParams(consulta).get('contacto');

  assert.equal(valor(consultaDesiertas({ filtros })), 'sin_contactar,respondio');
  assert.equal(valor(consultaDesiertas({ filtros: { ...filtros, contacto: [] } })), null);
  assert.equal(valor(consultaRevision({ filtros })), null);
});

test('should_say_for_which_other_deserted_one_the_body_was_contacted', () => {
  // Arrange
  const otra = { titulo_corto: 'Curso de datos', organo: 'Ayuntamiento de Ejemplo', estado: 'invitados' };

  // Act y Assert: el órgano solo se nombra si no está escrito igual
  assert.equal(etiquetaContacto('sin_contactar'), 'Sin contactar');
  assert.equal(
    textoYaContactado(otra, 'Ayuntamiento de Ejemplo'),
    'Ya se ha contactado con este órgano por «Curso de datos»: Invitados',
  );
  assert.equal(
    textoYaContactado(otra, 'Alcaldía de Ejemplo'),
    'Ya se ha contactado con este órgano por «Curso de datos» (Ayuntamiento de Ejemplo): Invitados',
  );
});

test('should_read_amounts_written_in_spanish', () => {
  assert.equal(leerImporte('15.000 €'), 15000);
  assert.equal(leerImporte('15000'), 15000);
  assert.equal(leerImporte('1.234,5'), 1234.5);
  assert.equal(leerImporte(''), null);
  assert.equal(leerImporte('mucho'), null);
  assert.equal(leerImporte('-3'), null);
});

test('should_add_tags_once_and_never_empty', () => {
  assert.deepEqual(anadirEtiqueta(['72'], ' 80 '), ['72', '80']);
  assert.deepEqual(anadirEtiqueta(['72'], '72'), ['72']);
  assert.deepEqual(anadirEtiqueta(['72'], '  '), ['72']);
});

test('should_name_the_opinion_and_count_the_footer', () => {
  assert.equal(textoOpinion('descartar'), 'Descarta');
  assert.equal(textoOpinion('interesa'), 'Interesa');
  assert.equal(textoPieOportunidades(4, 4), '4 oportunidades');
  assert.equal(textoPieOportunidades(50, 120), '50 de 120 oportunidades');
  assert.equal(textoPieOportunidades(1, 1), '1 oportunidad');
  assert.equal(
    textoPieOportunidades(MAX_FILAS, 1234),
    '1000 de 1234 oportunidades. Afina los filtros para ver el resto.',
  );
});

test('should_ask_for_all_the_rows_seen_in_one_request_up_to_the_most_the_server_gives', () => {
  const consulta = 'pagina=1&limite=50&texto=ia';
  assert.equal(conFilasVistas(consulta, 1), 'pagina=1&limite=50&texto=ia');
  assert.equal(conFilasVistas(consulta, 3), 'pagina=1&limite=150&texto=ia');
  assert.equal(new URLSearchParams(conFilasVistas(consulta, 21)).get('limite'), String(MAX_FILAS));
});

test('should_show_the_participation_request_while_it_is_open', () => {
  const ahora = Date.parse('2026-10-20T10:00:00+02:00');
  const dosFases = { fecha_solicitud: '2026-10-23T14:00:00', fecha_limite: '2026-11-20T14:00:00' };
  assert.deepEqual(plazoQueManda(dosFases, ahora), { fecha: '2026-10-23T14:00:00', solicitud: true });
  assert.deepEqual(plazoQueManda({ ...dosFases, fecha_solicitud: '2026-10-19T14:00:00' }, ahora), {
    fecha: '2026-11-20T14:00:00',
    solicitud: false,
  });
  assert.deepEqual(plazoQueManda({ fecha_solicitud: null, fecha_limite: null }, ahora), {
    fecha: null,
    solicitud: false,
  });
});

test('should_label_a_cpv_prefix_with_a_short_official_description', () => {
  assert.deepEqual(etiquetaCpv('72', null), { texto: '72', titulo: undefined });
  assert.deepEqual(etiquetaCpv('80', 'Servicios de enseñanza'), {
    texto: '80 · Servicios de enseñanza',
    titulo: '80 · Servicios de enseñanza',
  });
  const larga = etiquetaCpv('72', 'Servicios TI: consultoría, desarrollo de software, Internet y apoyo');
  assert.equal(larga.texto, '72 · Servicios TI: consultoría…', 'corta en la palabra, no a media palabra');
  assert.match(larga.titulo, /Internet y apoyo$/);
});

test('should_ask_for_the_pliegos_only_with_text_to_search', () => {
  assert.match(consultaRevision({ texto: 'ens', pliegos: true }), /pliegos=1/);
  assert.doesNotMatch(consultaRevision({ texto: '', pliegos: true }), /pliegos/);
  assert.doesNotMatch(consultaRevision({ texto: 'ens' }), /pliegos/);
});

test('should_say_where_the_text_appears_in_the_pliegos', () => {
  assert.equal(textoEnPliego(null), null);
  assert.equal(
    textoEnPliego({ clase: 'ppt', pagina: 2, texto: '…uso de inteligencia artificial…' }),
    'En el PPT, pág. 2: «…uso de inteligencia artificial…»',
  );
  assert.equal(textoEnPliego({ clase: 'raro', pagina: null, texto: 'x' }), 'En un pliego: «x»');
});

test('should_send_what_scores_only_if_some_is_ticked_and_survive_old_session_filters', () => {
  // Arrange
  const manda = (filtros) => new URLSearchParams(consultaRevision({ filtros })).get('valoracion');
  const deAntes = filtrosIniciales(null);
  delete deAntes.valoracion;

  // Assert
  assert.equal(manda({ ...filtrosIniciales(null), valoracion: ['solo_precio'] }), 'solo_precio');
  assert.equal(
    manda({ ...filtrosIniciales(null), valoracion: ['solo_precio', 'sin_memoria'] }),
    'solo_precio,sin_memoria',
  );
  assert.equal(manda(filtrosIniciales(null)), null, 'sin marcar, no filtra');
  assert.equal(manda(deAntes), null, 'los filtros de una sesión anterior no la traen');
});

test('should_say_where_the_label_comes_from_and_that_a_memory_may_still_be_asked', () => {
  const PUEDE = ' El pliego puede pedir una memoria aunque no la puntúe.';
  assert.equal(tituloValoracion({ origen: 'placsp' }), `Según los criterios publicados en la PLACSP.${PUEDE}`);
  assert.equal(tituloValoracion({ origen: 'ficha' }), `Según la ficha de Hermes, que ha leído el pliego.${PUEDE}`);
});

test('should_send_only_the_filters_that_make_sense_for_the_deserted_ones', () => {
  // Arrange: con una opinión y «solo precio» marcadas, que en Desiertas no significan nada.
  const filtros = {
    ...filtrosIniciales(PREFILTRO),
    opinion: ['interesa'],
    valoracion: ['solo_precio'],
    importe_max: 90000,
    comunidades: ['ES70', 'ES30'],
  };

  // Act
  const q = new URLSearchParams(consultaDesiertas({ texto: ' cabildo ', filtros, pagina: 2 }));
  const sinNada = new URLSearchParams(consultaDesiertas({ filtros: filtrosIniciales(null) }));

  // Assert
  assert.deepEqual([...q.keys()].sort(), [
    'comunidad',
    'cpv',
    'excluir',
    'idiomas',
    'importe_max',
    'importe_min',
    'limite',
    'pagina',
    'palabras',
    'texto',
    'tipos',
  ]);
  assert.equal(q.get('texto'), 'cabildo');
  assert.equal(q.get('pagina'), '2');
  assert.equal(q.get('limite'), '50');
  assert.equal(q.get('cpv'), '72,80');
  assert.equal(q.get('comunidad'), 'ES70,ES30');
  assert.deepEqual([...sinNada.keys()], ['pagina', 'limite']);
});

test('should_send_the_same_filters_as_the_list_of_pending_ones', () => {
  // Arrange
  const filtros = { ...filtrosIniciales(PREFILTRO), comunidades: ['ES70'] };

  // Act
  const desiertas = new URLSearchParams(consultaDesiertas({ texto: 'ia', filtros }));
  const revision = new URLSearchParams(
    consultaRevision({ texto: 'ia', filtros: { ...filtros, opinion: ['interesa', 'revisar', 'descartar'] } }),
  );

  // Assert
  for (const [k, v] of desiertas) assert.equal(revision.get(k), v, k);
});

test('should_have_the_deserted_tab_last_and_open_from_its_own_key', () => {
  assert.deepEqual(PESTANAS_OPORTUNIDADES.at(-1), { key: 'desiertas', label: 'Desiertas' });
});

test('should_name_the_contract_and_lot_of_a_deserted_one', () => {
  assert.equal(contratoDesierta({ titulo_corto: 'Formación FFI', lote: '' }), '«Formación FFI»');
  assert.equal(contratoDesierta({ titulo_corto: 'Formación FFI', lote: '2' }), '«Formación FFI», lote 2');
});

test('should_build_the_phone_link_from_the_first_number_only', () => {
  assert.equal(enlaceTelefono('000 000 000'), 'tel:000000000');
  assert.equal(enlaceTelefono('(+34) 000-000-000'), 'tel:+34000000000');
  assert.equal(enlaceTelefono('000 000 000 / 000 000 001'), 'tel:000000000', 'dos números no se juntan en uno');
  assert.equal(enlaceTelefono('000 000 000 ext. 5'), 'tel:000000000');
  for (const dos of ['000 000 000 - 000 000 001', '000 000 000-000 000 001', '000-000-000 - 000-000-001'])
    assert.equal(enlaceTelefono(dos), 'tel:000000000', dos);
  assert.equal(enlaceTelefono('(+34) 000 000 000 - 000 000 001'), 'tel:+34000000000');
  assert.equal(enlaceTelefono('000-000-000'), 'tel:000000000', 'los guiones de un mismo número no lo cortan');
  assert.equal(enlaceTelefono('+34 00-000-00-01'), 'tel:+34000000001');
  assert.equal(enlaceTelefono('sin teléfono'), null);
  assert.equal(enlaceTelefono(null), null);
});

test('should_build_the_mail_link_without_subject_or_extra_recipients', () => {
  assert.equal(enlaceCorreo('contratacion@example.com'), 'mailto:contratacion@example.com');
  assert.equal(enlaceCorreo('a@example.com?bcc=b@example.com'), null);
  assert.equal(enlaceCorreo('a@example.com,b@example.com'), null);
  assert.equal(enlaceCorreo('no es un correo'), null);
  assert.equal(enlaceCorreo(null), null);
});

test('should_count_the_deserted_ones_in_the_footer', () => {
  assert.equal(textoPieDesiertas(4, 4), '4 desiertas');
  assert.equal(textoPieDesiertas(1, 1), '1 desierta');
  assert.equal(textoPieDesiertas(50, 120), '50 de 120 desiertas');
  assert.equal(textoPieDesiertas(1000, 1000), '1000 desiertas');
  assert.equal(
    textoPieDesiertas(1000, 1234),
    '1000 de 1234 desiertas. Afina los filtros para ver el resto.',
    'ya no se pueden pedir más',
  );
});

test('should_send_only_the_nine_keys_of_the_brief_with_an_opinion_and_only_price_ticked', () => {
  // Arrange
  const filtros = { ...filtrosIniciales(PREFILTRO), opinion: ['interesa'], valoracion: ['solo_precio'] };

  // Act
  const q = new URLSearchParams(consultaDesiertas({ texto: 'cabildo', filtros }));

  // Assert
  assert.deepEqual([...q.keys()].sort(), [
    'cpv',
    'excluir',
    'idiomas',
    'importe_min',
    'limite',
    'pagina',
    'palabras',
    'texto',
    'tipos',
  ]);
});

test('should_always_send_the_chosen_opinion_when_asking_why_nothing_shows', async () => {
  const { consultaPorQueNoSale } = await import('./oportunidadesFormato.js');
  const filtros = { ...filtrosIniciales(null), opinion: ['interesa'] };
  const pedida = (pestana, f = filtros) =>
    new URLSearchParams(consultaPorQueNoSale({ pestana, texto: 'faros', filtros: f }));

  // En la lista solo viaja en «Por revisar»; aquí hace falta en todas, para no mandar a una lista donde tampoco sale.
  assert.equal(pedida('descartadas').get('opinion'), 'interesa');
  assert.equal(pedida('por_revisar').get('opinion'), 'interesa');
  assert.equal(pedida('descartadas').get('texto'), 'faros');
  assert.equal(pedida('descartadas', filtrosIniciales(null)).get('opinion'), null, 'con todas marcadas no filtra');
});
