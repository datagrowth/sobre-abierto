import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import Database from 'better-sqlite3';
import { abrirNucleo } from '../../src/nucleo/db.js';
import { fail, ok } from '../../src/nucleo/result.js';
import { FUENTES } from '../../src/dominios/licitaciones/placsp/fuentes.js';
import { descargarPagina, sincronizarFuente, type Descargar } from '../../src/dominios/licitaciones/sincronizar.js';
import { abrirLicitaciones, licitacionesFile, syncEstado } from '../../src/dominios/licitaciones/store.js';

const fuente = FUENTES.perfiles;
const url = (n: number) => (n === 1 ? fuente.feed : new URL(`p${n}.atom`, fuente.feed).href);
const fecha = (hora: number) => `2026-10-01T${hora}:00:00Z`;
const marca = (hora: number) => new Date(fecha(hora)).toUTCString();
const id = (n: number) => `https://contrataciondelestado.es/sindicacion/licitacionesPerfilContratante/${n}`;
const baja = (n: number) => `<at:deleted-entry ref="${id(n)}" when="${fecha(n)}"/>`;
const feed = (contenido: string, siguiente?: string) =>
  `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:at="http://purl.org/atompub/tombstones/1.0">
   ${siguiente ? `<link href="${siguiente}" rel="next"/>` : ''}${contenido}</feed>`;
const pagina = (n: number, sig?: number) => ({
  xml: feed(baja(n), sig ? url(sig) : undefined),
  lastModified: marca(n),
});

function base(t: TestContext, antigua = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'continuidad-'));
  abrirNucleo(dir).close();
  if (antigua) {
    const anterior = new Database(licitacionesFile(dir));
    anterior.exec(`CREATE TABLE sync_estado(fuente TEXT PRIMARY KEY, hasta TEXT, ultima_vuelta TEXT, last_modified TEXT,
      ultimo_error TEXT, entradas INTEGER NOT NULL DEFAULT 0)`);
    anterior
      .prepare("INSERT INTO sync_estado (fuente,hasta,last_modified,entradas) VALUES ('perfiles',?,?,27)")
      .run(fecha(14), marca(14));
    anterior.close();
  }
  let db = abrirLicitaciones(dir);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return {
    db,
    estado: () => syncEstado(db, fuente.id),
    reiniciar() {
      db.close();
      db = abrirLicitaciones(dir);
    },
    leer: (descargar: Descargar, max = 1) => sincronizarFuente(db, fuente, max, descargar),
  };
}

test('should_recheck_an_inherited_watermark_unconditionally_and_keep_its_provenance', async (t) => {
  const b = base(t, true);
  assert.equal(b.estado().hasta, null);
  assert.equal(b.estado().hasta_heredado, fecha(14));
  assert.equal(b.estado().last_modified, null);
  assert.equal(b.estado().entradas, 27);
  await b.leer(async (_, desde) => {
    assert.equal(desde, null);
    return ok(pagina(18, 2));
  });
  b.reiniciar();
  assert.equal(b.estado().recuperacion?.desde, new Date(fecha(13)).toISOString());
  await b.leer(async (u) => ok(u === url(1) ? pagina(18, 2) : pagina(12)));
  b.reiniciar();
  assert.equal(b.estado().hasta, fecha(18));
  assert.equal(b.estado().hasta_heredado, fecha(14));
});

test('should_resume_with_one_page_after_restart_and_count_only_verified_tombstones', async (t) => {
  const b = base(t);
  const descargar: Descargar = async (u, desde) => {
    const i = [1, 2, 3, 4, 5].find((n) => url(n) === u)!;
    return ok(desde === marca(20 - i) ? null : pagina(20 - i, i < 5 ? i + 1 : undefined));
  };
  for (let i = 1; i <= 5; i++) {
    const r = await b.leer(descargar);
    assert.equal(r.error, null);
    assert.equal(r.paginas, 1);
    b.reiniciar();
    assert.equal(b.estado().hasta_observado, fecha(19));
    assert.ok(b.estado().ultima_consulta_exitosa);
    if (i < 5) {
      assert.equal(b.estado().hasta, null);
      assert.equal(b.estado().last_modified, null);
      assert.equal(b.estado().recuperacion?.siguiente, url(i + 1));
    }
  }
  assert.equal(b.estado().recuperacion, null);
  assert.equal(b.estado().hasta, fecha(19));
  assert.equal(b.estado().last_modified, marca(19));
  assert.equal((await b.leer(descargar)).paginas, 0);
});

