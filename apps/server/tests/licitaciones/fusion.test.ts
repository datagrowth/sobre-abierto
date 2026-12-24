import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fusionar, type Version } from '../../src/dominios/licitaciones/fusion.js';
import type { LicitacionData } from '../../src/dominios/licitaciones/placsp/mapper.js';
import { licitacion } from '../helpers/sinteticas.js';

const MADRID = 'https://contratos-publicos.comunidad.madrid/contrato-publico/servicio-ejemplo';
const PLACSP =
  'https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&idEvl=Ab%2B%2FcdEFghIJklMNopQRst%3D%3D';

function version(fuente: LicitacionData['fuente'], dia: string, cambios: Partial<LicitacionData> = {}): Version {
  const l = licitacion({ titulo: 'Servicio de datos de ejemplo', publicada: dia });
  const url = fuente === 'perfiles' || fuente === 'boe' ? PLACSP : MADRID;
  return { l: { ...l, fuente, url, ...cambios }, baja: null, mapper: fuente === 'boe' ? null : 2 };
}
const lote = (id: string, cambios = {}) => ({ id, nombre: null, presupuesto_sin_iva: null, cpvs: [], ...cambios });
const ganador = (l: string | null, nif: string | null, nombre = 'Empresa de Ejemplo SL') =>
  licitacion({
    titulo: 'x',
    publicada: '2026-12-01',
    ganadores: [{ nif, nombre, importe: 10, ofertas: 1, ...(l ? { lote: l } : {}) }],
  }).resultados[0]!;

/** El mismo resultado llegue quien llegue antes. */
function juntar(a: Version, b: Version, guardados: string[] = []) {
  const r = fusionar([a, b], guardados);
  assert.deepEqual(fusionar([b, a], guardados), r);
  return r;
}

test('should_prefer_the_publishing_platform_and_fill_its_gaps_with_the_copy', () => {
  const original = version('madrid', '2026-12-01', { titulo: 'Original', valor_estimado: null, cpvs: [] });
  const copia = version('agregadas', '2026-12-02', { titulo: 'Copia', valor_estimado: 90, cpvs: ['72000000'] });
  const { l } = juntar(original, copia);
  assert.equal(l.titulo, 'Original');
  assert.equal(l.valor_estimado, 90);
  assert.deepEqual(l.cpvs, ['72000000']);
  assert.equal(l.actualizada_en, copia.l.actualizada_en, 'lleva la fecha más reciente');
});

test('should_take_the_first_announcement_and_the_text_in_spanish_wherever_they_are', () => {
  const nombres = (l: LicitacionData) => [l.titulo, l.lotes[0]!.nombre];
  const original = version('madrid', '2026-12-10', {
    titulo: 'Servei de manteniment de les dades',
    lotes: [lote('1', { nombre: 'Subministrament amb els equips' })],
  });
  const copia = version('agregadas', '2026-12-02', {
    titulo: 'Servicio de mantenimiento de los datos',
    lotes: [lote('1', { nombre: 'Suministro con los equipos' })],
  });
  const { l } = juntar(original, copia);
  assert.deepEqual(nombres(l), ['Servicio de mantenimiento de los datos', 'Suministro con los equipos']);
  assert.equal(l.publicada_en, '2026-12-02');
  assert.equal(
    juntar(original, version('agregadas', '2026-12-02', { titulo: 'Els serveis' })).l.titulo,
    original.l.titulo,
  );
});

test('should_not_take_the_seconds_of_a_deadline_for_another_deadline', () => {
  const plazo = (original: string, copia: string) =>
    juntar(
      version('madrid', '2026-12-10', { fecha_limite: original }),
      version('agregadas', '2026-12-11', { fecha_limite: copia }),
    ).l.fecha_limite;
  assert.equal(plazo('2027-01-15T23:59:00', '2027-01-15T23:59:59'), '2027-01-15T23:59:59');
  assert.equal(
    plazo('2027-01-22T23:59:00', '2027-01-15T23:59:59'),
    '2027-01-22T23:59:00',
    'el original lo ha ampliado',
  );
  assert.equal(plazo('2027-01-10T23:59:00', '2027-01-15T23:59:59'), '2027-01-10T23:59:00');
});

