import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agruparPorCaso, casosDe, notaDeProveedor, PLANTILLA_PROVEEDOR, proveedoresDe } from './proveedoresFormato.js';

const SIN_DATOS = { casos: [], ofrece: null, precio: null, enlace: null, contacto: null, notas: null };
const nota = (title, proveedor) => ({
  ...{ path: `Proveedores/${title}.md`, title, tipo: 'proveedor', revisar: false },
  proveedor: { ...SIN_DATOS, ...proveedor },
});
const NOTAS = [
  nota('Sondeos Ejemplo', { casos: ['Encuestas'], ofrece: 'Encuestas telefónicas' }),
  nota('Datos Ejemplo', { casos: ['Datos turísticos', 'encuestas'], notas: 'Dan una muestra gratis.' }),
  nota('Suelto', {}),
  { path: 'Casos/Aire.md', title: 'Aire', tipo: 'caso_exito', revisar: false },
];
const nombres = (grupos) => grupos.map((g) => [g.caso, g.proveedores.map((p) => p.title)]);

test('should_group_suppliers_by_case_with_the_ones_without_case_at_the_end', () => {
  const p = proveedoresDe(NOTAS);

  assert.deepEqual(nombres(agruparPorCaso(p)), [
    ['Datos turísticos', ['Datos Ejemplo']],
    ['Encuestas', ['Datos Ejemplo', 'Sondeos Ejemplo']],
    ['Sin caso', ['Suelto']],
  ]);
  assert.deepEqual(casosDe(p), ['Datos turísticos', 'Encuestas'], 'el mismo caso con otra mayúscula es uno');
});

test('should_filter_by_case_and_search_in_everything_known_of_a_supplier', () => {
  const p = proveedoresDe(NOTAS);

  assert.deepEqual(nombres(agruparPorCaso(p, { caso: 'Datos turísticos' })), [['Datos turísticos', ['Datos Ejemplo']]]);
  assert.deepEqual(nombres(agruparPorCaso(p, { texto: 'TELEFONICAS' })), [['Encuestas', ['Sondeos Ejemplo']]]);
  assert.deepEqual(nombres(agruparPorCaso(p, { caso: 'Encuestas', texto: 'muestra' })), [
    ['Encuestas', ['Datos Ejemplo']],
  ]);
  assert.deepEqual(agruparPorCaso(p, { texto: 'nada de esto' }), []);
});

test('should_write_the_note_of_a_supplier_without_breaking_its_header', () => {
  const contenido = notaDeProveedor({
    ...{ nombre: ' Datos: "Ejemplo" ', caso: 'Datos turísticos', ofrece: 'Aforos: diarios', precio: '' },
    ...{ enlace: 'https://datos.example.com', contacto: '+34 000 000 000', notas: '  Dan una muestra.\n---\nFin. ' },
  });

  assert.equal(
    contenido,
    [
      '---',
      'tipo: proveedor',
      'title: "Datos: \\"Ejemplo\\""',
      'caso: "Datos turísticos"',
      'ofrece: "Aforos: diarios"',
      'enlace: "https://datos.example.com"',
      'contacto: "+34 000 000 000"',
      '---',
      '',
      'Dan una muestra.',
      '---',
      'Fin.',
      '',
    ].join('\n'),
  );
});

test('should_give_a_template_with_every_field', () => {
  for (const campo of ['tipo: proveedor', 'title:', 'caso:', 'ofrece:', 'precio:', 'enlace:', 'contacto:'])
    assert.ok(PLANTILLA_PROVEEDOR.includes(`\n${campo}`), campo);
});