test('should_not_accept_an_invalid_page_as_an_empty_or_completed_interval', async (t) => {
  const b = base(t);
  const recibidas = [
    '<html>error</html>',
    feed(baja(18)) + '<html/>',
    feed(baja(18).replace(fecha(18), '2099-01-01T10:00:00Z')),
    feed(''),
    feed(baja(18)).slice(0, -4),
    feed(baja(18).replace(fecha(18), '2026-02-31T12:00:00Z')),
    feed(baja(18).replace('when=', 'fecha=')),
    feed(baja(18) + '<entry><id>no mapeable</id></entry>'),
    feed(baja(18), 'https://otro.example/feed.atom'),
    feed(baja(18), FUENTES.agregadas.feed),
    feed(baja(18), url(2).replace('https://', 'https://usuario:secreto@')),
    feed(baja(18) + '<link rel="next"/>'),
    feed(baja(18) + `<a:link xmlns:a="http://www.w3.org/2005/Atom" rel="next" href="${url(2)}"/>`),
    feed(baja(18) + '<a:entry xmlns:a="http://www.w3.org/2005/Atom"/>'),
    feed(baja(18) + '<t:deleted-entry xmlns:t="http://purl.org/atompub/tombstones/1.0"/>'),
    feed(baja(18)).replace('http://purl.org/atompub/tombstones/1.0', 'https://otro.example'),
    feed(baja(18)).replace('ref=', 'xmlns:at="https://otro.example" ref='),
    feed(baja(18) + `<link xmlns="https://otro.example" rel="next" href="${url(2)}"/>`),
  ];
  for (const xml of recibidas) {
    const r = await b.leer(async () => ok({ xml, lastModified: marca(18) }));
    assert.ok(r.error);
    assert.equal(b.estado().hasta, null);
    assert.equal(b.estado().last_modified, null);
    assert.doesNotMatch(JSON.stringify(b.estado()), /secreto|no mapeable/);
    b.db.exec('DELETE FROM sync_estado');
  }
  assert.ok((await b.leer(async () => ok(null))).error);
  assert.equal(b.estado().ultima_consulta_exitosa, null);
});

test('should_reject_a_truncated_interval_even_at_feed_end_and_bound_retries', async (t) => {
  const b = base(t, true);
  for (let i = 0; i < 3; i++) {
    const r = await b.leer(async () => ok(pagina(19)));
    assert.ok(r.error);
    assert.equal(b.estado().hasta, null);
    assert.equal(b.estado().recuperacion?.objetivo, fecha(19));
  }
  assert.equal(b.estado().recuperacion?.estado, 'bloqueada');
});

test('should_detect_a_cycle_across_restarts', async (t) => {
  const b = base(t);
  const descargar: Descargar = async (u) => ok(u === url(1) ? pagina(19, 2) : pagina(18, 1));
  await b.leer(descargar);
  b.reiniciar();
  const r = await b.leer(descargar);
  assert.match(r.error ?? '', /ciclo/i);
  assert.equal(b.estado().hasta, null);
});

test('should_recover_from_an_expired_cursor_with_a_fresh_head_without_changing_the_target', async (t) => {
  const b = base(t, true);
  await b.leer(async () => ok(pagina(19, 2)));
  const fallo = await b.leer(async (u) => (u === url(2) ? fail('placsp_http_410', 'Gone') : ok(pagina(19, 2))));
  assert.ok(fallo.error);
  assert.equal(b.estado().hasta, null);
  assert.equal(b.estado().recuperacion?.objetivo, fecha(19));
  b.reiniciar();
  const nueva: Descargar = async (u) => ok(u === url(1) ? pagina(20, 3) : pagina(12));
  assert.equal((await b.leer(nueva)).error, null);
  assert.equal(b.estado().recuperacion?.objetivo, fecha(19));
  assert.equal((await b.leer(nueva)).error, null);
  assert.equal(b.estado().hasta, fecha(19));
  assert.equal(b.estado().hasta_observado, fecha(20));
  assert.equal(b.estado().last_modified, null);
  await b.leer(nueva, 2);
  assert.equal(b.estado().hasta, fecha(20));
});

