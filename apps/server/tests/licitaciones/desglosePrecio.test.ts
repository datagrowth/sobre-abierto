// El desglose del precio que trae el guion frente al presupuesto: si no lo suma, falta una parte y el
// total no puede salir en ningún documento hasta que alguien lo resuelva o lo acepte. Cifras inventadas.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { abrirLicitaciones, type Db } from '../../src/dominios/licitaciones/store.js';
import { lotesConDescuadre, reglaDesglose } from '../../src/dominios/licitaciones/oferta/desglosePrecio.js';
import { descuadreDe } from '../../src/dominios/licitaciones/oferta/partesPrecio.js';
import { reglaMargenPrecio } from '../../src/dominios/licitaciones/oferta/contextoPrecio.js';
import { valoresATeclear } from '../../src/dominios/licitaciones/oferta/paqueteTextos.js';
import type { EntradasComprobaciones } from '../../src/dominios/licitaciones/oferta/comprobacionesEntradas.js';
import type { DecisionesData } from '../../src/dominios/licitaciones/oferta/decisiones.js';
import type { GuionBaseData, OfertaEconomicaLoteData } from '../../src/dominios/licitaciones/oferta/guion.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'desglose-precio-'));
let db: Db;
let n = 0;

beforeEach(() => {
  db?.close();
  n += 1;
  db = abrirLicitaciones(path.join(tmp, String(n)));
});