test('should_take_a_later_phase_from_the_copy_only_when_the_original_is_out_of_term', () => {
  const con = (limite: string) => version('madrid', '2026-12-01', { estado: 'PUB', fecha_limite: limite });
  const de = (estado: string) => version('agregadas', '2026-12-10', { estado });
  assert.equal(juntar(con('2026-12-05T14:00:00'), de('ADJ')).l.estado, 'ADJ');
  assert.equal(juntar(con('2026-12-05T14:00:00'), de('ANUL')).l.estado, 'ANUL');
  assert.equal(juntar(con('2026-12-20T14:00:00'), de('ADJ')).l.estado, 'PUB');
  assert.equal(juntar(con('2026-12-20T14:00:00'), de('ANUL')).l.estado, 'PUB');
  const resuelta = version('madrid', '2026-12-01', { estado: 'RES' });
  assert.equal(juntar(resuelta, de('EV')).l.estado, 'RES', 'una copia atrasada no la devuelve a una fase anterior');
});

test('should_open_a_prior_notice_when_the_gazette_announces_the_tender', () => {
  const previo = version('perfiles', '2026-12-01', { estado: 'PRE', fecha_limite: null });
  const anuncio = version('boe', '2026-12-10', { estado: 'PUB', fecha_limite: '2027-01-15T14:00:00' });
  const { l } = juntar(previo, anuncio);
  assert.deepEqual([l.estado, l.fecha_limite], ['PUB', '2027-01-15T14:00:00']);
});

test('should_let_a_later_gazette_extend_the_deadline_but_never_shorten_it', () => {
  const placsp = version('perfiles', '2026-12-05', { fecha_limite: '2027-01-20T14:00:00' });
  const boe = (dia: string, limite: string) => version('boe', dia, { fecha_limite: limite });
  assert.equal(juntar(placsp, boe('2026-12-08', '2027-01-30T14:00:00')).l.fecha_limite, '2027-01-30T14:00:00');
  assert.equal(juntar(placsp, boe('2026-12-08', '2027-01-10T14:00:00')).l.fecha_limite, '2027-01-20T14:00:00');
  assert.equal(juntar(placsp, boe('2026-12-02', '2027-01-30T14:00:00')).l.fecha_limite, '2027-01-20T14:00:00');
});

test('should_ignore_a_withdrawal_by_the_copy_while_the_original_is_in_term', () => {
  const baja = { cuando: '2026-12-10T10:00:00Z', motivo: 'Cierre' };
  const con = (limite: string) => version('madrid', '2026-12-01', { fecha_limite: limite });
  const copia = { ...version('agregadas', '2026-12-02'), baja };
  assert.equal(juntar(con('2026-12-20T14:00:00'), copia).baja, null);
  assert.deepEqual(juntar(con('2026-12-05T14:00:00'), copia).baja, baja);
  const retirada = { ...version('perfiles', '2026-12-01'), baja };
  assert.deepEqual(juntar(retirada, version('boe', '2026-12-15')).baja, baja, 'otra fuente no la reabre');
});

test('should_join_lots_by_number_and_keep_the_stored_code', () => {
  const original = version('madrid', '2026-12-01', {
    lotes: [lote('1', { nombre: 'Uno' }), lote('2')],
    criterios: [{ tipo: 'OBJ', descripcion: 'Precio', peso: 60, nota: null, lote: '1' }],
  });
  const copia = version('agregadas', '2026-12-02', { lotes: [lote('01', { presupuesto_sin_iva: 5 }), lote('03')] });
  const { l } = juntar(original, copia, ['01', '02']);
  assert.deepEqual(
    l.lotes.map((x) => [x.id, x.nombre, x.presupuesto_sin_iva]),
    [
      ['01', 'Uno', 5],
      ['02', null, null],
      ['03', null, null],
    ],
  );
  assert.equal(l.criterios[0]!.lote, '01');
});

