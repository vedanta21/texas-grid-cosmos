// Checks how prices are put into words. Run with: node --test "tests/*.mjs"

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { capitalize, keepTogether } from '../site/js/data.js';
import { describeGap, formatPrice } from '../site/js/scale.js';

test('a price shows dollars and cents, with a real minus sign', () => {
  assert.equal(formatPrice(9052.53), '$9,052.53');
  assert.equal(formatPrice(-3.2), '\u2212$3.20');
  assert.equal(formatPrice(0), '$0.00');
});

test('a missing price says so, instead of showing $0', () => {
  assert.equal(formatPrice(null), 'No price');
  assert.equal(describeGap(null, 20), '');
});

test('the gap says how far above or below the simple guess', () => {
  assert.equal(describeGap(30, 25), '$5.00 above the simple guess');
  assert.equal(describeGap(25, 30), '$5.00 below the simple guess');
  assert.equal(describeGap(25, 25), 'Same as the simple guess');
});

test('a week with no earlier price has no simple guess', () => {
  assert.equal(describeGap(25, null), 'No simple guess for this hour');
});

test('negative prices still compare the right way round', () => {
  assert.equal(describeGap(-5, -2), '$3.00 below the simple guess');
  assert.equal(describeGap(-1, 4), '$5.00 below the simple guess');
  assert.equal(describeGap(2, -2), '$4.00 above the simple guess');
});

test('one cent is one cent, even where computers round oddly', () => {
  assert.equal(describeGap(28.53, 28.52), '$0.01 above the simple guess');
  assert.equal(describeGap(0.3, 0.1), '$0.20 above the simple guess');
});

test('an hour that starts a line gets a capital, and never splits over two lines', () => {
  assert.equal(capitalize('noon to 1 PM'), 'Noon to 1 PM');
  assert.equal(capitalize('3 AM to 4 AM'), '3 AM to 4 AM');
  assert.equal(keepTogether('3 AM to 4 PM'), '3\u00a0AM to 4\u00a0PM');
  assert.equal(keepTogether('$5.00 too low'), '$5.00 too\u00a0low');
});
