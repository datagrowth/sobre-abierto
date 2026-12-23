// Afinidad temática 0-100: lo que se parece una licitación a lo que ya hemos presentado, por el título y el CPV.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { abrirNucleo } from '../../src/nucleo/db.js';
import { afinidadDe, contextoAfinidad, type Tema } from '../../src/dominios/licitaciones/afinidad.js';
import { palabrasObjeto, pesosDe, similitud } from '../../src/dominios/licitaciones/antecedentes/texto.js';
import { abrirLicitaciones, guardarLicitacion, type Db } from '../../src/dominios/licitaciones/store.js';
import { licitacion, type Sintetica } from '../helpers/sinteticas.js';

process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lic-afinidad-'));
const abiertas: Db[] = [];
after(() => {
  abiertas.forEach((d) => d.close());
  fs.rmSync(tmp, { recursive: true, force: true });
});

const AHORA = Date.parse('2026-10-22T08:00:00Z');

// Lo que publica cualquier órgano: sin esto no se sabe qué palabras son corrientes y cuáles dicen de qué es un contrato.
const OBJETOS =
  `limpieza de edificios|limpieza de colegios públicos|mantenimiento de zonas verdes|mantenimiento de ascensores
mantenimiento de instalaciones eléctricas|suministro de material de oficina|suministro de energía eléctrica
suministro de vehículos|suministro de equipos informáticos|obras de pavimentación de calles|obras de rehabilitación de vivienda
obras de reforma del centro de salud|redacción de proyecto y dirección de obra|ayuda a domicilio|comedor escolar
transporte escolar|vigilancia y seguridad|gestión de la escuela infantil|mantenimiento de aplicaciones informáticas
desarrollo de la sede electrónica|formación en prevención de riesgos laborales|formación en idiomas
campaña de publicidad institucional|promoción turística en ferias|organización de eventos culturales
consultoría para la gestión de fondos|sistema de información geográfica|analítica de datos sanitarios
cuadro de mando de indicadores|encuestas de satisfacción|estudio de mercado|plataforma de datos abiertos`.split(
    /[|\n]/,
  );
const SITIOS = ['Villauno', 'Villados', 'Villatres', 'Villacuatro', 'Villacinco', 'Villaseis'];
const CORPUS = OBJETOS.flatMap((o) => SITIOS.map((s) => `Servicio de ${o} del Ayuntamiento de ${s}`));

type Presentada = Sintetica & { lote?: string };
const organo = (nombre: string, superior: string | null = null) => ({ nombre, nif: 'Q0000001A', superior });

function conPresentadas(presentadas: Presentada[]): Db {
  const dir = path.join(tmp, String(abiertas.length + 1));
  abrirNucleo(dir).close();
  const db = abrirLicitaciones(dir);
  abiertas.push(db);
  db.transaction(() => {
    for (const titulo of CORPUS) guardarLicitacion(db, licitacion({ titulo, publicada: '2026-09-01' }));
    for (const p of presentadas) {
      const l = licitacion(p);
      guardarLicitacion(db, l);
      db.prepare(
        "INSERT INTO propuestas (licitacion_id, lote, presentada_en, resultado, creada_en, actualizada_en) VALUES (?, ?, '2026-05-01', 'perdida', 'x', 'x')",
      ).run(l.id, p.lote ?? '');
    }
  })();
  return db;
}

const tema = (t: Partial<Tema> & { titulo: string }): Tema => ({
  lotes: [],
  cpvs: [],
  organo: 'Ayuntamiento de Villazul',
  ...t,
});
const afinidad = (db: Db, t: Tema, perfil: { cpv_experiencia?: string[] } | null = null) =>
  afinidadDe(contextoAfinidad(db, perfil, AHORA), t);

const NUESTRAS: Presentada[] = [
  {
    titulo: 'Servicio de analítica de datos y cuadros de mando para la Universidad de Villadora',
    publicada: '2026-03-01',
    organo: organo('Universidad de Villadora'),
    cpv: '72316000',
  },
  {
    titulo: 'Realización de encuestas de satisfacción a turistas en Isla Ejemplo',
    publicada: '2026-03-01',
    organo: organo('Cabildo de Isla Ejemplo'),
    cpv: '79310000',
  },
  {
    titulo: 'Curso de inteligencia artificial para el personal del Cabildo de Isla Ejemplo',
    publicada: '2026-03-01',
    organo: organo('Cabildo de Isla Ejemplo'),
    cpv: '80500000',
  },
  {
    titulo: 'Plan de marketing del turismo de naturaleza',
    publicada: '2026-03-01',
    organo: organo('Patronato de Turismo de Isla Ejemplo'),
    cpv: '79342000',
  },
];