test('should_refuse_to_skip_a_changed_link_page', async (t) => {
  const b = base(t, true);
  const viejo: Descargar = async (u) => ok(u === url(1) ? pagina(19, 2) : pagina(18, 3));
  await b.leer(viejo, 2);
  b.reiniciar();
  const r = await b.leer(async (u) => ok(u === url(2) ? pagina(17, 4) : pagina(12)));
  assert.ok(r.error);
  assert.equal(b.estado().hasta, null);
  assert.equal(b.estado().recuperacion?.objetivo, fecha(19));
});

test('should_refuse_a_redirect_out_of_the_feed_directory_and_a_page_over_the_limit', async (t) => {
  const fetchReal = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = fetchReal;
  });
  let peticiones = 0;
  globalThis.fetch = async () => {
    peticiones++;
    return new Response(null, { status: 302, headers: { location: FUENTES.agregadas.feed } });
  };
  assert.equal((await descargarPagina(url(1), null)).error?.code, 'url_no_permitida');
  assert.equal(peticiones, 1);
  globalThis.fetch = async () =>
    new Response(
      new ReadableStream<Uint8Array>({
        pull(c) {
          c.enqueue(new Uint8Array(1024 * 1024));
          if (++peticiones > 65) c.close();
        },
      }),
    );
  assert.equal((await descargarPagina(url(1), null)).error?.code, 'demasiado_grande');
});

test('should_redact_transport_errors_and_discard_invalid_http_validators', async (t) => {
  const b = base(t);
  const fetchReal = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = fetchReal;
  });
  globalThis.fetch = async () => new Response(feed(baja(18)), { headers: { 'last-modified': 'Invalid Date' } });
  assert.equal((await descargarPagina(url(1), null)).data?.lastModified, null);
  globalThis.fetch = async () =>
    new Response(null, { status: 302, headers: { location: 'https://privado.example/api' } });
  const redirigida = await b.leer(descargarPagina);
  assert.match(redirigida.error ?? '', /url_no_permitida/);
  assert.doesNotMatch(JSON.stringify(b.estado()), /privado/);
  globalThis.fetch = async () =>
    new Response(
      new ReadableStream({
        pull(c) {
          c.error(new Error('privado'));
        },
      }),
    );
  const fallo = await b.leer(descargarPagina);
  assert.doesNotMatch(fallo.error ?? '', /privado/);
  assert.doesNotMatch(JSON.stringify(b.estado()), /privado/);
});

test('should_not_stop_at_an_isolated_old_tombstone_when_newer_entries_continue', async (t) => {
  const b = base(t, true);
  const cabeza = { xml: feed(baja(11) + alta(19), url(2)), lastModified: marca(19) };
  const descargar: Descargar = async (u) =>
    ok(u === url(1) ? cabeza : { xml: feed(alta(17) + alta(12)), lastModified: marca(17) });
  await b.leer(descargar);
  assert.equal(b.estado().hasta, null);
  assert.equal(b.estado().recuperacion?.siguiente, url(2));
  assert.deepEqual((await b.leer(descargar)).cambiadas, ['p-17', 'p-12']);
  assert.equal(b.estado().hasta, fecha(19));
});

test('should_check_the_boundary_page_before_certifying_a_crossed_watermark', async (t) => {
  const b = base(t, true);
  const descargar: Descargar = async (u) =>
    ok(
      u === url(1)
        ? { xml: feed(alta(18) + alta(12), url(2)), lastModified: marca(18) }
        : { xml: feed(alta(17) + alta(11)), lastModified: marca(17) },
    );
  await b.leer(descargar);
  assert.equal(b.estado().hasta, null);
  const r = await b.leer(descargar);
  assert.ok(r.error);
  assert.ok(b.db.prepare("SELECT 1 FROM licitaciones WHERE id = 'p-17'").get());
  assert.equal(b.estado().hasta, null);
});