test('should_not_join_lots_when_a_source_uses_both_spellings', () => {
  const original = version('madrid', '2026-12-01', { lotes: [lote('1'), lote('01')] });
  const { l } = juntar(original, version('agregadas', '2026-12-02', { lotes: [lote('1')] }));
  assert.deepEqual(
    l.lotes.map((x) => x.id),
    ['1', '01'],
  );
});

test('should_never_count_the_same_award_twice', () => {
  const con = (fuente: 'madrid' | 'agregadas', ...resultados: LicitacionData['resultados']) =>
    version(fuente, '2026-12-01', { estado: 'RES', resultados });
  const lotesDe = (a: Version, b: Version) => juntar(a, b).l.resultados.map((r) => [r.lote, r.adjudicatario_nif]);
  const uno = ganador('1', 'B00000018');
  const dos = ganador('2', 'B00000026');
  assert.deepEqual(lotesDe(con('madrid', uno), con('agregadas', ganador('01', 'B00000018'), dos)), [
    ['1', 'B00000018'],
    ['2', 'B00000026'],
  ]);
  const entero = ganador(null, 'B00000018');
  assert.deepEqual(lotesDe(con('madrid', entero), con('agregadas', uno)), [[null, 'B00000018']]);
  assert.deepEqual(lotesDe(con('madrid', uno), con('agregadas', entero)), [['1', 'B00000018']]);
});

test('should_not_take_awards_from_a_copy_while_the_original_is_in_term', () => {
  const con = (limite: string) => version('madrid', '2026-12-01', { estado: 'PUB', fecha_limite: limite });
  const copia = version('agregadas', '2026-12-10', { estado: 'RES', resultados: [ganador(null, 'B00000000')] });
  assert.deepEqual(juntar(con('2026-12-20T14:00:00'), copia).l.resultados, []);
  assert.equal(juntar(con('2026-12-05T14:00:00'), copia).l.resultados.length, 1);
});

test('should_replace_a_masked_tax_id_with_the_complete_one', () => {
  const con = (fuente: 'madrid' | 'agregadas', nif: string) =>
    version(fuente, '2026-12-01', { estado: 'RES', resultados: [ganador('1', nif)] });
  const { l } = juntar(con('madrid', '***0001**'), con('agregadas', 'B00000018'));
  assert.deepEqual(
    l.resultados.map((r) => r.adjudicatario_nif),
    ['B00000018'],
  );
});

test('should_list_the_documents_of_every_source_once', () => {
  const doc = (n: string) => ({ clase: 'pcap' as const, nombre: n, url: `https://ejemplo.es/${n}`, hash: null });
  const { l } = juntar(
    version('madrid', '2026-12-01', { documentos: [doc('a'), doc('b')] }),
    version('agregadas', '2026-12-02', { documentos: [doc('b'), doc('c')] }),
  );
  assert.deepEqual(
    l.documentos.map((d) => d.nombre),
    ['a', 'b', 'c'],
  );
});

test('should_keep_the_reader_version_of_the_source_that_lists_the_documents', () => {
  const vieja = { ...version('perfiles', '2026-12-01'), mapper: 1 };
  assert.equal(juntar(vieja, version('boe', '2026-12-02')).mapper, 1);
  assert.equal(fusionar([version('boe', '2026-12-02')]).mapper, null);
});

