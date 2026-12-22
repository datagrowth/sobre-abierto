import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { abrirNucleo } from '../../src/nucleo/db.js';
import { leerDetalle } from '../../src/dominios/licitaciones/cataluna/detalle.js';
import { detallesSinLeer, type DescargarDetalle } from '../../src/dominios/licitaciones/cataluna/detalles.js';
import { sincronizarCataluna, type DescargarCataluna } from '../../src/dominios/licitaciones/cataluna/sincronizar.js';
import { encolarPliegosNuevos } from '../../src/dominios/licitaciones/pliegos.js';
import { abrirLicitaciones, obtenerLicitacion, type Db } from '../../src/dominios/licitaciones/store.js';
import { parsearClasificacion } from '../../src/dominios/licitaciones/evaluador.js';
import { valoracionDe } from '../../src/dominios/licitaciones/valoracion.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const DESCARGA = 'https://contractaciopublica.cat/portal-api/descarrega-document';
const JSON_DE = 'https://contractaciopublica.cat/portal-api/documents-publicacio/json-xifrat';
const NOCHE = Date.parse('2026-12-22T19:00:00Z');
const hash = (n: number) => String(n).padStart(32, 'A');
const archivo = (id: number, titol: string) => ({ id, titol, hash: hash(id), path: 'x', mida: 10 });
const criterio = (id: number, partes: [string, number][]) => ({
  index: 0,
  criteri: { id, ca: 'Grup' },
  ponderacio: partes.reduce((a, [, p]) => a + p, 0),
  desglossament: partes.map(([es, puntuacio]) => ({ descripcioCriteri: { ca: `${es} (ca)`, es }, puntuacio })),
});
const PRECIO = criterio(1008427, [['Oferta económica', 60]]);
const FORMULA = criterio(1008428, [['Plazo de entrega', 40]]);
const JUICIO = criterio(1008429, [['Memoria técnica', 40]]);
const lote = (mas: Record<string, unknown> = {}) => ({
  criterisAdjudicacio: [PRECIO, JUICIO],
  solvenciesEconomiques: [
    {
      criteriSolvencia: { id: 1008218, ca: 'Volum anual de negocis' },
      valorMinimExigit: { es: '150.000 € al año' },
      mitjaAcreditacio: { id: 1008226, ca: 'Comptes anuals' },
      descripcioCriteriSolvencia: {},
    },
  ],
  solvenciesTecniques: [],
  garantiaDefinitiva: true,
  percentatgeGarantiaDefinitiva: 5,
  ...mas,
});

/** Una publicación inventada, con la forma de las de la plataforma. */
const publicacion = (mas: { es?: string; lotes?: unknown[]; dades?: Record<string, unknown> } = {}) =>
  JSON.stringify({
    organ: {
      nif: 'Q0800001A',
      telefon: '930000000',
      email: 'contacte@example.org',
      personesContacte: [{ nom: 'Persona A' }],
    },
    publicacio: {
      dadesBasiquesPublicacio: {
        descripcio: { ca: 'Servei de dades', es: mas.es ?? 'Servicio de datos para el Ayuntamiento' },
      },
      dadesPublicacio: {
        plecsDeClausulesAdministratives: { ca: [archivo(1, 'PCAP.pdf')], es: [] },
        plecsDePrescripcionsTecniques: { ca: [archivo(2, 'PPT.pdf')] },
        memoriaJustificativaContracte: { ca: [archivo(3, 'Memòria.pdf')] },
        altresDocuments: { ca: [archivo(4, 'Annex.docx'), archivo(1, 'PCAP.pdf')] },
        ...mas.dades,
      },
      dadesPublicacioLot: mas.lotes ?? [lote()],
    },
  });
const leer = (mas: Parameters<typeof publicacion>[0] = {}) => {
  const r = leerDetalle(publicacion(mas));
  assert.ok(r.data, r.error?.message);
  return r.data;
};

test('should_read_documents_criteria_and_solvency_as_the_platform_codes_them', () => {
  const d = leer();
  assert.equal(d.titulo, 'Servicio de datos para el Ayuntamiento');
  assert.deepEqual(
    d.documentos.map((x) => [x.clase, x.nombre, x.url]),
    [
      ['pcap', 'PCAP.pdf', `${DESCARGA}/1/${hash(1)}`],
      ['ppt', 'PPT.pdf', `${DESCARGA}/2/${hash(2)}`],
      ['adicional', 'Annex.docx', `${DESCARGA}/4/${hash(4)}`],
      ['otro', 'Memòria.pdf', `${DESCARGA}/3/${hash(3)}`],
    ],
    'el mismo archivo en dos sitios cuenta una vez',
  );
  assert.deepEqual(d.criterios, [
    { tipo: 'OBJ', subtipo: '1', descripcion: 'Oferta económica', peso: 60, nota: null, lote: null },
    { tipo: 'SUBJ', subtipo: null, descripcion: 'Memoria técnica', peso: 40, nota: null, lote: null },
  ]);
  assert.deepEqual(
    d.requisitos.map((r) => [r.clase, r.descripcion, r.lote]),
    [['financiera', 'Volum anual de negocis · 150.000 € al año · Comptes anuals', null]],
  );
  assert.deepEqual(d.garantias, [{ tipo: '2', porcentaje: 5, importe: null }]);
  assert.doesNotMatch(JSON.stringify(d), /Persona A|example\.org|930000000|Q0800001A/, 'ni contactos ni NIF');
});

