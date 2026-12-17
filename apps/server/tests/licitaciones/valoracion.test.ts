// Etiquetas «Solo precio» y «Sin memoria técnica»: qué dice cada criterio de la PLACSP o de la ficha y cuándo
// es mejor no decir nada.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cumpleValoracion,
  valoracionDe,
  type TipoValoracion,
  type Valoracion,
} from '../../src/dominios/licitaciones/valoracion.js';
import type { FilaLotes } from '../../src/dominios/licitaciones/lotes.js';

const c = (
  tipo: string | null,
  subtipo: string | null,
  descripcion: string,
  peso: number | null,
  lote: string | null = null,
) => ({ tipo, subtipo, descripcion, peso, nota: null, lote });
const precio = (peso: number | null = 100, lote?: string) => c('OBJ', '1', 'Valoración de la oferta', peso, lote);
const plazo = (peso: number, lote?: string) => c('OBJ', '2', 'Reducción del plazo', peso, lote);
const memoria = (peso: number, lote?: string) => c('SUBJ', '99', 'Memoria técnica', peso, lote);
const fila = (criterios: unknown[], lotes: string[] = [], x: Partial<FilaLotes> = {}): FilaLotes => ({
  datos: JSON.stringify({ criterios, lotes: lotes.map((id) => ({ id })) }),
  ...x,
});
// Como lo guardaba el lector anterior: sin la clave «lote».
const deAntes = { tipo: 'OBJ', descripcion: 'Precio', peso: 100 };
const sinPeso = c('OBJ', '2', 'Reducción del plazo', null);
const intereses = (...ids: string[]) => ({
  lotes_interes: JSON.stringify(ids.map((id) => ({ id, motivo: 'Encaja' }))),
});
const interes = (id: string) => ({ lotes_interes: JSON.stringify([{ id, motivo: 'Encaja' }]) });
const deFicha = (descripcion: string, tipo = 'formula', sub: string[] = []) => ({
  descripcion,
  peso: 50,
  tipo,
  pagina: 1,
  subcriterios: sub.map((d) => ({ descripcion: d })),
});
const resumen = (v: Valoracion | null) => v && `${v.origen}: ${v.marcas.map((m) => m.texto).join(' + ')}`;

const TRES = ['1', '2', '3'];
const DOCE = Array.from({ length: 12 }, (_, i) => String(i + 1));
// Lote 1, solo precio; lote 2, sin memoria; lote 3, con memoria.
const MIXTO = [precio(100, '1'), precio(80, '2'), plazo(20, '2'), precio(60, '3'), memoria(40, '3')];