test('should_match_by_name_the_lots_that_the_copy_numbers_its_own_way', () => {
  const lotes = (a: string, b: string, nombres = ['Norte', 'Sur']) => [
    lote(a, { nombre: nombres[0] }),
    lote(b, { nombre: nombres[1] }),
  ];
  const precio = (l: string) => ({ tipo: 'OBJ', descripcion: 'Precio', peso: 60, nota: null, lote: l });
  const original = version('madrid', '2026-12-01', { lotes: lotes('1', '2'), criterios: [precio('2')] });
  const copia = (nombres: string[]) =>
    version('agregadas', '2026-12-02', {
      lotes: lotes('668887', '668888', nombres),
      resultados: [ganador('668888', 'B00000018')],
    });
  const leer = (nombres: string[], guardados: string[] = []) => {
    const { l } = juntar(original, copia(nombres), guardados);
    return [l.lotes.map((x) => x.id), l.criterios.map((c) => c.lote), l.resultados.map((r) => r.lote)];
  };
  assert.deepEqual(leer(['NORTE', 'S u r']), [['1', '2'], ['2'], ['2']]);
  assert.deepEqual(leer(['Norte', 'Sur'], ['668887', '668888']), [['668887', '668888'], ['668888'], ['668888']]);
  assert.deepEqual(leer(['Norte', 'Norte']), [['1', '2'], ['2'], []], 'con dos iguales no se sabe cuál es');
  // Los que no se sabe cuáles son no se suman: saldrían dos veces. Se queda la lista que ya se conocía.
  assert.deepEqual(leer(['Otro', 'Otro']), [['1', '2'], ['2'], []]);
  assert.deepEqual(leer(['Otro', 'Otro'], ['668887', '668888']), [['668887', '668888'], [], ['668888']]);
});

test('should_name_the_body_as_the_copy_does_when_only_the_name_identifies_it', () => {
  const de = (nif: string | null, nombre: string, superior: string | null) => ({
    organo: { nombre, nif, dir3: null, ciudad: null, superior },
  });
  const leer = (nif: string | null) => {
    const original = version('madrid', '2026-12-02', de(nif, 'Ayuntamiento de Ejemplo', 'Ayuntamiento de Ejemplo'));
    const copia = version('agregadas', '2026-12-01', de(null, 'Ayuntamiento de Ejemplo-Alcaldía', null));
    const { organo } = juntar(original, copia).l;
    return [organo.nombre, organo.superior];
  };
  assert.deepEqual(leer(null), ['Ayuntamiento de Ejemplo-Alcaldía', null]);
  assert.deepEqual(leer('P0000004B'), ['Ayuntamiento de Ejemplo', 'Ayuntamiento de Ejemplo']);
});

test('should_not_repeat_a_document_that_the_copy_links_somewhere_else', () => {
  const doc = (nombre: string, url: string) => ({ clase: 'pcap' as const, nombre, url, hash: null });
  const original = version('madrid', '2026-12-01', { documentos: [doc('PCAP.pdf', 'u:1'), doc('PCAP.pdf', 'u:2')] });
  const copia = version('agregadas', '2026-12-02', { documentos: [doc('pcap.pdf ', 'u:3'), doc('Anexo.pdf', 'u:4')] });
  assert.deepEqual(
    juntar(original, copia).l.documentos.map((d) => d.url),
    ['u:1', 'u:2', 'u:4'],
    'dentro de una misma fuente, dos con el mismo nombre son dos',
  );
});

test('should_use_what_a_person_typed_only_where_no_source_says_anything', () => {
  // Arrange: el anuncio previo, en catalán, y el alta a mano, posterior, en castellano y ya con plazo
  const oficial = version('perfiles', '2026-12-01', {
    estado: 'PRE',
    titulo: 'Servei de manteniment de les dades',
    presupuesto_sin_iva: null,
    url: null,
  });
  const aMano = version('manual', '2026-12-10', {
    estado: 'PUB',
    titulo: 'Servicio de mantenimiento de los datos',
    presupuesto_sin_iva: 900,
    url: PLACSP,
    fecha_limite: '2027-01-15T14:00:00',
  });

  // Act
  const { l } = juntar(oficial, aMano);

  // Assert
  assert.deepEqual([l.estado, l.titulo], ['PRE', 'Servei de manteniment de les dades']);
  assert.deepEqual([l.presupuesto_sin_iva, l.fecha_limite], [900, '2027-01-15T14:00:00']);
  assert.equal(l.url, null, 'el enlace escrito a mano no pasa por el de la fuente');
  assert.equal(fusionar([aMano]).l.url, PLACSP);
  const boletin = version('boe', '2026-12-02', { titulo: 'Anuncio de ejemplo' });
  assert.equal(juntar(boletin, aMano).l.titulo, 'Anuncio de ejemplo', 'también va por detrás de un boletín');
});
