// Una oferta en porcentaje (una comisión del 0 al 10 %): se guarda como porcentaje, el 0 vale y ninguna cuenta ni
// documento la convierte en euros ni en una baja. Cifras inventadas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  porcentajeDeTexto,
  problemasDePorcentaje,
  textoPorcentaje,
} from '../../src/dominios/licitaciones/oferta/porcentajeOferta.js';
import {
  bajaDeLote,
  importeDeLote,
  importeMaximo,
  normalizarOfertas,
  problemasDePrecios,
  type OfertaLoteData,
} from '../../src/dominios/licitaciones/oferta/preciosOferta.js';
import { descuadreDe } from '../../src/dominios/licitaciones/oferta/partesPrecio.js';
import { lineasOfertadas } from '../../src/dominios/licitaciones/oferta/guionLotes.js';
import { contextoDeFugas, detectarFugas } from '../../src/dominios/licitaciones/oferta/fugas.js';
import { valoresATeclear } from '../../src/dominios/licitaciones/oferta/paqueteTextos.js';
import { Decisiones, type DecisionesData } from '../../src/dominios/licitaciones/oferta/decisiones.js';
import {
  GuionBase,
  type GuionBaseData,
  type OfertaEconomicaLoteData,
} from '../../src/dominios/licitaciones/oferta/guion.js';
import { porcentajeEnLetras } from '../../src/nucleo/enLetras.js';

const COMISION = {
  concepto: 'Comisión de agencia',
  minimo: 0,
  maximo: 10,
  decimales: 0,
  gana: 'menor' as const,
  base: { importe: 121_000, con_impuestos: true, incluye_porcentaje: true },
};
const oferta = (p: Partial<OfertaEconomicaLoteData> = {}): OfertaEconomicaLoteData => ({
  lotes: [],
  formula: 'P = 60 × (10 – C) / 10',
  presupuesto_base: 110_000,
  impuesto_aparte: 'IVA',
  umbral_anormalidad: null,
  modelo: 'Anexo II',
  archivo: 'Sobre 2',
  documento: 'PCAP.pdf',
  pagina: 9,
  precios_unitarios: [],
  porcentaje: COMISION,
  ...p,
});
const guion = (oe: OfertaEconomicaLoteData) =>
  ({
    archivos: [{ nombre: 'Sobre 2', contenido: '', documentos: [] }],
    memoria: null,
    automaticos: [],
    ofertas_economicas: [oe],
    lotes: [],
  }) as unknown as GuionBaseData;
const decidida = (p: Partial<OfertaLoteData> = {}): OfertaLoteData => ({
  lote: null,
  pendiente: false,
  importe: null,
  unitarios: [],
  ...p,
});
const problemas = (o: OfertaLoteData, oe = oferta()) => problemasDePrecios({ lotes: [], ofertas: [o] }, guion(oe));

test('should_read_a_written_percentage_and_nothing_that_could_be_another_thing', () => {
  const leidos = ['2 %', '2', '0', '0 %', 'un 2,5 por ciento', 'el 2.5%', '2 % de comisión'].map(porcentajeDeTexto);
  const dudosos = ['', 'nada', 'entre 2 y 5', '-2', '− 2 %', '2 € ', '2.500', '2 % de baja', 'mil'].map(
    porcentajeDeTexto,
  );

  assert.deepEqual(leidos, [2, 2, 0, 0, 2.5, 2.5, 2]);
  assert.deepEqual(dudosos, Array(dudosos.length).fill(null));
});

test('should_accept_zero_and_any_value_within_the_limits_of_the_tender', () => {
  assert.deepEqual(
    [0, 2, 10].map((porcentaje) => problemas(decidida({ porcentaje }))),
    [[], [], []],
  );
  assert.deepEqual(problemasDePorcentaje(decidida({ porcentaje: 2.5 }), { ...COMISION, decimales: null }), []);
});

test('should_reject_a_percentage_out_of_limits_or_with_more_decimals_without_telling_it', () => {
  const fuera = problemas(decidida({ porcentaje: 12 }));
  const decimales = problemas(decidida({ porcentaje: 2.5 }));

  assert.deepEqual([fuera[0]?.tipo, fuera[0]?.gravedad], ['precio_maximo', 'error']);
  assert.match(fuera[0]!.mensaje, /del 0 % al 10 %.*se excluye/);
  assert.match(decimales[0]!.mensaje, /entero, sin decimales/);
  assert.doesNotMatch(JSON.stringify([fuera, decimales]), /12|2[.,]5/);
});

