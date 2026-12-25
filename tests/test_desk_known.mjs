// Checks that nothing from the future gets out on the Desk: not to the panels, not to the simulated
// traders, and not into a game. Run with: node --test "tests/*.mjs"
//
// The main trick is to ruin everything that comes after a moment in a day. If anything a player can
// see at that moment changes, it knew too much.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { act, advance, openDesk, problemWith, roomFor, skip } from '../site/desk/engine.js';
import { clockOf, minutesIn, opensAt, reveal, whatIsKnown } from '../site/desk/known.js';
import { seededRandom } from '../site/js/random.js';
import { flat, pretend, steps, strange } from './pretend_desk.mjs';

const LENGTHS = [92, 96, 100]; // quarters in a day: the clocks go forward, an ordinary day, the clocks go back
const FOLDER = new URL('../site/data/desk/', import.meta.url);
const noData = !existsSync(new URL('index.json', FOLDER)); // the days are exported, not part of the repo
const realDay = (number) => JSON.parse(readFileSync(new URL(`${number}.json`, FOLDER), 'utf8'));

// The same day until a minute, with wild numbers for everything that isn't out yet by then
function ruinAfter(day, minute, seed = 1) {
  const random = seededRandom(seed);
  const wild = () => Math.round((random() - 0.5) * 2e6);
  const from = (list, first) => list.map((value, i) => (i < first ? value : wild()));
  const quarter = Math.floor(minute / 15);
  return {
    ...day, day: '1999-12-31',
    quarters: from(day.quarters, quarter), // a real price is out when its 15 minutes are over
    prices: from(day.prices, quarter + 1), // the fair price belongs to the start of its quarter
    grid: Object.fromEntries(Object.entries(day.grid).map(([name, hourly]) => [name, from(hourly, Math.floor(minute / 60))])),
    setups: [...day.setups.filter(({ from: start }) => start <= minute), { name: 'a secret', from: minute + 1 }],
  };
}

// A game with a bit of everything up to a minute. The same seed always tries the same things.
function playUntil(day, minute, seed) {
  const random = seededRandom(seed);
  let game = openDesk(day, seed);
  while (game.minute < minute) {
    const side = random() < 0.5 ? 'buy' : 'sell';
    const type = ['market', 'limit', 'stop'][Math.floor(random() * 3)];
    const price = type === 'market' ? null : 5 * Math.round(game.prices.at(-1) / 5 + (random() - 0.5) * 60);
    const action = random() < 0.1 ? { do: 'close' } : { do: 'place', side, type, price, size: 1 + Math.floor(random() * 6) };
    if (!problemWith(game, action)) game = act(game, action);
    game = advance(game, day, Math.min(1 + Math.floor(random() * 30), minute - game.minute));
  }
  return game;
}

// Every key and every text in something, however deep
function everythingIn(thing) {
  if (typeof thing === 'string') return [thing];
  if (!thing || typeof thing !== 'object') return [];
  return Object.entries(thing).flatMap(([key, value]) => [key, ...everythingIn(value)]);
}

function checkNoDate(thing, day) {
  const words = everythingIn(thing);
  assert.ok(!words.includes('day') && !words.includes('date'));
  assert.ok(!words.some((word) => word.includes(day.day) || /\d{4}-\d\d/.test(word)));
}

// --- What's known, minute by minute ---

test('each fact comes out at its own minute, and not one minute earlier', () => {
  const day = strange(5);
  const count = (minute) => {
    const { quarters, prices, grid } = whatIsKnown(day, minute);
    return [quarters.length, prices.length, grid.demand.length, grid.wind.length, grid.solar.length];
  };
  assert.deepEqual(count(0), [0, 1, 0, 0, 0]); // at midnight there's only the first fair price
  assert.deepEqual([count(14), count(15)], [[0, 1, 0, 0, 0], [1, 2, 0, 0, 0]]); // a real price, after 15 minutes
  assert.deepEqual([count(59), count(60)], [[3, 4, 0, 0, 0], [4, 5, 1, 1, 1]]); // an hour of the grid, once it's over
  assert.deepEqual([count(1439), count(1440)], [[95, 96, 23, 23, 23], [96, 96, 24, 24, 24]]);
  const { quarters, prices, grid } = whatIsKnown(day, 607);
  assert.deepEqual([quarters, prices, grid.wind], [day.quarters.slice(0, 40), day.prices.slice(0, 41), day.grid.wind.slice(0, 10)]);
});

test('a setup shows from its own minute on', () => {
  const day = pretend({ setups: [{ name: 'early', from: 0 }, { name: 'late', from: 700 }] });
  const names = (minute) => whatIsKnown(day, minute).setups.map(({ name }) => name);
  assert.deepEqual([names(699), names(700)], [['early'], ['early', 'late']]);
});