after(() => {
  db?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const BOLSA = { concepto: 'Bolsa de horas', unidad: 'hora', maximo: 25, cantidad: 80 };

function oferta(p: Partial<OfertaEconomicaLoteData> = {}): OfertaEconomicaLoteData {
  return {
    lotes: [],
    formula: 'P = 40 × (Om / O)',
    presupuesto_base: 10_000,
    impuesto_aparte: 'IVA',
    umbral_anormalidad: null,
    modelo: 'Anexo II',
    archivo: 'Sobre 2',
    documento: 'PCAP.pdf',
    pagina: 7,
    precios_unitarios: [BOLSA],
    ...p,
  };
}

const guion = (ofertas: OfertaEconomicaLoteData[], lotes: string[] = []) =>
  ({
    archivos: [{ nombre: 'Sobre 2', contenido: '', documentos: [] }],
    memoria: null,
    automaticos: [],
    ofertas_economicas: ofertas,
    lotes,
  }) as unknown as GuionBaseData;

const decisiones = (ofertas: DecisionesData['ofertas'], lotes: string[] = []) =>
  ({ lotes, equipo: [], automaticos: [], herramientas: [], enfoque: '', ofertas }) as unknown as DecisionesData;

const POR_HORA: DecisionesData['ofertas'][number] = {
  lote: null,
  pendiente: false,
  importe: null,
  unitarios: [{ concepto: 'Bolsa de horas', precio: 22.5 }],
};

function entradas(p: {
  guion: GuionBaseData;
  ambito?: string[];
  ofertas?: DecisionesData['ofertas'];
  guardados?: Map<string, unknown>;
}): EntradasComprobaciones {
  return {
    guion: { id: 7, datos: p.guion },
    decisiones: p.ofertas ? { guion_id: 7, version: 1, datos: decisiones(p.ofertas, p.ambito) } : null,
    ambito: p.ambito ?? [],
    guardados: p.guardados ?? new Map(),
  } as unknown as EntradasComprobaciones;
}

const guardar = (id: string, b: { clave: string; huella: string }, estado = 'riesgo_aceptado') =>
  db
    .prepare(
      "INSERT INTO oferta_bloqueos (licitacion_id, clave, huella, estado, quien, motivo, en) VALUES (?, ?, ?, ?, 'web', 'Es así', '2027-01-10T10:00:00Z')",
    )
    .run(id, b.clave, b.huella, estado);

test('should_say_how_much_is_missing_when_the_lines_do_not_add_up_to_the_budget', () => {
  assert.deepEqual(descuadreDe(oferta()), { suma: 2_000, presupuesto: 10_000, diferencia: 8_000 });
});

test('should_say_the_excess_as_a_negative_difference', () => {
  assert.deepEqual(descuadreDe(oferta({ presupuesto_base: 1_500 })), {
    suma: 2_000,
    presupuesto: 1_500,
    diferencia: -500,
  });
});

test('should_accept_a_difference_of_up_to_one_percent_as_rounding', () => {
  assert.equal(descuadreDe(oferta({ presupuesto_base: 2_000 })), null);
  assert.equal(descuadreDe(oferta({ presupuesto_base: 2_020 })), null);
  assert.notEqual(descuadreDe(oferta({ presupuesto_base: 2_030 })), null);
});

test('should_not_compare_when_something_is_missing_or_the_offer_covers_several_lots', () => {
  assert.equal(descuadreDe(null), null);
  assert.equal(descuadreDe(oferta({ precios_unitarios: [] })), null, 'un importe total no tiene desglose');
  assert.equal(descuadreDe(oferta({ presupuesto_base: null })), null);
  assert.equal(descuadreDe(oferta({ precios_unitarios: [{ ...BOLSA, cantidad: null }] })), null);
  assert.equal(descuadreDe(oferta({ precios_unitarios: [{ ...BOLSA, maximo: null }] })), null);
  assert.equal(descuadreDe(oferta({ lotes: ['1', '2'] })), null, 'no se sabe de qué lote es el presupuesto');
});

test('should_flag_the_mismatch_as_an_acceptable_risk_without_amounts_in_the_title', () => {
  const [b, ...resto] = reglaDesglose(entradas({ guion: guion([oferta()]) }));

  assert.equal(resto.length, 0);
  assert.equal(b!.clave, 'guion_desglose:-');
  assert.equal(b!.categoria, 'precio');
  assert.equal(b!.gravedad, 'riesgo');
  assert.deepEqual(b!.accion, { tipo: 'fijar_precio', destino: 'precio-lote-unico' });
  assert.equal(
    b!.titulo,
    'El desglose del precio que leyó Hermes no suma el presupuesto: falta una parte y el total queda pendiente',
  );
  assert.equal(b!.cita?.documento, 'PCAP.pdf');
});

test('should_flag_each_lot_of_the_offer_with_its_own_mismatch', () => {
  const g = guion([oferta({ lotes: ['1'], presupuesto_base: 2_000 }), oferta({ lotes: ['2'] })], ['1', '2']);

  const filas = reglaDesglose(entradas({ guion: g, ambito: ['1', '2'] }));

  assert.deepEqual(
    filas.map((b) => [b.clave, b.lote]),
    [['guion_desglose:2', '2']],
  );
  assert.match(filas[0]!.titulo, /del lote 2 que leyó Hermes no suma su presupuesto/);
});

test('should_say_the_lines_exceed_the_budget_when_the_difference_is_negative', () => {
  const [b] = reglaDesglose(entradas({ guion: guion([oferta({ presupuesto_base: 1_500 })]) }));

  assert.match(b!.titulo, /pasa del presupuesto/);
});

test('should_keep_the_total_pending_until_the_difference_is_accepted', () => {
  const g = guion([oferta()]);
  const [b] = reglaDesglose(entradas({ guion: g }));

  assert.equal(lotesConDescuadre(db, 'p-1', g)(null), true);
  guardar('p-1', b!);
  assert.equal(lotesConDescuadre(db, 'p-1', g)(null), false);
  assert.equal(lotesConDescuadre(db, 'p-2', g)(null), true, 'aceptarlo en una licitación no vale para otra');
});

test('should_reopen_the_total_when_the_outline_changes_after_accepting', () => {
  const [b] = reglaDesglose(entradas({ guion: guion([oferta()]) }));
  guardar('p-1', b!);

  const otro = guion([oferta({ presupuesto_base: 12_000 })]);

  assert.equal(lotesConDescuadre(db, 'p-1', otro)(null), true);
});

test('should_use_the_last_action_on_the_row', () => {
  const g = guion([oferta()]);
  const [b] = reglaDesglose(entradas({ guion: g }));
  guardar('p-1', b!);
  guardar('p-1', b!, 'abierto');

  assert.equal(lotesConDescuadre(db, 'p-1', g)(null), true);
});

test('should_say_the_total_is_pending_in_the_values_to_type_and_keep_the_unit_price', () => {
  const g = guion([oferta()]);
  const d = decisiones([POR_HORA]);

  const abierto = valoresATeclear(d, g, () => true);
  const resuelto = valoresATeclear(d, g);

  assert.match(abierto.find((v) => v.concepto === 'Precio por hora')!.valor, /^22,50 €/);
  assert.match(abierto.find((v) => v.concepto === 'Importe total sin impuestos')!.valor, /^PENDIENTE/);
  assert.ok(!abierto.some((v) => v.concepto.startsWith('Cuota') || v.concepto.startsWith('Total con')));
  assert.match(resuelto.find((v) => v.concepto === 'Importe total sin impuestos')!.valor, /^1\.800,00 €/);
});

test('should_not_compare_the_cost_with_an_incomplete_total', () => {
  const g = guion([oferta()]);
  const ofertas = [{ ...POR_HORA, coste_estimado: 5_000 }];
  const [b] = reglaDesglose(entradas({ guion: g }));
  const aceptado = new Map([[b!.clave, { clave: b!.clave, huella: b!.huella, estado: 'riesgo_aceptado' }]]);

  assert.deepEqual(reglaMargenPrecio(entradas({ guion: g, ofertas })), []);
  assert.equal(reglaMargenPrecio(entradas({ guion: g, ofertas, guardados: aceptado })).length, 1);
});
