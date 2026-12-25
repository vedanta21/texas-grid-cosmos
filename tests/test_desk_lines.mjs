// Checks the arithmetic of the Desk's order tags: steps of 5 cents, and making room for each
// other. Run with: node --test "tests/*.mjs"

import assert from 'node:assert/strict';
import test from 'node:test';
import { spreadOut, stepsFrom, toStep } from '../site/desk/lines.js';
import { seededRandom } from '../site/js/random.js';
import { HIGHEST, LOWEST } from '../site/market/market.js';

test('an order goes to the nearest step of 5 cents', () => {
  assert.deepEqual([3127, 3128, 3130, -448, -450].map(toStep), [3125, 3130, 3130, -450, -450]);
  assert.ok(Object.is(toStep(-1), 0)); // never minus zero, which would be written with a minus sign
});

test('an arrow key moves one step, and from between two steps it tidies the price first', () => {
  assert.equal(stepsFrom(3125, 1), 3130);
  assert.equal(stepsFrom(3125, -1), 3120);
  assert.equal(stepsFrom(3127.4, 1), 3130);
  assert.equal(stepsFrom(3127.4, -1), 3125);
  assert.equal(stepsFrom(3125, 10), 3175);
  assert.equal(stepsFrom(3125, -10), 3075);
  assert.ok(Object.is(stepsFrom(-5, 1), 0));
  assert.equal(stepsFrom(0, -1), -5);
});

test("no order leaves the market's limits", () => {
  assert.equal(toStep(HIGHEST + 12345), HIGHEST);
  assert.equal(stepsFrom(HIGHEST, 1), HIGHEST);
  assert.equal(stepsFrom(LOWEST, -10), LOWEST);
});

const ROOM = { top: 20, bottom: 320 };
const TALL = 30;

test('a tag alone sits on its line, and at the edge it stays inside', () => {
  assert.deepEqual(spreadOut([100], TALL, ROOM), [100]);
  assert.deepEqual(spreadOut([5], TALL, ROOM), [35]);
  assert.deepEqual(spreadOut([900], TALL, ROOM), [305]);
});

test('tags with enough room stay on their lines', () => {
  assert.deepEqual(spreadOut([60, 100, 200], TALL, ROOM), [60, 100, 200]);
});

test('tags that would cover each other move apart evenly', () => {
  assert.deepEqual(spreadOut([150, 150], TALL, ROOM), [135, 165]);
  assert.deepEqual(spreadOut([148, 150, 152], TALL, ROOM), [120, 150, 180]);
});

test('the tag you hold stays under your finger, and the others make room', () => {
  const [above, held, below] = spreadOut([150, 151, 152], TALL, { ...ROOM, held: 1 });
  assert.ok(Math.abs(held - 151) < 0.2);
  assert.ok(held - above >= TALL - 0.001 && below - held >= TALL - 0.001);
});

test('tags never cover each other, never leave the chart, and keep their order', () => {
  for (let seed = 1; seed <= 500; seed++) {
    const random = seededRandom(seed);
    const count = 1 + Math.floor(random() * 10); // ten just fit
    const wanted = Array.from({ length: count }, () => random() * 400 - 30).sort((a, b) => a - b);
    const held = Math.floor(random() * (count + 1)) - 1;
    const places = spreadOut(wanted, TALL, { ...ROOM, held });
    assert.equal(places.length, count);
    places.forEach((place, i) => {
      assert.ok(place >= ROOM.top + TALL / 2 - 0.001 && place <= ROOM.bottom - TALL / 2 + 0.001);
      if (i) assert.ok(place - places[i - 1] >= TALL - 0.001);
    });
  }
});
