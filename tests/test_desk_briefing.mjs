// Tests for the briefing before the open: it only has what was known before the day began, and there
// is one bar for each hour, however long the day. Run with: node --test "tests/*.mjs"

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { briefingOf } from '../site/desk/briefing.js';
import { whatIsKnown } from '../site/desk/known.js';
import { pretend, ruinAfter, strange } from './pretend_desk.mjs';

const FOLDER = new URL('../site/data/desk/', import.meta.url);
const noData = !existsSync(new URL('index.json', FOLDER)); // the days are exported, not part of the repo
const realDay = (number) => JSON.parse(readFileSync(new URL(`${number}.json`, FOLDER), 'utf8'));
const LENGTHS = [92, 96, 100]; // quarters in a day: the clocks go forward, an ordinary day, the clocks go back
const strangeDays = Array.from({ length: 60 }, (_, seed) => strange(seed, LENGTHS[seed % 3]));

function checkKnownBefore(day) {
  const known = whatIsKnown(day, 0);
  const briefing = briefingOf(known);
  assert.deepEqual(briefingOf(whatIsKnown(ruinAfter(day, 0, 3), 0)), briefing);
  // It needs nothing but these five. All of them were fixed before midnight.
  const { auction, clock, weather, expected, usual } = known;
  assert.deepEqual(briefingOf({ auction, clock, weather, expected, usual }), briefing);
  assert.doesNotMatch(JSON.stringify(briefing), /NaN|null,null|undefined|Infinity/);
}

test('the briefing only has what was known before the day began', () => {
  strangeDays.forEach(checkKnownBefore);
  // The page draws it from midnight's facts. At 6 AM six hours of the day's real prices are out.
  assert.match(readFileSync(new URL('../site/desk/desk.js', import.meta.url), 'utf8'), /showBriefing\([^;]*whatIsKnown\(day, 0\)\);/);
});

test('on real days too', { skip: noData }, () => {
  for (const number of [59, 216, ...Array.from({ length: 60 }, (_, i) => 1 + i * 6)]) checkKnownBefore(realDay(number));
});

test('every hour has its bar, even on the days when the clocks change', () => {
  const times = (count) => briefingOf(whatIsKnown(pretend({ prices: Array(count).fill(3000) }), 0)).hours.map(({ text }) => text);
  assert.deepEqual(times(96).slice(0, 4), ['12 AM: $30.00', '1 AM: $30.00', '2 AM: $30.00', '3 AM: $30.00']);
  assert.deepEqual(times(92).slice(0, 4), ['12 AM: $30.00', '1 AM: $30.00', '3 AM: $30.00', '4 AM: $30.00']);
  assert.deepEqual(times(100).slice(0, 4), ['12 AM: $30.00', '1 AM: $30.00', '1 AM again: $30.00', '2 AM: $30.00']);
  assert.deepEqual(LENGTHS.map((count) => [times(count).length, times(count).at(-1)]), [[23, '11 PM: $30.00'], [24, '11 PM: $30.00'], [25, '11 PM: $30.00']]);
  for (const count of LENGTHS) {
    const labels = briefingOf(whatIsKnown(pretend({ prices: Array(count).fill(3000) }), 0)).hours.flatMap(({ label }) => label ?? []);
    assert.deepEqual(labels.map(({ text }) => text), ['12 AM', '3 AM', '6 AM', '9 AM', 'Noon', '3 PM', '6 PM', '9 PM']);
    const everyHours = (least) => labels.filter(({ every }) => every >= least).map(({ text }) => text);
    assert.deepEqual([everyHours(6), everyHours(12)], [['12 AM', '6 AM', 'Noon', '6 PM'], ['12 AM', 'Noon']]); // on smaller screens
  }
});

// The bars have to agree with the prices written on the side.
function checkBars(day) {
  const { hours, ticks } = briefingOf(whatIsKnown(day, 0));
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  const cents = ticks.map(({ text }) => 100 * Number(text.replace('\u2212', '-').replace(/[$,]/g, '')));
  const zero = ticks[cents.indexOf(0)].at;
  const perCent = (ticks.at(-1).at - ticks[0].at) / (cents.at(-1) - cents[0]);
  hours.forEach(({ from, tall, below }, i) => {
    assert.ok(from >= -1e-9 && from + tall <= 1 + 1e-9);
    assert.ok(near(tall, Math.abs(day.auction[i]) * perCent)); // twice the price is twice the bar
    assert.ok(near(below ? from + tall : from, zero)); // and all of them start at $0
    assert.equal(below, day.auction[i] < 0);
  });
  assert.ok(ticks.length >= 2 && ticks.length <= 7, `${ticks.length} prices on the side`);
  ticks.forEach(({ at }, i) => assert.ok(at >= 0 && at <= 1 && near(at - zero, cents[i] * perCent)));
}

test('bars start at $0, and hang below it when power costs less than nothing', () => {
  strangeDays.forEach(checkBars);
  const prices = (...some) => pretend({ auction: Array.from({ length: 24 }, (_, i) => some[i % some.length]) });
  for (const some of [[0], [-2000, -100], [-2500, 4000], [500000, 1500], [7], [99, 100, 101]]) checkBars(prices(...some));
});

test('real bars too', { skip: noData }, () => {
  for (let number = 1; number <= realDay('index').days; number++) checkBars(realDay(number));
});

test('its few words give the range of the prices, and how the day compares', () => {
  const auction = Array.from({ length: 24 }, (_, hour) => ({ 4: -240, 19: 123456 })[hour] ?? 3000);
  const { span, outlook } = briefingOf(whatIsKnown(pretend({ auction, expected: { demand: [], wind: Array(24).fill(15000), solar: Array(24).fill(4000) } }), 0));
  assert.equal(span, "Yesterday's auction, from \u2212$2 at 4 AM to $1,235 at 7 PM.");
  assert.deepEqual(outlook.map(({ name, value, note }) => `${name} ${value}, ${note}`), ['Temperature up to 70°F, usually 70', 'Wind power up to 15 gigawatts, above usual', 'Solar power up to 4.0 gigawatts, far below usual']);
});
