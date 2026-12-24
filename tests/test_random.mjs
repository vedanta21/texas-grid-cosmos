// Checks the repeatable random numbers. Run with: node --test "tests/*.mjs"

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { seededRandom } from '../site/js/random.js';

const take = (random, count) => Array.from({ length: count }, random);

test('the same seed gives the same numbers', () => {
  assert.deepEqual(take(seededRandom(7), 50), take(seededRandom(7), 50));
});

test('different seeds give different numbers', () => {
  assert.notDeepEqual(take(seededRandom(7), 5), take(seededRandom(8), 5));
});

test('numbers run from 0 to 1 and spread out evenly', () => {
  const numbers = take(seededRandom(1), 10000);
  assert.ok(numbers.every((number) => number >= 0 && number < 1));
  // A tenth of them should land in each tenth of the range, give or take.
  for (let tenth = 0; tenth < 10; tenth++) {
    const count = numbers.filter((number) => Math.floor(number * 10) === tenth).length;
    assert.ok(Math.abs(count - 1000) < 120, `${count} numbers in tenth ${tenth}`);
  }
});