test('should_score_our_subjects_high_and_the_others_low_even_in_the_same_place', () => {
  // Arrange
  const db = conPresentadas(NUESTRAS);
  const deLoNuestro = [
    'Desarrollo de analítica de datos con cuadros de mando',
    'Encuestas de satisfacción a visitantes',
    'Formación en inteligencia artificial para empleados públicos',
    'Campaña de marketing para el turismo de cruceros',
  ];
  // El sitio y el órgano son los de lo presentado, y el objeto no.
  const deOtros: [string, string][] = [
    ['Servicio de limpieza de edificios de Isla Ejemplo', 'Cabildo de Isla Ejemplo'],
    ['Suministro de mobiliario para la Universidad de Villadora', 'Universidad de Villadora'],
    ['Limpieza de las oficinas del Patronato de Turismo de Isla Ejemplo', 'Patronato de Turismo de Isla Ejemplo'],
    ['Mantenimiento del sistema de climatización', 'Ayuntamiento de Villazul'],
  ];

  // Act
  const altas = deLoNuestro.map((titulo) => afinidad(db, tema({ titulo })).valor!);
  const bajas = deOtros.map(([titulo, de]) => afinidad(db, tema({ titulo, organo: de })).valor!);

  // Assert
  assert.ok(Math.min(...altas) >= 50, `lo nuestro: ${altas.join(', ')}`);
  assert.ok(Math.max(...bajas) <= 30, `lo demás: ${bajas.join(', ')}`);
});

test('should_measure_titles_like_the_previous_editions_of_a_contract', () => {
  // Arrange: sin palabras del órgano por medio, el parecido es el de los antecedentes sobre 0,4
  const nuestro = 'Plan de marketing del turismo de naturaleza';
  const db = conPresentadas([{ titulo: nuestro, publicada: '2026-03-01' }]);
  const titulos = db.prepare('SELECT titulo FROM licitaciones').pluck().all() as string[];
  const pesos = pesosDe(titulos.map(palabrasObjeto));

  for (const titulo of [
    'Marketing de cruceros',
    'Plan de marketing de naturaleza y aventura',
    'Senderos de naturaleza',
  ]) {
    // Act
    const r = afinidad(db, tema({ titulo }));

    // Assert
    const parecido = similitud(palabrasObjeto(titulo), palabrasObjeto(nuestro), pesos);
    assert.ok(parecido > 0 && Math.abs(r.valor! - Math.min(100, (parecido / 0.4) * 100)) <= 1, `${titulo}: ${r.valor}`);
  }
});

test('should_recognise_our_subject_under_another_cpv', () => {
  // Arrange: el mismo servicio, publicado con el CPV de otra cosa
  const db = conPresentadas(NUESTRAS);

  // Act
  const r = afinidad(db, tema({ titulo: 'Analítica de datos y cuadros de mando', cpvs: ['45000000'] }));

  // Assert: los 60 puntos del título y ninguno del CPV
  assert.equal(r.valor, 60);
  assert.equal(
    r.detalle,
    'Título: 60 de 60, lo más parecido es «Analítica de datos y cuadros de mando para la Universidad…» · CPV: 0 de 40',
  );
});

test('should_not_take_the_same_cpv_as_the_same_subject', () => {
  // Arrange
  const db = conPresentadas(NUESTRAS);

  // Act
  const r = afinidad(db, tema({ titulo: 'Poda del arbolado viario', cpvs: ['72316000'] }));

  // Assert
  assert.equal(r.valor, 40);
  assert.equal(r.detalle, 'Título: 0 de 60, no se parece a lo que hemos presentado · CPV: 40 de 40');
});

test('should_count_only_the_cpv_when_nothing_has_been_presented', () => {
  // Arrange
  const db = conPresentadas([]);

  // Act
  const r = afinidad(db, tema({ titulo: 'Analítica de datos', cpvs: ['72316000'] }), { cpv_experiencia: ['7231'] });

  // Assert: las cuatro cifras del perfil valen 0,6
  assert.equal(r.valor, 60);
  assert.equal(r.detalle, 'Solo cuenta el CPV (60 de 100): aún no hemos presentado ninguna oferta.');
});

test('should_say_it_has_no_data_without_offers_nor_cpv_to_compare', () => {
  const r = afinidad(conPresentadas([]), tema({ titulo: 'Analítica de datos', cpvs: ['72316000'] }));

  assert.deepEqual(r, {
    valor: null,
    detalle: 'Sin datos: aún no hemos presentado ninguna oferta y no hay CPV con los que comparar.',
  });
});

