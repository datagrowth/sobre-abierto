import { test } from 'node:test';
import assert from 'node:assert/strict';
import { busquedaDeAlta, cuerpoDeAlta, formularioDe, plazoPasado, textoInicial } from './altaManual.js';

const FORMULARIO = {
  expediente: ' EJ 12/2027 ',
  titulo: 'Panel de datos',
  organo: 'Ayuntamiento de Villaejemplo',
  enlace: '',
  fecha_limite: '',
  importe: '',
  cpvs: '',
};

test('should_tell_a_link_from_a_file_number', () => {
  const enlace = 'https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&idEvl=x';
  assert.deepEqual(busquedaDeAlta(` ${enlace} `), { enlace });
  assert.deepEqual(busquedaDeAlta(enlace.slice('https://'.length)), { enlace }, 'copiado sin https');
  assert.deepEqual(busquedaDeAlta('EJ 12/2027'), { expediente: 'EJ 12/2027' });
  assert.deepEqual(busquedaDeAlta('2027/es.12'), { expediente: '2027/es.12' });
});

test('should_only_carry_over_a_search_that_may_be_a_link_or_a_file_number', () => {
  assert.equal(textoInicial('EJ-12/2027'), 'EJ-12/2027');
  assert.equal(textoInicial('mantenimiento de faros'), '');
  assert.equal(textoInicial(undefined), '');
});

test('should_send_only_what_has_been_filled_in', () => {
  assert.deepEqual(cuerpoDeAlta(FORMULARIO), {
    errores: {},
    cuerpo: {
      expediente: 'EJ 12/2027',
      titulo: 'Panel de datos',
      organo: 'Ayuntamiento de Villaejemplo',
      enlace: null,
      fecha_limite: null,
      importe: null,
      cpvs: [],
    },
  });
  const { cuerpo } = cuerpoDeAlta({
    ...FORMULARIO,
    fecha_limite: '2027-02-15T14:00',
    importe: '45.000,50 €',
    cpvs: '72300000-8, 79310000\n72300000-8',
  });
  assert.deepEqual([cuerpo.fecha_limite, cuerpo.importe], ['2027-02-15T14:00', 45000.5]);
  assert.deepEqual(cuerpo.cpvs, ['72300000-8', '79310000']);
});

test('should_name_each_field_that_cannot_be_sent', () => {
  const { errores } = cuerpoDeAlta({ ...FORMULARIO, titulo: '  ', importe: 'unos 45', cpvs: '72300000, 723' });
  assert.deepEqual(Object.keys(errores).sort(), ['cpvs', 'importe', 'titulo']);
  assert.match(errores.cpvs, /«723»/);
});

test('should_know_if_the_deadline_has_passed_in_peninsular_time', () => {
  const ahora = Date.parse('2027-02-15T12:30:00Z');
  assert.equal(plazoPasado('2027-02-15T13:00', ahora), true, 'las 13:00 en Madrid ya pasaron');
  assert.equal(plazoPasado('2027-02-15T14:00', ahora), false);
  assert.equal(plazoPasado('', ahora), false);
});

test('should_fill_the_form_with_what_was_typed_to_correct_it', () => {
  const ficha = {
    ...{ expediente: 'EJ 12/2027', titulo: 'Panel de datos', organo: 'Ayuntamiento de Villaejemplo', url: null },
    ...{ fecha_limite: '2027-02-15T14:00:00', importe: 45000.5, cpvs: ['72300000', '79310000'] },
  };
  const { errores, cuerpo } = cuerpoDeAlta(formularioDe(ficha));
  assert.deepEqual(errores, {});
  assert.deepEqual(cuerpo, {
    ...{ expediente: ficha.expediente, titulo: ficha.titulo, organo: ficha.organo, enlace: null },
    ...{ fecha_limite: '2027-02-15T14:00', importe: 45000.5, cpvs: ficha.cpvs },
  });
  const vacia = formularioDe({ ...ficha, fecha_limite: null, importe: null, cpvs: [] });
  assert.deepEqual([vacia.fecha_limite, vacia.importe, vacia.cpvs, vacia.enlace], ['', '', '', '']);
});

test('should_not_read_a_decimal_point_as_thousands', () => {
  const importe = (texto) =>
    cuerpoDeAlta({ ...formularioDe({ expediente: 'E', titulo: 'T', organo: 'O', cpvs: [] }), importe: texto });
  for (const [texto, n] of [
    ['45.000,50 €', 45000.5],
    ['45000,5', 45000.5],
    ['1.234.567', 1234567],
    ['45000', 45000],
  ])
    assert.deepEqual([importe(texto).errores, importe(texto).cuerpo.importe], [{}, n], texto);
  for (const texto of ['45000.50', '1234.5', '45.00', '1.2345', '45,000.50', '-3'])
    assert.ok(importe(texto).errores.importe, texto);
});
