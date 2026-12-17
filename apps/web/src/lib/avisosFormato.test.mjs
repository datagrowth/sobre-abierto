import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alternarDestinatario, alternarDia, opcionesHora, textoResumen } from './avisosFormato.js';
import { fijarZonaEmpresa } from './formato.js';

// Los textos de estos tests son los de una empresa en Canarias: con la hora de allí al lado.
fijarZonaEmpresa('Atlantic/Canary');

test('should_say_when_and_to_how_many_the_summary_goes', () => {
  for (const [dias, cuando] of [
    [[1], 'Los lunes'],
    [[1, 3, 5], 'Los lunes, miércoles y viernes'],
    [[6, 7], 'Los sábados y domingos'],
    [[1, 2, 3, 4, 5, 6, 7], 'Todos los días'],
  ])
    assert.equal(
      textoResumen({ dias, hora: 8, destinatarios: [4] }),
      `${cuando} a las 08:00 (hora de Canarias), a 1 persona`,
    );
  assert.equal(
    textoResumen({ dias: [5], hora: 9, destinatarios: [] }),
    'Los viernes a las 09:00 (hora de Canarias), aún no llega a nadie',
  );
  assert.equal(
    textoResumen({ dias: [1], hora: 8, destinatarios: [1, 2] }),
    'Los lunes a las 08:00 (hora de Canarias), a 2 personas',
  );
});

test('should_toggle_a_day_keeping_them_in_order_and_never_removing_the_last', () => {
  assert.deepEqual(alternarDia([1, 5], 3), [1, 3, 5]);
  assert.deepEqual(alternarDia([1, 3], 1), [3]);
  assert.deepEqual(alternarDia([3], 3), [3], 'el último no se quita');
});

test('should_show_the_peninsular_hour_next_to_the_canary_one', () => {
  assert.deepEqual(
    opcionesHora().find((o) => o.valor === 8),
    { valor: 8, texto: '08:00 (09:00 peninsular)' },
  );
});

test('should_say_only_the_peninsular_hour_for_a_peninsular_company', () => {
  fijarZonaEmpresa('Europe/Madrid');
  assert.deepEqual(
    opcionesHora().find((o) => o.valor === 8),
    { valor: 8, texto: '08:00' },
  );
  assert.equal(
    textoResumen({ dias: [1], hora: 8, destinatarios: [1] }),
    'Los lunes a las 08:00 (hora peninsular), a 1 persona',
  );
  fijarZonaEmpresa('Atlantic/Canary');
});

test('should_toggle_a_recipient', () => {
  assert.deepEqual(alternarDestinatario([1, 2], 2), [1]);
  assert.deepEqual(alternarDestinatario([1], 3), [1, 3]);
});
