// Checks which hour counts as "now". Run with: node --test "tests/*.mjs"

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { lastBegun, startOf } from '../site/js/now.js';
import { averageOf, gapGlow, moodAt } from '../site/js/scale.js';
import { describeSky } from '../site/home/words.js';

test('an hour code becomes the right moment, in winter and in summer', () => {
  assert.equal(startOf('2026-01-26T07-06'), Date.UTC(2026, 0, 26, 13)); // 7 AM CST is 1 PM UTC
  assert.equal(startOf('2026-07-04T20-05'), Date.UTC(2026, 6, 5, 1)); // 8 PM CDT is 1 AM UTC the next day
});

test('the two 1 AMs in fall are an hour apart', () => {
  assert.equal(startOf('2026-11-01T01-06') - startOf('2026-11-01T01-05'), 3600 * 1000);
});

test('now is the last hour that has begun', () => {
  const hours = ['2026-12-24T00-06', '2026-12-24T01-06', '2026-12-24T02-06'];
  const at = (hour, minute) => Date.UTC(2026, 11, 24, hour + 6, minute);
  assert.equal(lastBegun(hours, at(1, 0)), 1); // on the dot, the new hour has begun
  assert.equal(lastBegun(hours, at(1, 59)), 1);
  assert.equal(lastBegun(hours, at(9, 0)), 2); // the files stop before now
  assert.equal(lastBegun(hours, at(-1, 0)), -1); // nothing has begun yet
});

test('the average skips blanks and never invents a price', () => {
  assert.equal(averageOf([10, 20, null, 30]), 20);
  assert.equal(averageOf([null, null]), null);
});

test('the sky is emerald at the typical price and crimson from $500', () => {
  assert.equal(moodAt(-20), 0);
  assert.equal(moodAt(26), 0);
  assert.equal(moodAt(500), 1);
  assert.equal(moodAt(9000), 1);
  assert.equal(moodAt(null), 0);
  const moods = [30, 50, 100, 200, 400].map(moodAt);
  assert.deepEqual(moods, [...moods].sort((a, b) => a - b)); // it only ever climbs with the price
  assert.ok(moods[0] > 0 && moods.at(-1) < 1);
});

test("Home's line about the sky gives the price, and the hour if it isn't this one", () => {
  const sky = (average, current = true) => describeSky({ code: '2026-12-23T23-06', average, current }).split('most often. ')[1];
  assert.equal(sky(7.08), 'Right now power costs $7.08 on average, so the sky is emerald. It turns crimson as prices climb.');
  assert.equal(sky(-3.5), 'Right now power costs \u2212$3.50 on average, so the sky is emerald. It turns crimson as prices climb.');
  assert.equal(sky(120), 'Right now power costs $120.00 on average, so crimson is spreading through the sky.');
  assert.equal(sky(900), "Right now power costs $900.00 on average, so the sky burns crimson. It's emerald when power is cheap.");
  assert.match(sky(7.08, false), /^At 11 PM on December 23, power cost \$7\.08 on average, so the sky is emerald\./);
});

test('every gap in price has an arc, and a bigger gap never looks fainter', () => {
  assert.equal(gapGlow(30, 30), 0);
  assert.equal(gapGlow(null, 30), 0);
  assert.equal(gapGlow(30, null), 0);
  const glows = [0.01, 1, 9.99, 10, 25, 60, 100, 150, 200].map((gap) => gapGlow(30 + gap, 30));
  assert.ok(glows[0] >= 0.3); // even a gap of one cent is easy to see when you point at its star
  assert.deepEqual(glows, [...glows].sort((a, b) => a - b));
  assert.equal(glows.at(-1), 1);
  assert.equal(gapGlow(-20, 9000), 1);
  assert.equal(gapGlow(30, 90), gapGlow(90, 30));
});