test('should_not_certify_an_inverted_range_when_the_feed_head_regresses', async (t) => {
  const b = base(t, true);
  const r = await b.leer(async () => ok(pagina(12)));
  assert.ok(r.error);
  assert.equal(b.estado().hasta, null);
  assert.equal(b.estado().cobertura_desde, null);
  b.reiniciar();
  const recuperada = await b.leer(async () => ok({ xml: feed(baja(18) + baja(12)), lastModified: marca(18) }));
  assert.equal(recuperada.error, null);
  assert.equal(b.estado().hasta, fecha(18));
  assert.equal(b.estado().cobertura_desde, new Date(fecha(13)).toISOString());
});

function alta(n: number, sinEstado = false) {
  return `<entry><id>${id(n)}</id><updated>${fecha(n)}</updated><title>Ejemplo</title><ContractFolderStatus>
    ${sinEstado ? '' : '<ContractFolderStatusCode>PUB</ContractFolderStatusCode>'}
    </ContractFolderStatus></entry>`;
}

test('should_rollback_entries_effects_and_cursor_together_if_saving_the_checkpoint_fails', async (t) => {
  const b = base(t);
  const descargar: Descargar = async () => ok({ xml: feed(alta(19), url(2)), lastModified: marca(19) });
  b.db.exec(
    `CREATE TEMP TRIGGER fallo BEFORE INSERT ON sync_estado BEGIN SELECT RAISE(ABORT, 'fallo de escritura'); END`,
  );
  await assert.rejects(b.leer(descargar), /fallo de escritura/);
  for (const tabla of ['licitaciones', 'sync_paginas', 'sync_estado', 'ingesta_efectos_pendientes']) {
    assert.equal(b.db.prepare(`SELECT COUNT(*) FROM ${tabla}`).pluck().get(), 0);
  }
  b.reiniciar();
  assert.deepEqual((await b.leer(descargar)).cambiadas, ['p-19']);
  assert.equal(b.estado().recuperacion?.siguiente, url(2));
});

test('should_require_the_rejected_version_to_be_recovered_even_when_it_disappears_on_retry', async (t) => {
  const b = base(t, true);
  const leer = (entrada: string) =>
    b.leer(async () => ok({ xml: feed(alta(19) + entrada + alta(12)), lastModified: marca(19) }));
  assert.equal((await leer(alta(18, true))).errores, 1);
  assert.equal(b.estado().recuperacion?.rechazadas, 1);
  assert.equal(b.estado().hasta, null);
  b.reiniciar();
  assert.ok((await leer('')).error);
  assert.equal(b.estado().hasta, null);
  assert.equal((await leer(alta(18))).error, null);
  assert.equal(b.estado().hasta, fecha(19));
});

test('should_continue_when_a_moving_head_only_prepends_new_entries_with_budget_one', async (t) => {
  const b = base(t, true);
  await b.leer(async () => ok(pagina(19, 2)));
  const descargar: Descargar = async (u) =>
    ok(u === url(1) ? { xml: feed(baja(20) + baja(19), url(2)), lastModified: marca(20) } : pagina(12));
  assert.equal((await b.leer(descargar)).error, null);
  assert.equal(b.estado().hasta, fecha(19));
  assert.equal(b.estado().last_modified, null);
  await b.leer(descargar, 2);
  assert.equal(b.estado().hasta, fecha(20));
});

test('should_not_treat_a_304_for_a_new_page_as_coverage', async (t) => {
  const b = base(t, true);
  const r = await b.leer(async (u) => ok(u === url(1) ? pagina(19, 2) : null), 2);
  assert.match(r.error ?? '', /304/);
  assert.equal(b.estado().hasta, null);
  assert.equal(b.estado().recuperacion?.objetivo, fecha(19));
});

test('should_hold_a_partial_network_error_at_the_last_checked_link', async (t) => {
  const b = base(t, true);
  const r = await b.leer(async (u) => (u === url(1) ? ok(pagina(19, 2)) : fail('placsp_http_503', 'caída')), 2);
  assert.match(r.error ?? '', /503/);
  b.reiniciar();
  assert.equal(b.estado().hasta, null);
  assert.equal(b.estado().recuperacion?.siguiente, url(2));
  await b.leer(async (u) => ok(u === url(1) ? null : pagina(12)));
  assert.equal(b.estado().hasta, fecha(19));
});

