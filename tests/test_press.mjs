// Checks that one press of a game's button is one step.
// Run with: node --test "tests/*.mjs"

import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

import { onPress } from '../site/js/press.js';

let steps, ready, button, page;
beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout'] });
  [steps, ready] = [0, true];
  button = Object.assign(new EventTarget(), { style: {} });
  page = { style: {} };
  onPress(button, page, () => ready && void (steps += 1), new AbortController().signal);
});
afterEach(() => mock.timers.reset());

// The browser says in detail which click of a double-click this is, or 0 for a key.
const press = (detail) => button.dispatchEvent(new CustomEvent('click', { detail }));

test('a double-click is one step, however slow it is', () => {
  press(1);
  press(2);
  mock.timers.tick(700);
  press(2);
  assert.equal(steps, 1);
});

test('a double tap is one step, even on a phone that calls both taps the first', () => {
  press(1);
  mock.timers.tick(110);
  press(1);
  assert.equal(steps, 1);
  mock.timers.tick(500);
  press(1);
  assert.equal(steps, 2);
});

test('whatever takes the place of the button ignores presses for a moment', () => {
  press(1);
  assert.equal(page.style.pointerEvents, 'none');
  mock.timers.tick(499);
  assert.equal(page.style.pointerEvents, 'none');
  mock.timers.tick(1);
  assert.equal(page.style.pointerEvents, '');
});

test('a press that comes too early does not use up the next one', () => {
  ready = false;
  press(1);
  assert.equal(page.style.pointerEvents, undefined);
  ready = true;
  press(1);
  assert.equal(steps, 1);
});

test('a held key is one press, and two presses of a key are two', () => {
  const key = (repeat) => Object.assign(new Event('keydown', { cancelable: true }), { repeat });
  assert.equal(button.dispatchEvent(key(false)), true);
  assert.equal(button.dispatchEvent(key(true)), false); // held, so it never becomes a click
  press(0);
  press(0);
  assert.equal(steps, 2);
});