test('should_only_take_the_title_when_it_is_in_spanish', () => {
  assert.equal(leer({ es: "Servei de manteniment de les dades per a l'Ajuntament" }).titulo, null);
  assert.equal(leer({ es: '' }).titulo, null);
});

test('should_keep_apart_what_each_lot_asks_for', () => {
  const lotes = [lote({ numeroLot: '1' }), lote({ numeroLot: 2, criterisAdjudicacio: [PRECIO, FORMULA] })];
  const d = leer({ lotes });
  assert.deepEqual(
    d.criterios.map((c) => [c.lote, c.tipo, c.descripcion]),
    [
      ['1', 'OBJ', 'Oferta económica'],
      ['1', 'SUBJ', 'Memoria técnica'],
      ['2', 'OBJ', 'Oferta económica'],
      ['2', 'OBJ', 'Plazo de entrega'],
    ],
  );
  assert.deepEqual([d.requisitos.length, d.requisitos[0]!.lote], [1, null], 'lo que comparten va una vez');
});

test('should_not_guess_the_kind_of_an_unknown_criterion', () => {
  const nuevo = criterio(9, [['Otra cosa', 40]]);
  const suelto = { criteri: { id: 1008427, ca: 'Preu' }, ponderacio: 60 };
  const [a, b] = leer({ lotes: [lote({ criterisAdjudicacio: [nuevo, suelto] })] }).criterios;
  assert.deepEqual([a!.tipo, b!.tipo, b!.descripcion, b!.peso], [null, 'OBJ', 'Preu', 60]);
  assert.equal(leerDetalle('<html>').error?.code, 'detalle_invalido');
  assert.equal(leerDetalle('{}').error?.code, 'detalle_invalido');
});

test('should_read_the_business_classification_with_the_code_of_the_placsp', () => {
  const clasificacion = (grup: string, subgrup: string, categoria: string) => ({
    grupClassificacioEmpresarial: { id: 1, ca: grup },
    subgrupClassificacioEmpresarial: { id: 2, ca: subgrup },
    categoriaClassificacioEmpresarial: { id: 3, ca: categoria },
  });
  const classificacionsEmpresarials = [
    clasificacion(
      'Grup L) Serveis',
      'Subgrup 5. Congressos.',
      'Categoria 2, quan la quantia sigui inferior a 300.000 €.',
    ),
    clasificacion('Una altra forma', 'Subgrup 5. Congressos.', 'Categoria 2.'),
  ];
  const d = leer({ lotes: [lote({ classificacionsEmpresarials, solvenciesEconomiques: [] })] });
  assert.deepEqual(
    d.requisitos.map((r) => [r.clase, r.codigo, r.descripcion.split(' · ')[0], r.lote]),
    [
      ['clasificacion', 'L5-2', 'Grup L) Serveis', null],
      ['clasificacion', null, 'Una altra forma', null],
    ],
    'lo que no se sabe leer se enseña sin código',
  );
  assert.deepEqual(parsearClasificacion(d.requisitos[0]!.codigo), { grupo: 'L', subgrupo: 5, categoria: 2 });
});

test('should_leave_out_a_criterion_that_gives_no_points', () => {
  const vacio = { criteri: { id: 1008429, ca: 'Judici de valor' }, ponderacio: 0, desglossament: [] };
  const sinPuntos = { criteri: { id: 1008428, ca: 'Fórmules' }, ponderacio: null };
  const d = leer({ lotes: [lote({ criterisAdjudicacio: [PRECIO, vacio, sinPuntos] })] });
  assert.deepEqual(
    d.criterios.map((c) => [c.tipo, c.peso]),
    [
      ['OBJ', 60],
      ['OBJ', null],
    ],
    'el que no dice los puntos se queda: puede contar',
  );
});

