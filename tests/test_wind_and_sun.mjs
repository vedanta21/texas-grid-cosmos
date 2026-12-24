// Checks which hours are cleanest, and the words for them. Run with: node --test "tests/*.mjs"

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { seededRandom } from '../site/js/random.js';
import { cleanestHours, coverage, describeCleanest, describeExpected, roundShares } from '../site/plan/wind-and-sun.js';

const ANY = false;
const BACK_TO_BACK = true;

// Four hours, in megawatts. Wind and sun cover 50%, 80%, 100% and 120% of them.
const FORECAST = { demand: [100, 100, 200, 50], wind: [50, 20, 100, 50], solar: [0, 60, 100, 10] };

// A day's hour codes, like the ones in the data files.
const codes = (length) =>
  Array.from({ length }, (_, hour) => `2026-12-25T${String(hour).padStart(2, '0')}-06`);

test('shares are percents of what the grid needs in that hour', () => {
  assert.deepEqual(coverage(FORECAST), { wind: [50, 20, 50, 100], sun: [0, 60, 50, 20], both: [50, 80, 100, 120] });
});

test('the cleanest hours have the highest share, not the most megawatts', () => {
  // Hour 2 has the most wind and sun, 200 MW, but it also needs the most.
  assert.deepEqual(cleanestHours(FORECAST, 1, ANY).hours, [3]);
  // Hours 2 and 3: (100 + 120) / 2 = 110, and wind is (50 + 100) / 2 = 75.
  // The day is (50 + 80 + 100 + 120) / 4 = 87.5.
  assert.deepEqual(cleanestHours(FORECAST, 2, BACK_TO_BACK), { hours: [2, 3], both: 110, wind: 75, day: 87.5 });
});

test('back-to-back can mean giving up a cleaner hour', () => {
  const forecast = { demand: [100, 100, 100, 100, 100], wind: [90, 10, 60, 70, 20], solar: [0, 0, 0, 0, 0] };
  assert.deepEqual(cleanestHours(forecast, 2, ANY).hours, [0, 3]);
  assert.deepEqual(cleanestHours(forecast, 2, BACK_TO_BACK).hours, [2, 3]);
});

test('a tie goes to the earlier hours', () => {
  const flat = { demand: [300, 300, 300, 300], wind: [100, 100, 100, 100], solar: [0, 0, 0, 0] };
  assert.deepEqual(cleanestHours(flat, 2, ANY).hours, [0, 1]);
  assert.deepEqual(cleanestHours(flat, 2, BACK_TO_BACK).hours, [0, 1]);
});

test('no other stretch of hours is cleaner, on 300 random days with 23 to 25 hours', () => {
  const random = seededRandom(5);
  for (let day = 0; day < 300; day++) {
    const length = 23 + (day % 3);
    const numbers = (most) => Array.from({ length }, () => Math.round(random() * most));
    const forecast = { demand: numbers(40000).map((mw) => mw + 30000), wind: numbers(35000), solar: numbers(30000) };
    const count = 1 + Math.floor(random() * length);
    const { hours, both } = cleanestHours(forecast, count, BACK_TO_BACK);
    assert.equal(hours.length, count);
    const shares = coverage(forecast).both;
    for (let start = 0; start + count <= length; start++) {
      const other = shares.slice(start, start + count).reduce((sum, share) => sum + share, 0) / count;
      assert.ok(other <= both + 0.011, `hours from ${start} are cleaner on day ${day}`);
    }
  }
});

test('the parts on the screen always add up', () => {
  // 55.4 and 57.3 make 112.7. Rounded one by one, that would read 55 + 57 = 113.
  assert.deepEqual(roundShares(112.7, 55.4), { both: 113, wind: 55, sun: 58 });
  assert.deepEqual(roundShares(38.5, 38.5), { both: 39, wind: 39, sun: 0 });
  assert.deepEqual(roundShares(38.4, 38.4), { both: 38, wind: 38, sun: 0 });
  const random = seededRandom(6);
  for (let i = 0; i < 2000; i++) {
    const wind = random() * 80;
    const sun = random() * 60;
    const shown = roundShares(wind + sun, wind);
    assert.equal(shown.wind + shown.sun, shown.both);
    assert.ok(shown.sun >= 0 && Math.abs(shown.sun - sun) <= 1 && Math.abs(shown.wind - wind) <= 1);
  }
});

test('it says when to run and what the share is made of', () => {
  const plan = { hours: [12, 13, 14, 15], both: 112.3, wind: 54.8, day: 68.7 };
  assert.deepEqual(describeCleanest(codes(24), plan), {
    headline: 'Run noon to 4 PM',
    share: '112% wind and sun',
    wind: '55%',
    sun: '57%',
    day: '69%',
    notes: 'Above 100% means wind and sun could make more than the grid needs.',
  });
});

test('it only explains going above 100% when the screen shows that', () => {
  const notes = (both) => describeCleanest(codes(24), { hours: [3], both, wind: 20, day: 20 }).notes;
  assert.equal(notes(100.4), ''); // shown as 100%
  assert.notEqual(notes(100.6), ''); // shown as 101%
  assert.equal(notes(74), '');
});

test('it says when Polaris expects the same job to be cheapest', () => {
  const prices = Array.from({ length: 24 }, (_, hour) => 30 + hour);
  prices[13] = prices[14] = 4.5;
  const expected = (cleanest, backToBack) => describeExpected(codes(24), prices, cleanest, backToBack, 'Houston');
  assert.equal(expected([13, 14], BACK_TO_BACK), 'expects power in the Houston zone to be cheapest then too.');
  assert.equal(expected([12, 13], BACK_TO_BACK), 'expects power in the Houston zone to be cheapest from 1 PM to 3 PM.');
  assert.equal(
    expected([11, 12, 13], ANY),
    'expects power in the Houston zone to be cheapest from midnight to 1 AM and 1 PM to 3 PM.',
  );
});

test('it stays quiet when there is nothing fair to say', () => {
  const day = codes(24);
  const prices = Array(24).fill(20);
  const gap = [...prices.slice(0, 2), null, ...prices.slice(3)]; // a missing price is not a cheap one
  assert.equal(describeExpected(day, gap, [5], BACK_TO_BACK, 'West'), '');
  assert.equal(describeExpected(day, prices.slice(1), [5], BACK_TO_BACK, 'West'), '');
  assert.equal(describeExpected(day, prices, day.map((_, hour) => hour), BACK_TO_BACK, 'West'), ''); // all day
});

// --- The real file, if Python has written it ---

const FILE = new URL('../site/data/grid.json', import.meta.url);
const grid = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : null;

test('the real forecast gives a whole day of sensible shares', { skip: !grid?.day && 'needs site/data/grid.json' }, () => {
  assert.ok(grid.hours.every((code) => code.startsWith(grid.day)));
  for (const name of ['demand', 'wind', 'solar']) assert.equal(grid[name].length, grid.hours.length);
  const { wind, sun, both } = coverage(grid);
  assert.ok(both.every((share, hour) => share >= 0 && share < 300 && Math.abs(share - wind[hour] - sun[hour]) < 1e-9));
  assert.equal(sun[0], 0, 'the sun is never up at midnight');
});
