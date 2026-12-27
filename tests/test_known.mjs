// Nothing in the game may show early. tests/storm_day.json is a real day: May 6, 2025, in Austin.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { reveal, turnsIn, whatIsKnown } from '../site/game/known.js';
import { openSky } from '../site/game/sky-file.js';

const day = JSON.parse(readFileSync(new URL('storm_day.json', import.meta.url)));
const nets = { fine: { cells: [0, 1] }, coarse: { cells: [0] } };
const letters = (levels) => String.fromCharCode(...levels.map((level) => 35 + level));
const file = { hours: 24, cloudLow: letters(Array.from({ length: 48 }, (_, i) => i)), wind: letters(Array.from({ length: 24 }, (_, i) => 90 - i)) };

// Change everything that a player can't know at this turn. What they're shown must stay the same.
function withAnotherFuture(turn) {
  const other = structuredClone(day);
  const hours = Math.floor(turn / 4);
  other.prices = other.prices.map((price, i) => (i < turn ? price : price + 777));
  for (const name of ['demand', 'wind', 'solar']) other.grid[name] = other.grid[name].map((value, i) => (i < hours ? value : value + 999));
  other.moves.polaris = [...other.moves.polaris].map((move, i) => (i < turn ? move : 'H')).join('');
  other.day = '1999-01-01';
  other.reason = 'something else';
  for (const name of ['auction', 'polaris']) other[name] = other[name].map((price) => price + 5);
  for (const rival of ['auction', 'best']) other.moves[rival] = 'H'.repeat(96);
  other.profits = {};
  return other;
}

test('at every turn, another future looks exactly the same', () => {
  for (let turn = 0; turn < turnsIn(day); turn++) {
    assert.deepEqual(whatIsKnown(withAnotherFuture(turn), null, turn), whatIsKnown(day, null, turn), `turn ${turn}`);
  }
});

test('the price of the turn being decided is not there', () => {
  const known = whatIsKnown(day, null, 40);
  assert.equal(known.prices.length, 40);
  assert.equal(known.left.length, 10);
  assert.equal(whatIsKnown(day, null, 43).left.length, 10, 'an hour counts once it is over');
  assert.equal(known.expected.length, 24, 'the forecast was out the day before');
  assert.equal(known.expected[3], day.expected.demand[3] - day.expected.wind[3] - day.expected.solar[3]);
});

test('what is hidden stays out until the day is over', () => {
  for (const name of ['day', 'date', 'auction', 'moves', 'profits', 'reason']) assert.ok(!(name in whatIsKnown(day, null, 50)), name);
  for (const turn of [0, 95, undefined, NaN]) assert.throws(() => reveal(day, turn), RangeError);
  assert.equal(reveal(day, 96).date, '2025-05-06');
  assert.equal(whatIsKnown(day, null, 96).polaris, day.profits.polaris);
});

test('odd turns never open the future', () => {
  assert.equal(whatIsKnown(day, null, -3).prices.length, 0);
  assert.equal(whatIsKnown(day, null, undefined).prices.length, 0);
  assert.equal(whatIsKnown(day, null, 12.9).prices.length, 12);
});

test('the weather opens one hour at a time', () => {
  const sky = openSky(file, nets);
  const at = (turn) => whatIsKnown(day, sky, turn).sky;
  assert.equal(at(0).hours, 1, 'midnight has its own reading');
  assert.equal(at(3).hours, 1);
  assert.equal(at(4).hours, 2);
  assert.equal(at(96).hours, 24);
  assert.throws(() => at(7).reading(2), RangeError);
  assert.deepEqual([...at(4).reading(1).cloudLow], [4, 6]);
  assert.deepEqual([...at(4).reading(1).wind], [89]);
});

test('a weather file with a missing reading is refused', () => {
  assert.throws(() => openSky({ ...file, wind: file.wind.slice(1) }, nets), /23 readings/);
});
