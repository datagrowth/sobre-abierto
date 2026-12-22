import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leerAnuncio } from '../../src/dominios/licitaciones/euskadi/anuncios.js';
import { conFicha } from '../../src/dominios/licitaciones/euskadi/ficha.js';
import { valoracionDe } from '../../src/dominios/licitaciones/valoracion.js';
import { anuncio, ficha, fila, PLIEGOS, suelta, titulo } from '../helpers/euskadi.js';

function leer(partes: Parameters<typeof ficha>[0] = {}, cambios: Parameters<typeof anuncio>[1] = {}) {
  const abierto = leerAnuncio(anuncio(1, cambios)).data!.abierto!;
  const r = conFicha(abierto, ficha(partes));
  assert.ok(r.data, r.error?.message);
  return r.data;
}
type Fila = Parameters<typeof valoracionDe>[0];
const OBJETO = [fila('CPV', '72310000-1 - Datos (Principal)')];
const COSTE = titulo('Criterios relativos al coste (en caso de pluralidad de criterios)');
const CALIDAD = titulo('Criterios de calidad (en su caso)');
const criterio = (texto: string, peso: string) => [fila('Criterio', texto), fila('Ponderaci&oacute;n', peso)];

test('should_put_the_main_code_first_and_leave_the_contacts_out', () => {
  const l = leer({
    objeto: [
      fila('CPV', '72320000-4 - Servicios de bases de datos'),
      fila('CPV', '72310000-1 - Servicios de tratamiento (Principal)'),
      fila('C&oacute;digo NUTS', 'ES212 - Gipuzkoa'),
      fila('C&oacute;digo NUTS', 'ES21 - Pa&iacute;s Vasco (Principal)'),
    ],
  });
  assert.deepEqual([l.cpvs, l.nuts, l.lugar], [['72310000', '72320000'], 'ES21', 'País Vasco']);
  assert.doesNotMatch(JSON.stringify(l), /Persona A|example\.org|P0000004B/);
});

test('should_not_read_what_the_page_has_commented_out', () => {
  const l = leer({
    objeto: [
      fila('CPV', '72310000-1 - Datos (Principal)'),
      `<!-- ${fila('CPV', '45000000-7 - Obras')} -->`,
      fila('CPV', '72320000-4 - Bases de datos'),
      `<!-- ${fila('CPV', '79000000-4 - Servicios')}`,
    ],
  });
  assert.deepEqual(l.cpvs, ['72310000', '72320000'], 'el que no se cierra llega hasta el final');
});

test('should_classify_the_documents_and_link_them_where_they_are_downloaded', () => {
  const l = leer({
    ficheros: [
      ...PLIEGOS.slice(0, 1),
      fila('Tipo de fichero', 'Car&aacute;tula'),
      fila('Nombre del fichero', 'Memoria.pdf', 13),
      fila('Tipo de fichero', 'Memoria justificativa'),
      // Los enlaces del DEUC van en celdas sin etiqueta, y no son el tipo de ese fichero.
      fila('Nombre del fichero', 'DEUC.xml', 14),
      fila('Tipo de fichero', 'DEUC'),
      suelta('DEUC servicio en línea'),
      ...PLIEGOS.slice(2),
    ],
  });
  assert.deepEqual(
    l.documentos.map((d) => [d.clase, d.nombre]),
    [
      ['adicional', 'PCAP.pdf'],
      ['otro', 'Memoria.pdf'],
      ['adicional', 'DEUC.xml'],
      ['ppt', 'PPT.pdf'],
      ['otro', 'Consulta 1.pdf'],
    ],
  );
  assert.equal(
    l.documentos[3]!.url,
    'https://www.contratacion.euskadi.eus/ac70cPublicidadWar/downloadDokusiREST/descargaFicheroPorIdFichero?idFichero=12&R01HNoPortal=true',
  );
});

test('should_read_lengths_guarantees_and_amounts_as_they_are_written', () => {
  const duracion = (v: string) => {
    const l = leer({ objeto: [...OBJETO, fila('Duraci&oacute;n del contrato', v)] });
    return l.periodo ?? l.duracion;
  };
  assert.deepEqual(duracion('18 Meses'), { valor: 18, unidad: 'MON' });
  assert.deepEqual(duracion('8 Semanas'), { valor: 56, unidad: 'DAY' });
  assert.deepEqual(duracion('01/02/2027 - 31/12/2027'), { inicio: '2027-02-01', fin: '2027-12-31' });
  assert.equal(duracion('Ver pliego'), null);
  const garantia = (hay: string, cuanto: string) =>
    leer({
      economicos: [
        fila('Garant&iacute;a definitiva', hay),
        fila('Importe de la garant&iacute;a definitiva', cuanto),
        fila('Presupuesto del contrato sin IVA', '0'),
      ],
    });
  assert.deepEqual(garantia('S&iacute;', '5.0% del importe de adjudicación').garantias, [
    { tipo: '2', porcentaje: 5, importe: null },
  ]);
  assert.deepEqual(garantia('S&iacute;', 'Ver el apartado O').garantias, []);
  assert.deepEqual(garantia('No', '5%').garantias, []);
  assert.equal(garantia('No', '').presupuesto_sin_iva, 38_235.96, 'un importe a cero es que no lo dan');
});