const CASOS: [string, FilaLotes, unknown[] | null, string | null][] = [
  // PLACSP, contrato entero
  ['código oficial de precio', fila([precio()]), null, 'placsp: Solo precio'],
  ['nombre exacto con otro código', fila([c('OBJ', '99', 'PRECIO.', 100)]), null, 'placsp: Solo precio'],
  ['«Oferta económica» con otro código', fila([c('OBJ', '2', 'Oferta económica', 100)]), null, 'placsp: Solo precio'],
  [
    'una línea que agrupa varios',
    fila([c('OBJ', '99', 'Oferta económica y otros', 100)]),
    null,
    'placsp: Sin memoria técnica',
  ],
  ['fórmulas además del precio', fila([precio(80), plazo(20)]), null, 'placsp: Sin memoria técnica'],
  ['algún juicio de valor', fila([precio(60), memoria(40)]), null, null],
  ['sin criterios publicados', fila([]), null, null],
  ['criterio sin tipo', fila([c(null, null, 'Precio', 100)]), null, null],
  ['faltan puntos por publicar', fila([precio(60)]), null, null],
  ['pesos redondeados', fila([precio(66.66), precio(33.33)]), null, 'placsp: Solo precio'],
  ['pesos en otra escala', fila([precio(10)]), null, 'placsp: Solo precio'],
  ['pesos sin publicar', fila([precio(null)]), null, 'placsp: Solo precio'],
  [
    'guardado antes de leer el subtipo',
    fila([{ tipo: 'OBJ', descripcion: 'Precio', peso: 100 }]),
    null,
    'placsp: Solo precio',
  ],
  // Pesos a medias: lo que falta por publicar puede ser una memoria
  ['un peso sin publicar y 60 puntos', fila([precio(60), sinPeso]), null, null],
  ['un peso sin publicar y otra escala', fila([precio(10), sinPeso]), null, null],
  ['un peso sin publicar y 100 puntos', fila([precio(100), sinPeso]), null, 'placsp: Sin memoria técnica'],
  ['el total, 98,99 no llega', fila([precio(98.99)]), null, null],
  ['el total, 99 llega', fila([precio(99)]), null, 'placsp: Solo precio'],
  ['pesos a medias en un lote', fila([precio(60, '1'), c('OBJ', '2', 'Plazo', null, '1')], ['1']), null, null],
  [
    'lotes de interés en otro orden',
    fila([precio(100, '1'), precio(100, '2'), precio(80, '3'), plazo(20, '3')], TRES, intereses('3', '2', '1')),
    null,
    'placsp: Solo precio · lotes 1 y 2 + Sin memoria técnica · lote 3',
  ],
  // PLACSP, por lotes
  ['una marca por etiqueta', fila(MIXTO, TRES), null, 'placsp: Solo precio · lote 1 + Sin memoria técnica · lote 2'],
  ['solo el lote de interés', fila(MIXTO, TRES, interes('2')), null, 'placsp: Sin memoria técnica · lote 2'],
  ['el lote de interés lleva memoria', fila(MIXTO, TRES, interes('3')), null, null],
  [
    'sin interés, los del prefiltro',
    fila(MIXTO, TRES, { lotes_prefiltro: '["1","3"]' }),
    null,
    'placsp: Solo precio · lote 1',
  ],
  [
    'iguales en todo el contrato',
    fila(
      TRES.map((l) => precio(100, l)),
      TRES,
      interes('2'),
    ),
    null,
    'placsp: Solo precio',
  ],
  [
    'dos lotes de tres',
    fila([precio(100, '1'), precio(100, '2'), memoria(100, '3')], TRES),
    null,
    'placsp: Solo precio · lotes 1 y 2',
  ],
  [
    'más de cinco, contados',
    fila([...DOCE.map((l) => precio(100, l)), memoria(100, '13')], [...DOCE, '13']),
    null,
    'placsp: Solo precio · 12 lotes',
  ],
  [
    'los del contrato valen en cada lote',
    fila([precio(80), plazo(20, '1'), memoria(20, '2')], ['1', '2']),
    null,
    'placsp: Sin memoria técnica · lote 1',
  ],
  ['un lote sin criterios no se conoce', fila([precio(100, '1')], ['1', '2']), null, 'placsp: Solo precio · lote 1'],
  ['todos obligatorios y uno con memoria', fila(MIXTO, TRES, { presentacion_lotes: '2' }), null, null],
  [
    'todos obligatorios y sin memoria',
    fila(MIXTO.slice(0, 3), ['1', '2'], { presentacion_lotes: '2' }),
    null,
    'placsp: Sin memoria técnica',
  ],
  // Ficha de Hermes
  ['la ficha manda', fila([precio()]), [deFicha('Oferta económica'), deFicha('Memoria', 'juicio_valor')], null],
  ['la ficha solo ve el precio', fila([]), [deFicha('Precio del servicio')], 'ficha: Solo precio'],
  [
    'un subcriterio no es el precio',
    fila([]),
    [deFicha('Proposición económica', 'formula', ['Precio hora', 'Plazo'])],
    'ficha: Sin memoria técnica',
  ],
  ['ficha sin criterios', fila([precio()]), [], 'placsp: Solo precio'],
  [
    'con criterios por lote manda la PLACSP',
    fila(MIXTO, TRES, interes('1')),
    [deFicha('Memoria', 'juicio_valor')],
    'placsp: Solo precio · lote 1',
  ],
  // La ficha no tapa un juicio de valor que publica la PLACSP
  ['la PLACSP publica una memoria', fila([precio(60), memoria(40)]), [deFicha('Precio')], null],
  ['la PLACSP publica una memoria sin peso', fila([c('SUBJ', null, 'Memoria', null)]), [deFicha('Precio')], null],
  ['la PLACSP no llega a 99 puntos', fila([precio(60)]), [deFicha('Precio')], 'ficha: Solo precio'],
  ['un criterio de la PLACSP sin tipo', fila([c(null, null, 'Otros', 40)]), [deFicha('Precio')], 'ficha: Solo precio'],
  // Guardado por el lector anterior, que no decía si un criterio era de un lote
  ['con lotes y sin la clave del lote', fila([deAntes], ['1', '2']), null, null],
  ['con lotes y la clave en unos sí y en otros no', fila([precio(100, '1'), deAntes], ['1']), null, null],
  ['con lotes y del contrato', fila([precio()], ['1', '2']), null, 'placsp: Solo precio'],
  ['sin lotes y sin la clave del lote', fila([deAntes]), null, 'placsp: Solo precio'],
  ['sin la clave del lote, con ficha', fila([deAntes], ['1', '2']), [deFicha('Precio')], 'ficha: Solo precio'],
  // Precio negado en la ficha
  ...(
    [
      ['Mejoras sin incremento de precio', 'Sin memoria técnica'],
      ['Formación no incluida en el precio', 'Sin memoria técnica'],
      ['Mejoras no valoradas en la oferta económica', 'Sin memoria técnica'],
      ['Horas extra sin coste en la proposición económica', 'Sin memoria técnica'],
      ['Precio y plazo de entrega', 'Solo precio'],
      ['Precio sin IVA', 'Solo precio'],
      ['Oferta económica (sin IVA): menor precio', 'Solo precio'],
      ['Importe sin IVA de la oferta económica', 'Solo precio'],
      ['Importe, sin incluir el IVA, de la oferta económica', 'Solo precio'],
      ['Importe (IVA no incluido) de la oferta económica', 'Solo precio'],
      ['Importe, no incluido el IVA, de la oferta económica', 'Solo precio'],
      [
        'Oferta económica por lote; hasta 40 puntos. Las ofertas anormalmente bajas no entran en el cálculo del precio medio',
        'Solo precio',
      ],
      ['Criterio no sujeto a juicio de valor: precio', 'Solo precio'],
      ['Criterios no evaluables mediante juicios de valor: precio', 'Solo precio'],
      ['Mejoras sin IVA y sin incremento de precio', 'Sin memoria técnica'],
      ['Casino: precio de la entrada', 'Solo precio'],
    ] as const
  ).map(([texto, etiqueta]): (typeof CASOS)[number] => [texto, fila([]), [deFicha(texto)], `ficha: ${etiqueta}`]),
  [
    'un subcriterio con el precio negado',
    fila([]),
    [deFicha('Precio', 'formula', ['Precio hora', 'Mejoras sin incremento de precio'])],
    'ficha: Sin memoria técnica',
  ],
];
for (const [caso, f, ficha, esperado] of CASOS)
  test(`should_label_by_what_scores: ${caso}`, () => {
    assert.equal(resumen(valoracionDe(f, ficha && JSON.stringify(ficha))), esperado);
  });