test('should_count_only_the_title_when_there_is_no_cpv', () => {
  const r = afinidad(conPresentadas(NUESTRAS), tema({ titulo: 'Encuestas de satisfacción a turistas' }));

  assert.equal(r.valor, 100);
  assert.match(r.detalle, /^Solo cuenta el título \(100 de 100\), lo más parecido es «Encuestas de satisfacción/);
});

test('should_compare_titles_only_with_offers_in_the_same_language', () => {
  // Arrange: lo mismo, publicado en catalán
  const enCatalan = tema({ titulo: 'Servei d’anàlisi de dades amb quadres de comandament', cpvs: ['72316000'] });
  const soloEspanol = conPresentadas(NUESTRAS);
  const tambienCatalan = conPresentadas([
    ...NUESTRAS,
    { titulo: 'Servei d’anàlisi de dades per a l’ajuntament', publicada: '2026-03-01', cpv: '79310000' },
  ]);

  // Act
  const sinNada = afinidad(soloEspanol, enCatalan);
  const conOtra = afinidad(tambienCatalan, enCatalan);

  // Assert
  assert.equal(sinNada.valor, 100);
  assert.equal(
    sinNada.detalle,
    'Solo cuenta el CPV (100 de 100): el título está en catalán o valenciano y no hemos presentado ninguna oferta en esa lengua.',
  );
  assert.match(conOtra.detalle, /^Título: \d+ de 60, lo más parecido es «Servei d’anàlisi de dades/);
});

test('should_not_compare_a_title_with_an_offer_in_another_language_that_shares_a_word', () => {
  // Arrange: la única oferta que comparte «web» está en catalán
  const db = conPresentadas([
    ...NUESTRAS,
    { titulo: 'Servei de manteniment de la web per a visitants', publicada: '2026-03-01' },
  ]);

  // Act
  const r = afinidad(db, tema({ titulo: 'Alojamiento de la web y del correo' }));

  // Assert
  assert.equal(r.valor, 0);
});

test('should_read_technical_names_in_spanish_titles_as_spanish', () => {
  // Arrange: la «e» de «e-learning» y la «i» de «I+D+i» no son conjunciones de otra lengua
  const titulos = [
    'Plataforma de formación e-learning en competencias digitales',
    'Consultoría en proyectos de I+D+i',
    'Transformación digital: e-administración y analítica de datos',
  ];
  const db = conPresentadas(titulos.map((titulo) => ({ titulo, publicada: '2026-03-01' })));

  for (const titulo of titulos) {
    // Act
    const r = afinidad(db, tema({ titulo, organo: 'Ayuntamiento de Villados' }));

    // Assert
    assert.equal(r.valor, 100, r.detalle);
  }
  const otra = afinidad(db, tema({ titulo: 'Plataforma de formación para el empleo' }));
  assert.match(otra.detalle, /«Plataforma de formación e-learning/, 'y se compara con las demás en español');
});

test('should_read_each_language_of_a_bilingual_title_on_its_own', () => {
  // Arrange
  const enEspanol = conPresentadas(NUESTRAS);
  const bilingue = conPresentadas([
    { titulo: 'Datuen analitika eta aginte-taulak / Analítica de datos y cuadros de mando', publicada: '2026-03-01' },
  ]);

  // Act
  const candidata = afinidad(
    enEspanol,
    tema({ titulo: 'Servei d’enquestes per a turistes / Servicio de encuestas de satisfacción a turistas' }),
  );
  const contraBilingue = afinidad(bilingue, tema({ titulo: 'Analítica de datos y cuadros de mando' }));

  // Assert
  assert.equal(candidata.valor, 100, candidata.detalle);
  assert.equal(contraBilingue.valor, 100, contraBilingue.detalle);
});

test('should_ignore_a_title_that_does_not_say_what_the_contract_is', () => {
  const r = afinidad(
    conPresentadas(NUESTRAS),
    tema({ titulo: 'Contrato de servicios del Ayuntamiento de Villazul', cpvs: ['72316000'] }),
  );

  assert.equal(r.valor, 100);
  assert.equal(r.detalle, 'Solo cuenta el CPV (100 de 100): el título no dice de qué es el contrato.');
});

test('should_take_the_subject_from_the_lot_that_is_most_like_ours', () => {
  // Arrange
  const db = conPresentadas(NUESTRAS);
  const contrato = { titulo: 'Servicios de asistencia para la concejalía' };

  // Act
  const sinLote = afinidad(db, tema(contrato));
  const conLote = afinidad(
    db,
    tema({ ...contrato, lotes: ['Reparto de folletos', null, 'Encuestas de satisfacción a turistas'] }),
  );

  // Assert
  assert.equal(sinLote.valor, 0);
  assert.equal(conLote.valor, 100);
});