test('should_only_say_how_offers_are_judged_when_the_text_says_it', () => {
  const con = (...criterios: string[]) => {
    const l = leer({ objeto: [...OBJETO, ...criterios] });
    const etiquetas =
      valoracionDe({ datos: JSON.stringify(l), lotes_elegidos: null } as Fila)?.marcas.map((m) => m.tipo) ?? [];
    return [l.criterios.map((c) => [c.tipo, c.subtipo, c.peso]), etiquetas];
  };
  assert.deepEqual(con(COSTE, ...criterio('Oferta económica', '100')), [[['OBJ', '1', 100]], ['solo_precio']]);
  assert.deepEqual(con(fila('Criterios de adjudicaci&oacute;n', 'Mejor precio')), [
    [['OBJ', '1', null]],
    ['solo_precio'],
  ]);
  // El órgano mete en «coste» también lo que no lo es.
  assert.deepEqual(con(COSTE, ...criterio('Criterios subjetivos', '9'), ...criterio('Criterios objetivos', '91')), [
    [
      ['SUBJ', null, 9],
      ['OBJ', null, 91],
    ],
    [],
  ]);
  assert.deepEqual(con(COSTE, ...criterio('Precio', '80'), CALIDAD, ...criterio('Experiencia', '20')), [
    [
      ['OBJ', '1', 80],
      [null, null, 20],
    ],
    [],
  ]);
});

test('should_give_each_lot_a_short_code_its_criteria_and_its_name', () => {
  const lote = (id: string, objeto: string, ...mas: string[]) => [
    fila('Identificador', id),
    fila('Objeto del contrato', objeto),
    fila('CPV', '72320000-4 - Datos (Principal)'),
    ...mas,
  ];
  const [uno, dos] = [criterio('Precio', '60'), criterio('Precio', '80')];
  const l = leer({
    objeto: [...OBJETO, COSTE, ...uno, ...dos],
    lotes: [lote('Lote 01: norte', 'Vehículos', COSTE, ...uno), lote('Lote 02: sur', 'Vehículos', COSTE, ...dos)],
  });
  assert.deepEqual(
    l.lotes.map((x) => [x.id, x.nombre, x.cpvs]),
    [
      ['1', 'Lote 01: norte · Vehículos', ['72320000']],
      ['2', 'Lote 02: sur · Vehículos', ['72320000']],
    ],
  );
  assert.deepEqual(
    l.criterios.map((c) => [c.lote, c.peso]),
    [
      ['1', 60],
      ['2', 80],
    ],
    'los del contrato son los mismos otra vez',
  );
  assert.equal(l.presentacion.codigo, '2');
  const deLosDos = leer({ lotes: [lote('A', 'Norte', COSTE, ...uno), lote('B', 'Sur', COSTE, ...uno)] });
  assert.deepEqual([deLosDos.lotes.map((x) => x.id), deLosDos.criterios.map((c) => c.lote)], [['1', '2'], [null]]);
});

test('should_tell_which_lots_were_awarded_and_which_were_not', () => {
  const l = leer({
    estado: 'Formalizado / En ejecución',
    lotes: [
      [fila('Identificador', 'NORTE'), fila('Objeto del contrato', 'Lote 1 - Norte')],
      [fila('Identificador', 'SUR'), fila('Objeto del contrato', 'Lote 2 - Sur')],
    ],
    resolucion: [
      fila('Nº de licitadores presentados', '3'),
      titulo('Adjudicaci&oacute;n'),
      fila('Precio sin IVA', '167.956,6'),
      fila('Raz&oacute;n social', 'Empresa de Ejemplo, S.L.'),
      fila('CIF', 'B00000018'),
      fila('Lote', 'NORTE'),
      titulo('Desierto'),
      fila('Lote', 'SUR'),
      titulo('Desistimiento/Renuncia'),
      fila('Lote', 'OTRO QUE NO EST&Aacute;'),
      titulo('Documentos resoluci&oacute;n'),
    ],
  });
  assert.equal(l.estado, 'RES');
  assert.deepEqual(
    l.resultados.map((r) => [r.lote, r.codigo, r.adjudicatario_nif, r.importe_sin_iva, r.ofertas]),
    [
      ['1', '9', 'B00000018', 167_956.6, null],
      ['2', '3', null, null, null],
    ],
  );
  assert.deepEqual(
    leer({ resolucion: [titulo('Desierto')] }).resultados,
    [],
    'mientras está en plazo no hay resultado',
  );
});

test('should_reject_a_page_that_is_not_the_one_of_a_tender', () => {
  const abierto = leerAnuncio(anuncio(1)).data!.abierto!;
  for (const html of ['', '<html>Error</html>', ficha({ estado: 'Otra cosa' }), ficha({ objeto: [] })])
    assert.equal(conFicha(abierto, html).error?.code, 'ficha_invalida');
  assert.equal(leerAnuncio(anuncio(1, { mainEntityOfPage: 'https://example.org/1' })).error?.code, 'entrada_invalida');
});

test('should_number_the_lots_by_position_when_their_numbers_are_repeated', () => {
  const lote = (id: string) => [fila('Identificador', id), fila('Objeto del contrato', `Zona ${id}`)];
  assert.deepEqual(
    leer({ lotes: [lote('1 A'), lote('1 B')] }).lotes.map((x) => x.id),
    ['1', '2'],
  );
});

test('should_keep_open_a_tender_suspended_by_an_appeal', () => {
  assert.equal(leer({ estado: 'Suspension por recurso' }).estado, 'PUB');
});

test('should_pass_over_a_notice_that_is_not_a_tender', () => {
  const r = leerAnuncio({ ...anuncio(1), code: undefined, contractProcedureStatus: undefined });
  assert.deepEqual([r.error, r.data?.abierto], [null, null]);
});