test('should_drop_the_label_of_the_ficha_while_the_placsp_publishes_a_memoria', () => {
  const ficha = JSON.stringify([deFicha('Precio')]);
  const versiones = [[precio()], [precio(60), memoria(40)], [precio()]];
  assert.deepEqual(
    versiones.map((criterios) => resumen(valoracionDe(fila(criterios), ficha))),
    ['ficha: Solo precio', null, 'ficha: Solo precio'],
  );
});

test('should_include_price_only_when_filtering_by_no_memoria', () => {
  const todas = [valoracionDe(fila([precio()])), valoracionDe(fila([precio(80), plazo(20)])), null];
  const pasan = (filtro: TipoValoracion[]) => todas.map((v) => cumpleValoracion(v, filtro));
  assert.deepEqual(pasan(['solo_precio']), [true, false, false]);
  assert.deepEqual(pasan(['sin_memoria']), [true, true, false]);
  assert.deepEqual(pasan([]), [true, true, true], 'sin filtro pasa todo');
});

test('should_not_label_when_the_json_is_not_understood', () => {
  assert.equal(valoracionDe({ datos: 'no es json' }), null);
  assert.deepEqual(valoracionDe(fila([precio()]), 'tampoco'), valoracionDe(fila([precio()])));
  assert.equal(valoracionDe(fila([precio(), { tipo: 'OBJ' }])), null, 'un criterio a medias descarta todos');
});

test('should_not_label_when_a_criterion_names_a_lot_the_contract_does_not_list', () => {
  assert.equal(valoracionDe(fila([precio(100), memoria(100, '9')], ['1'])), null);
  assert.equal(valoracionDe(fila([precio(100), memoria(100, '9')])), null);
});

test('should_list_up_to_five_lots_in_the_text', () => {
  const lotes = ['1', '2', '3', '4', '5', '6'];
  const criterios = [...lotes.slice(0, 4).map((l) => precio(100, l)), memoria(100, '5'), memoria(100, '6')];
  assert.equal(resumen(valoracionDe(fila(criterios, lotes))), 'placsp: Solo precio · lotes 1, 2, 3 y 4');
});

test('should_list_the_lots_in_the_order_of_the_contract', () => {
  const criterios = [precio(100, '1'), precio(100, '2'), precio(100, '3'), memoria(100, '4')];
  const v = valoracionDe(fila(criterios, ['1', '2', '3', '4'], intereses('3', '1', '2')));
  assert.deepEqual(v?.marcas[0]?.lotes, ['1', '2', '3']);
  assert.equal(v?.marcas[0]?.texto, 'Solo precio · lotes 1, 2 y 3');
});

test('should_accept_both_types_at_once_when_filtering', () => {
  const todas = [valoracionDe(fila([precio()])), valoracionDe(fila([precio(80), plazo(20)])), null];
  const ambos: TipoValoracion[] = ['solo_precio', 'sin_memoria'];
  assert.deepEqual(
    todas.map((v) => cumpleValoracion(v, ambos)),
    [true, true, false],
  );
  assert.deepEqual(
    todas.map((v) => cumpleValoracion(v, [...ambos].reverse())),
    [true, true, false],
  );
});