test('should_not_take_the_same_place_as_the_same_subject', () => {
  // Arrange: una isla en el título y «Zona norte» en el lote dicen dónde, no de qué
  const db = conPresentadas([
    {
      titulo: 'Encuestas a turistas en Fuerteventura',
      publicada: '2026-03-01',
      lotes: [{ id: '1', nombre: 'Zona norte', importe: 1000 }],
      lote: '1',
    },
  ]);

  // Act
  const limpieza = afinidad(db, tema({ titulo: 'Limpieza de playas de Fuerteventura', lotes: ['Zona norte'] }));
  const encuestas = afinidad(db, tema({ titulo: 'Encuestas a turistas en Tenerife', lotes: ['Zona sur'] }));

  // Assert
  assert.equal(limpieza.valor, 0);
  assert.equal(encuestas.valor, 100);
});

test('should_not_take_the_town_as_the_subject_when_the_organ_is_a_post', () => {
  // Arrange: en las plataformas agregadas el órgano es un cargo y el ayuntamiento, su superior
  const db = conPresentadas([
    {
      titulo: 'Página web de Villaverde',
      publicada: '2026-03-01',
      organo: organo('Junta de Gobierno Local', 'Ayuntamiento de Villaverde'),
    },
  ]);

  // Act
  const r = afinidad(db, tema({ titulo: 'Limpieza de Villaverde', organo: 'Ayuntamiento de Villaverde' }));

  // Assert
  assert.equal(r.valor, 0);
});

test('should_count_a_word_of_the_organ_when_it_is_the_subject_of_the_other_contract', () => {
  // Arrange: «turismo» está en el nombre del Patronato que nos contrató, pero para otro órgano es el tema
  const db = conPresentadas(NUESTRAS);
  const titulo = 'Estrategia de turismo';

  // Act
  const deOtro = afinidad(db, tema({ titulo }));
  const delPatronato = afinidad(db, tema({ titulo, organo: 'Patronato de Turismo de Isla Ejemplo' }));

  // Assert
  assert.ok(deOtro.valor! > 20, String(deOtro.valor));
  assert.equal(delPatronato.valor, 0);
});

test('should_read_a_short_lot_name_together_with_the_title', () => {
  // Arrange: con dos palabras, un lote puede ser dos pueblos: solo no basta
  const db = conPresentadas([
    {
      titulo: 'Estudio de movilidad y transporte público',
      publicada: '2026-03-01',
      lotes: [{ id: '1', nombre: 'Villauno y Villados', importe: 1000 }],
      lote: '1',
    },
  ]);

  // Act
  const otra = afinidad(db, tema({ titulo: 'Poda y tala del arbolado viario', lotes: ['Villauno y Villados'] }));

  // Assert
  assert.ok(otra.valor! < 60, String(otra.valor));
});

test('should_compare_with_the_lot_we_presented_an_offer_to', () => {
  // Arrange: el título del contrato no dice lo que hicimos, el lote sí
  const db = conPresentadas([
    {
      titulo: 'Servicios para la feria anual',
      publicada: '2026-03-01',
      lotes: [
        { id: '1', nombre: 'Montaje de carpas y escenarios', importe: 1000 },
        { id: '2', nombre: 'Estudio de impacto económico y encuestas', importe: 1000 },
      ],
      lote: '2',
    },
  ]);

  // Act
  const estudio = afinidad(db, tema({ titulo: 'Estudio de impacto económico del festival' }));
  const carpas = afinidad(db, tema({ titulo: 'Montaje de carpas y escenarios' }));

  // Assert
  assert.ok(estudio.valor! >= 80, String(estudio.valor));
  assert.match(estudio.detalle, /«Estudio de impacto económico y encuestas»/);
  assert.equal(carpas.valor, 0);
});

test('should_see_a_new_offer_without_waiting_for_the_word_weights_to_expire', () => {
  // Arrange
  const db = conPresentadas([]);
  const t = tema({ titulo: 'Poda del arbolado viario', cpvs: ['77340000'] });
  assert.equal(afinidad(db, t).valor, null);
  const l = licitacion({ titulo: 'Poda y tala del arbolado viario', publicada: '2026-06-01', cpv: '77340000' });
  guardarLicitacion(db, l);

  // Act
  db.prepare(
    "INSERT INTO propuestas (licitacion_id, lote, presentada_en, creada_en, actualizada_en) VALUES (?, '', '2026-07-01', 'x', 'x')",
  ).run(l.id);

  // Assert
  assert.equal(afinidad(db, t).valor, 100);
});