test('should_ask_for_what_is_missing_when_euros_and_percentage_are_mixed_up', () => {
  const sinDecidir = problemas(decidida());
  const enEuros = problemas(decidida({ importe: 107_800 }));
  const alReves = problemas(decidida({ porcentaje: 2 }), oferta({ porcentaje: null }));

  assert.match(sinDecidir[0]!.mensaje, /Falta el porcentaje/);
  assert.match(enEuros[0]!.mensaje, /es un porcentaje .* hay un importe en euros/);
  assert.match(alReves[0]!.mensaje, /se oferta en euros/);
  assert.ok([sinDecidir, enEuros, alReves].every((p) => p.length === 1 && p[0]!.gravedad === 'error'));
});

test('should_never_turn_the_percentage_into_an_amount_a_discount_or_a_threshold', () => {
  // El desglose y el umbral se quedan del pliego, pero no valen para un porcentaje.
  const oe = oferta({
    umbral_baja: 0.1,
    precios_unitarios: [{ concepto: 'Bolsa', unidad: 'contrato', maximo: 100, cantidad: 1 }],
  });
  const o = decidida({ porcentaje: 0 });

  assert.deepEqual(lineasOfertadas(oe), []);
  assert.deepEqual([importeDeLote(o, oe), importeMaximo(oe), bajaDeLote(o, oe), descuadreDe(oe)], Array(4).fill(null));
  assert.deepEqual(problemas(o, oe), []);
  assert.deepEqual(normalizarOfertas([o], [], guion(oe)), [o]);
});

test('should_write_the_percentage_in_the_values_to_type_and_no_euros', () => {
  const de = (o: OfertaLoteData) =>
    valoresATeclear(
      {
        lotes: [],
        equipo: [],
        automaticos: [],
        herramientas: [],
        enfoque: '',
        ofertas: [o],
      } as unknown as DecisionesData,
      guion(oferta()),
    );

  const valores = de(decidida({ porcentaje: 2 }));
  // Un importe que quedó de un guion anterior tampoco sale.
  const viejo = de(decidida({ importe: 107_800 }));

  assert.equal(valores[0]!.concepto, 'Comisión de agencia');
  assert.equal(valores[0]!.valor, '2 % (dos por ciento)');
  assert.ok(valores.every((v) => v.economico));
  assert.match(viejo[0]!.valor, /^PENDIENTE/);
  assert.doesNotMatch(JSON.stringify([valores, viejo]), /€|euros|107/);
});

test('should_say_percentages_in_figures_and_in_words', () => {
  assert.deepEqual([0, 2, 2.5].map(textoPorcentaje), ['0 %', '2 %', '2,5 %']);
  assert.deepEqual([0, 2, 2.5, 2.05, 12.25].map(porcentajeEnLetras), [
    'cero por ciento',
    'dos por ciento',
    'dos coma cinco por ciento',
    'dos coma cero cinco por ciento',
    'doce coma veinticinco por ciento',
  ]);
});

test('should_keep_old_scripts_and_decisions_valid_and_check_the_new_field', () => {
  const Oferta = GuionBase.shape.ofertas_economicas;
  const { porcentaje: _p, ...antigua } = oferta();
  const alReves = oferta({ porcentaje: { ...COMISION, minimo: 10, maximo: 0 } });
  const decision = (o: object) =>
    Decisiones.safeParse({
      lotes: [],
      equipo: [],
      automaticos: [],
      enfoque: '',
      ofertas: [{ lote: null, ...o }],
    });

  assert.equal(Oferta.safeParse([antigua]).success, true);
  assert.equal(Oferta.safeParse([oferta()]).success, true);
  assert.equal(Oferta.safeParse([alReves]).success, false);
  assert.equal(decision({ pendiente: false, porcentaje: 0 }).error, undefined);
  assert.equal(decision({ pendiente: true, porcentaje: 0 }).success, false, 'con 0 % ya está decidido');
  assert.equal(decision({ pendiente: true, porcentaje: null }).error, undefined);
});

test('should_treat_the_offered_percentage_as_a_leak_in_the_technical_report', () => {
  const memoria = { archivo: 'Sobre 1', apartados: [], advertencias: [] } as unknown as GuionBaseData['memoria'];
  const ctx = (oe: OfertaEconomicaLoteData) => contextoDeFugas({ guion: { ...guion(oe), memoria } });
  const frase = 'Nuestra comisión será del 2 % sobre lo contratado.';

  assert.deepEqual(
    detectarFugas(frase, ctx(oferta())).map((f) => [f.tipo, f.marca]),
    [['importe', '2 %']],
  );
  assert.deepEqual(detectarFugas('El 98 % de las incidencias se cierra en un día.', ctx(oferta())), []);
  assert.deepEqual(detectarFugas(frase, ctx(oferta({ porcentaje: null }))), [], 'en euros, la regla de siempre');
});
