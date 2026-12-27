// The battery's sums in the browser, to the cent. battery_rules.py must get the same cases right.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { FULL, divide, play, turn } from '../site/game/battery.js';

const cases = JSON.parse(readFileSync(new URL('battery_cases.json', import.meta.url)));

test('every case comes out to the cent', () => {
  assert.ok(cases.length >= 15);
  for (const { name, moves, prices, ...expected } of cases) {
    assert.deepEqual(play(moves, prices), expected, name);
  }
});

test('moves can be a list as well as a string', () => {
  const { moves, prices, profit } = cases.at(-1);
  assert.equal(play([...moves], prices).profit, profit);
});

test('dividing rounds a half up, and money is never minus zero', () => {
  assert.equal(divide(1, 2), 1);
  assert.equal(divide(-1, 2), 0);
  assert.equal(divide(-3, 2), -1);
  for (const [level, move] of [[0, 'S'], [FULL, 'C'], [0, 'H']]) {
    for (const price of [-500, 0, 500]) assert.ok(Object.is(turn(level, move, price).cents, 0), `${move} at ${price}`);
  }
});

test('an unknown move or a missing price is refused', () => {
  assert.throws(() => turn(0, 'c', 100), /isn't a move/);
  assert.throws(() => play('HH', [1]), /moves for/);
  assert.throws(() => play('', [1]), RangeError);
});

test('an empty day earns nothing', () => {
  assert.deepEqual(play('', []), { profit: 0, levels: [], money: [], trades: [], leftover: null });
});