test('should_read_guarantees_given_as_an_amount', () => {
  const sinDefinitiva = { garantiaDefinitiva: false, percentatgeGarantiaDefinitiva: null };
  const enEuros = (importGarantiaDefinitiva: number) => ({
    garantiaDefinitiva: true,
    percentatgeGarantiaDefinitiva: null,
    importGarantiaDefinitiva,
  });
  const de = (...lotes: Record<string, unknown>[]) => leer({ lotes: lotes.map((l) => lote(l)) }).garantias;
  assert.deepEqual(de({ ...sinDefinitiva, garantiaProvisional: true, importGarantiaProvisional: 7774.41 }), [
    { tipo: '1', porcentaje: null, importe: 7774.41 },
  ]);
  assert.deepEqual(de(enEuros(600), enEuros(600)), [{ tipo: '2', porcentaje: null, importe: 600 }]);
  assert.deepEqual(de(enEuros(5000), enEuros(5650)), [], 'no se puede decir de qué lote es cada una');
  assert.deepEqual(de(enEuros(5)), [], 'un 5 % escrito en la casilla del importe no son 5 €');
});

function abrir(t: TestContext): Db {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cataluna-detalle-'));
  abrirNucleo(dir).close();
  const db = abrirLicitaciones(dir);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return db;
}

const fila = (n: number, version = 1, mas: Record<string, unknown> = {}) => ({
  id_intern: uuid(n),
  enllac_publicacio: { url: `https://contractaciopublica.cat/ca/detall-publicacio/${uuid(n)}/300000001` },
  url_json_licitacio: { url: `${JSON_DE}/${n}0${version}/cifrado-${Math.random()}` },
  objecte_contracte: `Servei de dades per a l'Ajuntament ${n}`,
  nom_organ: "Ajuntament d'Exemple",
  tipus_contracte: 'Serveis',
  procediment: 'Obert',
  fase_publicacio: 'Anunci de licitació',
  termini_presentacio_ofertes: `2027-01-${10 + n}T14:00:00.000`,
  data_publicacio_anunci: '2026-12-10T10:00:00.000',
  ...mas,
});

/** Una vuelta con esas filas. Devuelve los detalles pedidos («101»: licitación 1, versión 1). */
async function vuelta(
  db: Db,
  filas: unknown[],
  { dia = 22, ahora = NOCHE, detalle, comparar = false }: Vuelta = {},
): Promise<{ pedidos: string[]; cambiadas: string[] }> {
  const pedidos: string[] = [];
  const descargar: DescargarCataluna = async () => ({
    data: { texto: JSON.stringify(filas), modificado: new Date(Date.UTC(2026, 11, dia, 9)).toUTCString() },
    error: null,
  });
  const r = await sincronizarCataluna(db, {
    comparar,
    descargar,
    descargarDetalle: async (url) => {
      const cual = url.slice(JSON_DE.length + 1).split('/')[0]!;
      pedidos.push(cual);
      return detalle ? detalle(cual) : { data: publicacion(), error: null };
    },
    ahora: () => ahora + (dia - 22) * 86_400_000,
    pausaMs: 0,
  });
  assert.equal(r.error, null);
  return { pedidos, cambiadas: r.cambiadas };
}
type Vuelta = { dia?: number; ahora?: number; detalle?: DescargarDetalle; comparar?: boolean };

const idDe = (db: Db, n: number) =>
  db.prepare('SELECT id FROM licitaciones WHERE atom_id = ?').pluck().get(uuid(n)) as string;
const seguir = (db: Db, n: number, estado = 'nueva') =>
  db
    .prepare("INSERT INTO oportunidades (licitacion_id, estado, creada_en, actualizada_en) VALUES (?, ?, '', '')")
    .run(idDe(db, n), estado);

test('should_read_at_night_the_detail_of_what_passed_the_filter', async (t) => {
  const db = abrir(t);
  const filas = [fila(1), fila(2), fila(3), fila(4)];
  assert.deepEqual((await vuelta(db, filas)).pedidos, [], 'nadie las sigue todavía');
  seguir(db, 1, 'candidata');
  seguir(db, 2);
  seguir(db, 3, 'descartada');
  // En España ya son las 18:30, pero no en UTC.
  assert.deepEqual((await vuelta(db, filas, { ahora: Date.parse('2026-12-22T17:30:00Z') })).pedidos, []);
  assert.deepEqual(detallesSinLeer(db, NOCHE), { pendientes: 2, fallidos: 0 });
  const r = await vuelta(db, filas);
  assert.deepEqual(r.pedidos, ['201', '101'], 'antes lo que pasó la criba');
  assert.deepEqual(r.cambiadas, [idDe(db, 2), idDe(db, 1)]);

  const l = obtenerLicitacion(db, idDe(db, 2))!;
  const datos = JSON.parse(l.datos) as { documentos: unknown[]; mapper: number | null };
  assert.deepEqual(
    [l.titulo, datos.documentos.length, typeof datos.mapper],
    ['Servicio de datos para el Ayuntamiento', 4, 'number'],
  );
  assert.equal(encolarPliegosNuevos(db), 3, 'los dos pliegos y el anexo de la que pasó la criba');
});

