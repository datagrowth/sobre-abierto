import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agrupar } from './agrupar.js';

const conReloj = (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fn = t.mock.fn();
  return { fn, veces: () => fn.mock.callCount(), ...agrupar(fn, 1500) };
};

test('should_reload_at_once_for_a_single_event', (t) => {
  const { pedir, veces } = conReloj(t);
  pedir();
  assert.equal(veces(), 1);
  t.mock.timers.tick(10_000);
  assert.equal(veces(), 1, 'sin más avisos no se repite');
});

test('should_reload_once_more_after_a_burst', (t) => {
  const { pedir, veces } = conReloj(t);
  for (let i = 0; i < 40; i += 1) pedir();
  assert.equal(veces(), 1);
  t.mock.timers.tick(1500);
  assert.equal(veces(), 2, 'la última recarga ve lo que trajo el último aviso');
  t.mock.timers.tick(10_000);
  assert.equal(veces(), 2);
});

test('should_keep_reloading_during_a_long_burst', (t) => {
  const { pedir, veces } = conReloj(t);
  for (let i = 0; i < 60; i += 1) {
    pedir();
    t.mock.timers.tick(100);
  }
  assert.equal(veces(), 5, 'una cada 1,5 s: quien mira lo ve avanzar');
});

test('should_forget_the_pending_reload_when_the_view_is_left', (t) => {
  const { pedir, cancelar, veces } = conReloj(t);
  pedir();
  pedir();
  cancelar();
  t.mock.timers.tick(10_000);
  assert.equal(veces(), 1);
});