test('a strange minute never opens more of the day', () => {
  const day = strange(6);
  for (const minute of [-1, -15, -1e9]) assert.deepEqual([whatIsKnown(day, minute).quarters, whatIsKnown(day, minute).prices], [[], [day.prices[0]]]);
  for (const minute of [undefined, null, NaN]) assert.deepEqual([whatIsKnown(day, minute).quarters, whatIsKnown(day, minute).grid.demand], [[], []]);
  assert.equal(whatIsKnown(day, 1e9).quarters.length, 96);
});

// --- Ruining the future ---

test('ruining the rest of the day changes nothing that is known before', () => {
  for (const count of LENGTHS) {
    const day = strange(count, count);
    for (let minute = 0; minute < minutesIn(day); minute += 7) {
      const ruined = ruinAfter(day, minute, minute);
      for (const when of [0, Math.floor(minute / 2), minute - 1, minute]) assert.deepEqual(whatIsKnown(ruined, when), whatIsKnown(day, when));
      assert.notDeepEqual(whatIsKnown(ruined, minute + 60), whatIsKnown(day, minute + 60)); // so it really was ruined
    }
  }
});

test('ruining the rest of the day changes nothing in a game before', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const day = strange(seed, LENGTHS[seed % 3]);
    const minute = opensAt(day) + ((seed * 137) % 1070);
    const ruined = ruinAfter(day, minute, seed);
    const game = playUntil(day, minute, seed);
    assert.deepEqual(playUntil(ruined, minute, seed), game);
    // One quarter later they part, unless the day ends first.
    if (minute + 15 < minutesIn(day)) assert.notEqual(advance(game, ruined, 15).fair, advance(game, day, 15).fair);
  }
});

test('skip can not be used to look ahead', () => {
  // The price jumps at 10 AM. At 9:59 AM nothing about a game may tell that it's coming.
  const day = pretend({ prices: steps([3000, 40], [3600, 56]) });
  const [calm, jumps] = [pretend(), day].map((one) => advance(openDesk(one, 3), one, 599 - 360));
  assert.deepEqual(jumps, calm);
  assert.deepEqual([skip(jumps, day).minute, skip(jumps, day).fair], [600, 3600]); // it stops after the jump, never before
});

// --- The date and what the contract pays ---

test('the date is never in what is known, and never in a game, not even after midnight', () => {
  for (const count of LENGTHS) {
    const day = strange(count + 1, count);
    for (const minute of [0, opensAt(day), minutesIn(day)]) checkNoDate(whatIsKnown(day, minute), day);
    checkNoDate(playUntil(day, minutesIn(day), 4), day);
  }
});

test('the date and the payout stay secret until midnight', () => {
  for (const count of LENGTHS) {
    const day = pretend({ quarters: steps([3000, count - 2], [3100, 2]) });
    const end = count * 15;
    for (const minute of [0, 360, end - 1, end - 0.01, NaN, undefined, null]) assert.throws(() => reveal(day, minute), RangeError);
    assert.throws(() => reveal(day), RangeError);
    assert.deepEqual(reveal(day, end), { date: '2025-04-03', pays: Math.round(3000 + 200 / count) });
    const game = openDesk(day, 1);
    const last = advance(game, day, end - 1 - game.minute);
    assert.deepEqual([last.over, 'pays' in last, advance(last, day).pays], [false, false, Math.round(3000 + 200 / count)]);
  }
});

// --- The days when the clocks change ---

test('on the days when the clocks change, every hour comes out in its turn', () => {
  // In spring there's no 2 AM, and in fall 1 AM comes twice. 6 AM is still 18 hours before midnight.
  for (const [count, opens, clock] of [[92, 300, [0, 1, 3, 4, 5, 6]], [96, 360, [0, 1, 2, 3, 4, 5, 6]], [100, 420, [0, 1, 1, 2, 3, 4, 5, 6]]]) {
    const day = strange(9, count);
    assert.deepEqual([minutesIn(day), opensAt(day)], [count * 15, opens]);
    assert.deepEqual([clockOf(day).slice(0, clock.length), clockOf(day).length, clockOf(day).at(-1)], [clock, count / 4, 23]);
    const known = whatIsKnown(day, opens);
    assert.deepEqual([known.clock[known.grid.demand.length], known.quarters.length], [6, opens / 15]);
    assert.equal(whatIsKnown(day, count * 15 - 1).quarters.length, count - 1); // the last one is only out at midnight
  }
});

// --- The real days ---

test('real days keep their secrets too', { skip: noData }, () => {
  const { days } = realDay('index');
  for (const number of [1, 59, 216, days]) { // 59 and 216 are the days when the clocks change
    const day = realDay(number);
    for (let minute = opensAt(day); minute < minutesIn(day); minute += 97) {
      const ruined = ruinAfter(day, minute, minute);
      assert.deepEqual(whatIsKnown(ruined, minute), whatIsKnown(day, minute));
      assert.deepEqual(playUntil(ruined, minute, number), playUntil(day, minute, number));
    }
    checkNoDate(whatIsKnown(day, minutesIn(day)), day);
    checkNoDate(playUntil(day, minutesIn(day), number), day);
  }
  assert.deepEqual([59, 216].map((number) => realDay(number).quarters.length), [92, 100]);
});