test('should_keep_the_detail_in_later_loads_and_read_it_again_when_it_is_republished', async (t) => {
  const db = abrir(t);
  await vuelta(db, [fila(1)]);
  seguir(db, 1);
  await vuelta(db, [fila(1)]);
  const documentos = () =>
    (JSON.parse(obtenerLicitacion(db, idDe(db, 1))!.datos) as { documentos: unknown[] }).documentos;
  assert.equal(documentos().length, 4);

  const igual = await vuelta(db, [fila(1)], { dia: 23 });
  assert.deepEqual([igual.pedidos, igual.cambiadas], [[], []], 'la dirección cambia en cada carga; la publicación, no');
  const ampliada = fila(1, 1, { termini_presentacio_ofertes: '2027-01-29T14:00:00.000' });
  await vuelta(db, [ampliada], { dia: 24 });
  assert.deepEqual(
    [obtenerLicitacion(db, idDe(db, 1))!.fecha_limite, documentos().length],
    ['2027-01-29T14:00:00', 4],
    'los datos nuevos no borran el detalle',
  );

  const dades = { altresDocuments: { ca: [archivo(9, 'Rectificació.pdf')] } };
  const detalle: DescargarDetalle = async () => ({ data: publicacion({ dades }), error: null });
  const otra = await vuelta(db, [fila(1, 2)], { dia: 25, detalle });
  assert.deepEqual(otra.pedidos, ['102']);
  assert.match(JSON.stringify(documentos()), /Rectificació/);
});

test('should_go_on_if_one_detail_fails_and_stop_if_the_platform_does', async (t) => {
  const db = abrir(t);
  const filas = [fila(1), fila(2), fila(3)];
  await vuelta(db, filas);
  for (const n of [1, 2, 3]) seguir(db, n);
  const falla =
    (cual: string, code: string): DescargarDetalle =>
    async (url) =>
      url === cual ? { data: null, error: { code, message: 'x' } } : { data: publicacion(), error: null };
  assert.deepEqual((await vuelta(db, filas, { detalle: falla('101', 'cataluna_http_503') })).pedidos, ['101']);
  const sigue = await vuelta(db, filas, { detalle: falla('201', 'cataluna_http_404') });
  assert.deepEqual(sigue.pedidos, ['201', '301', '101'], 'la que falló va la última');
  for (let i = 0; i < 6; i += 1) await vuelta(db, filas, { detalle: falla('201', 'cataluna_http_404') });
  assert.deepEqual((await vuelta(db, filas)).pedidos, [], 'tras varios intentos se deja');
  assert.deepEqual(detallesSinLeer(db, NOCHE), { pendientes: 0, fallidos: 1 });
  assert.deepEqual((await vuelta(db, [fila(2, 2)], { dia: 23 })).pedidos, ['202'], 'hasta que se publica otra vez');
});

test('should_not_ask_for_details_while_comparing_nor_outside_the_platform', async (t) => {
  const db = abrir(t);
  await vuelta(db, [fila(1)], { comparar: true });
  await vuelta(db, [fila(1, 1, { url_json_licitacio: { url: 'https://example.org/json-xifrat/101/x' } })]);
  seguir(db, 1);
  assert.deepEqual((await vuelta(db, [fila(1, 1, { url_json_licitacio: undefined })], { dia: 23 })).pedidos, []);
  await vuelta(db, [fila(1)], { dia: 24, ahora: Date.parse('2026-12-22T12:00:00Z') });
  assert.deepEqual((await vuelta(db, [fila(1)], { dia: 25, comparar: true })).pedidos, [], 'ya no está activa');
  assert.deepEqual((await vuelta(db, [fila(1)], { dia: 26 })).pedidos, ['101']);
});

test('should_tell_from_the_detail_whether_only_the_price_counts', async (t) => {
  const db = abrir(t);
  await vuelta(db, [fila(1), fila(2)]);
  seguir(db, 1);
  seguir(db, 2);
  const solo = publicacion({
    lotes: [
      lote({
        // Así publica muchas: con el apartado de juicio de valor, pero a cero.
        criterisAdjudicacio: [criterio(1008427, [['Oferta económica', 100]]), criterio(1008429, [])],
      }),
    ],
  });
  await vuelta(db, [fila(1), fila(2)], {
    detalle: async (cual) => ({ data: cual === '101' ? solo : publicacion(), error: null }),
  });
  const marcas = (n: number) => {
    const l = obtenerLicitacion(db, idDe(db, n))!;
    return valoracionDe({ ...l, lotes_elegidos: null } as Parameters<typeof valoracionDe>[0])?.marcas.map(
      (m) => m.tipo,
    );
  };
  assert.deepEqual([marcas(1), marcas(2)], [['solo_precio'], undefined], 'la segunda puntúa una memoria');
});