test('should_stop_at_a_page_boundary_when_the_slice_budget_expires_and_resume_without_advancing_coverage', async (t) => {
  const b = base(t, true);
  const cancelar = new AbortController();
  let pedidas = 0;
  const descargar: Descargar = async (u, _, signal) => {
    assert.ok(signal);
    pedidas++;
    assert.equal(u, url(1));
    cancelar.abort();
    return ok(pagina(19, 2));
  };
  const r = await sincronizarFuente(b.db, fuente, 100, descargar, { signal: cancelar.signal });
  assert.equal(pedidas, 1);
  assert.equal(r.error, null);
  assert.equal(b.estado().hasta, null);
  assert.equal(b.estado().recuperacion?.siguiente, url(2));
  b.reiniciar();
  await b.leer(async (u) => ok(u === url(1) ? null : pagina(12)));
  assert.equal(b.estado().hasta, fecha(19));
});

test('should_revisit_blocked_feeds_without_hiding_the_gap_until_the_same_interval_is_verified', async (t) => {
  const b = base(t, true);
  const truncada: Descargar = async () => ok(pagina(19));
  for (let i = 0; i < 3; i++) await b.leer(truncada);
  assert.equal(b.estado().recuperacion?.estado, 'bloqueada');
  const objetivo = b.estado().recuperacion?.objetivo;
  await sincronizarFuente(b.db, fuente, 1, async () => fail('placsp_http_503', 'caída'), { reintentarBloqueo: true });
  assert.equal(b.estado().recuperacion?.estado, 'bloqueada');
  assert.equal(b.estado().recuperacion?.objetivo, objetivo);
  await sincronizarFuente(b.db, fuente, 1, async () => ok(pagina(20)), { reintentarBloqueo: true });
  assert.equal(b.estado().recuperacion?.estado, 'bloqueada');
  assert.equal(b.estado().hasta_observado, fecha(20));
  assert.equal(b.estado().hasta, null);
  await sincronizarFuente(
    b.db,
    fuente,
    1,
    async () => ok({ xml: feed(baja(20) + baja(12)), lastModified: marca(20) }),
    {
      reintentarBloqueo: true,
    },
  );
  assert.equal(b.estado().recuperacion, null);
  assert.equal(b.estado().hasta, objetivo);
  assert.equal(b.estado().hasta_observado, fecha(20));
});

test('should_pass_a_valid_http_retry_after_to_the_independent_scheduler', async (t) => {
  const b = base(t);
  const fetchOriginal = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = fetchOriginal;
  });
  globalThis.fetch = async () => new Response(null, { status: 429, headers: { 'Retry-After': '180' } });
  const r = await sincronizarFuente(b.db, fuente, 1);
  assert.match(r.error ?? '', /429/);
  assert.equal(r.reintentarDespuesMs, 180_000);
});

test('should_preserve_rejected_versions_and_provider_cooldown_during_observation_without_archive_capacity', async (t) => {
  const b = base(t, true);
  for (let i = 0; i < 3; i++)
    await b.leer(async () => ok({ xml: feed(alta(19) + alta(18, true) + alta(12)), lastModified: marca(19) }));
  const anterior = b.estado().recuperacion;
  assert.equal(anterior?.estado, 'bloqueada');
  assert.equal(anterior.rechazadas, 1);
  const observada = await sincronizarFuente(
    b.db,
    fuente,
    100,
    async () => ok({ xml: feed(alta(20, true) + alta(19) + alta(18) + alta(12), url(2)), lastModified: marca(20) }),
    { observarBloqueo: true },
  );
  assert.equal(observada.paginas, 1);
  assert.match(observada.error ?? '', /registrar/);
  assert.deepEqual(b.estado().recuperacion, { ...anterior, rechazadas: 2 });
  assert.equal(b.estado().hasta, null);
  const limitada = await sincronizarFuente(
    b.db,
    fuente,
    1,
    async () => ({ data: null, error: { code: 'placsp_http_429', message: 'límite', reintentarDespuesMs: 180_000 } }),
    { observarBloqueo: true },
  );
  assert.equal(limitada.reintentarDespuesMs, 180_000);
  assert.match(limitada.error ?? '', /429/);
  assert.deepEqual(b.estado().recuperacion, { ...anterior, rechazadas: 2 });
});
