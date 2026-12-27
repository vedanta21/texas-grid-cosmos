// New weather must blend in smoothly, and never before its hour has begun.
import assert from 'node:assert/strict';
import test from 'node:test';
import { BLEND_MINUTES, blendAt, driftSince, heldAt } from '../site/scene/blend.js';

const DAY = 24 * 60;
const shown = (readings, minute, hours = Math.floor(minute / 60) + 1) => {
  const { from, to, share } = blendAt(minute, Math.min(hours, readings.length));
  return readings[from] * (1 - share) + readings[to] * share;
};
const READINGS = Array.from({ length: 24 }, (_, hour) => (hour * 37) % 100);

test('a reading never shows before its hour begins', () => {
  for (let minute = 0; minute < DAY; minute += 0.25) {
    const { from, to } = blendAt(minute, 24); // even if every reading were there
    assert.ok(from * 60 <= minute && to * 60 <= minute, `minute ${minute}`);
    const other = READINGS.map((value, hour) => (hour * 60 > minute ? 1e9 : value));
    assert.equal(shown(other, minute), shown(READINGS, minute));
  }
});

test('the scene uses only the readings it has been given', () => {
  assert.deepEqual(blendAt(600, 5), { from: 3, to: 4, share: 1 });
  assert.deepEqual(blendAt(30, 1), { from: 0, to: 0, share: 1 });
});

test('nothing jumps, not even when an hour arrives', () => {
  for (let minute = 0.05; minute < DAY; minute += 0.05) {
    assert.ok(Math.abs(shown(READINGS, minute) - shown(READINGS, minute - 0.05)) < 0.25, `minute ${minute}`);
  }
});

test('the blend is over before the next reading arrives', () => {
  assert.ok(BLEND_MINUTES < 60 && BLEND_MINUTES > 30);
  assert.equal(shown(READINGS, 60 * 7 + BLEND_MINUTES), READINGS[7]);
  assert.equal(shown(READINGS, 60 * 7), READINGS[6], 'at the start of the hour it still looks like before');
});

test('with reduced motion an hour is one still picture', () => {
  assert.deepEqual(heldAt(600, 24), heldAt(659, 24));
  assert.deepEqual(heldAt(600, 24), { from: 10, to: 10, share: 1 });
});

test('clouds drift as far as the blended wind takes them', () => {
  let way = 0;
  const wind = (minute) => shown(READINGS, minute);
  for (let minute = 0; minute < DAY; minute++) {
    for (let part = 0; part < 20; part++) way += wind(minute + (part + 0.5) / 20) / 20;
    assert.ok(Math.abs(driftSince(minute + 1, READINGS) - way) < 0.05, `minute ${minute}`);
  }
});

test('the drift never looks at wind that has not arrived', () => {
  for (const minute of [0, 59, 60, 61, 700, 1439]) {
    const other = READINGS.map((value, hour) => (hour * 60 > minute ? 1e9 : value));
    assert.equal(driftSince(minute, other), driftSince(minute, READINGS));
  }
});
