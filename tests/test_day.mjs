// Checks what a trader can know during a hidden day, the rules that set prices, and the rivals.
// Run with: node --test "tests/*.mjs"
//
// Prices from the data files are in dollars. Money in the market is in whole cents.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { seededRandom } from '../site/js/random.js';
import {
  averageWith, clockOf, expected, hoursOver, inviteVisitors, openDay, realAverage, seenBy, TURNS, VISITORS, whatIsKnown,
} from '../site/market/day.js';
import { addUpEveryone, HIGHEST, LIMIT, LOWEST, playOut } from '../site/market/market.js';
import { LEANS, pricesFrom, RIVALS, STARTS, STORMS } from '../site/market/rules.js';

const flat = (price, hours = 24) => Array(hours).fill(price);

// A pretend day. The auction says $20 for every hour, unless a test says otherwise.
const pretend = (changes = {}) => ({
  day: '2025-04-03', zone: 'LZ_WEST', auction: flat(20), real: flat(30), polaris: flat(24), yesterday: flat(12),
  low: [10, 11, 12, 13, 14, 15, 16, 17], high: [30, 29, 28, 27, 26, 25, 24, 23], ...changes,
});

const every = (parts) =>
  Object.entries(parts).reduce((all, [name, values]) => all.flatMap((one) => values.map((value) => ({ ...one, [name]: value }))), [{}]);
const EVERY_RULE = every({
  start: Object.keys(STARTS), gap: [0.05, 0.2, 0.6], narrow: [true, false], lean: Object.keys(LEANS), storm: Object.keys(STORMS),
});

// A pretend day full of noise, for tests that try many
function noisy(seed, hours = 24) {
  const random = seededRandom(seed);
  const near = (middle, reach) => Array.from({ length: hours }, () => Math.round((middle + (random() - 0.5) * reach) * 100) / 100);
  const middle = random() < 0.1 ? 150 : random() * 60 - 5;
  const wide = 2 + random() * 40;
  const ends = Array.from({ length: 8 }, (_, turn) => wide * (1 - turn / 9));
  const clock = hours === 24 ? {} : { clock: hours === 23 ? [0, 1, ...flat(0, 21).map((_, i) => i + 3)] : [0, 1, ...flat(0, 23).map((_, i) => i + 1)] };
  return {
    day: '2025-04-03', zone: 'LZ_WEST', ...clock,
    auction: near(middle, 40), real: near(middle, 120), polaris: near(middle, 60), yesterday: near(middle, 90),
    low: ends.map((end) => middle - end), high: ends.map((end) => middle + end),
  };
}

test('at every turn, only the hours that are over are known', () => {
  const day = pretend({ real: Array.from({ length: 24 }, (_, hour) => hour) });
  assert.deepEqual(whatIsKnown(day, 0).finished, []);
  assert.deepEqual(whatIsKnown(day, 0).newest, []);
  assert.deepEqual(whatIsKnown(day, 1).finished, [0, 1, 2]);
  assert.deepEqual(whatIsKnown(day, 7).finished, day.real.slice(0, 21));
  assert.deepEqual(whatIsKnown(day, 7).newest, [18, 19, 20]);
  assert.deepEqual([whatIsKnown(day, 3).low, whatIsKnown(day, 3).high, whatIsKnown(day, 3).firstWidth], [13, 27, 20]);
  // The short spread game has 4 turns of 6 hours, and reads the range at the same moments.
  assert.deepEqual(whatIsKnown(day, 1, 4).finished, [0, 1, 2, 3, 4, 5]);
  assert.deepEqual([whatIsKnown(day, 3, 4).low, whatIsKnown(day, 3, 4).high], [16, 24]);
});

test('no peeking: changing later prices changes no price that a rule or a rival has already quoted', () => {
  const rules = [...EVERY_RULE, ...Object.values(RIVALS).map(({ rule }) => rule)];
  let compared = 0;
  for (const [seed, hours] of [[1, 24], [2, 24], [3, 23], [4, 25], [5, 24]]) {
    const day = noisy(seed, hours);
    for (const turns of [8, 4]) {
      for (let turn = 0; turn < turns; turn++) {
        const over = hoursOver(day, turn, turns);
        const changed = { ...day, real: day.real.map((price, hour) => (hour < over ? price : price * -7 + 5000)) };
        assert.notDeepEqual(changed.real, day.real);
        for (let earlier = 0; earlier <= turn; earlier++) {
          const [honest, now] = [day, changed].map((one) => ({ ...whatIsKnown(one, earlier, turns), contracts: 3 }));
          assert.deepEqual(now, honest);
          for (const rule of rules) {
            assert.deepEqual(pricesFrom(rule)(now), pricesFrom(rule)(honest));
            compared++;
          }
        }
      }
    }
  }
  assert.ok(compared > 50000, `compared ${compared}`);
});

test('a whole game quotes the same prices up to the turn where later prices were changed', () => {
  const rivals = Object.values(RIVALS).map(({ rule }) => pricesFrom(rule));
  for (let seed = 1; seed <= 30; seed++) {
    const day = noisy(seed);
    // The better informed do know the end, so give both games the same visitors.
    const market = openDay(day, seed, Object.keys(RIVALS));
    const honest = playOut(market, rivals, seenBy(day), realAverage(day));
    for (let turn = 0; turn < TURNS; turn++) {
      const changed = { ...day, real: day.real.map((price, hour) => (hour < turn * 3 ? price : 900 - price)) };
      const now = playOut(market, rivals, seenBy(changed), realAverage(changed));
      assert.deepEqual(now.prices.slice(0, turn + 1), honest.prices.slice(0, turn + 1));
      const seen = VISITORS * (turn + 1);
      assert.deepEqual(now.visits.slice(0, seen), honest.visits.slice(0, seen));
    }
  }
});

test('the four starting points, by hand', () => {
  // The first turn is over. Its 3 hours cost $32 each, where the auction had said $20.
  const day = pretend({ real: [...flat(32, 3), ...flat(99, 21)] });
  const known = { ...whatIsKnown(day, 1), contracts: 0 };
  const guess = (start) => averageWith(known, STARTS[start](known));
  assert.equal(guess('auction'), (3 * 32 + 21 * 20) / 24);
  assert.equal(guess('polaris'), (3 * 32 + 21 * 24) / 24);
  assert.equal(guess('yesterday'), (3 * 32 + 21 * 12) / 24);
  assert.equal(guess('newest'), 32); // $12 above the auction so far, so $12 above it from here on
  assert.equal(expected(known), guess('auction'));
  // Before any price is in, there's nothing new to chase.
  const before = whatIsKnown(day, 0);
  assert.equal(averageWith(before, STARTS.newest(before)), 20);
});

test('the gap, the lean and a stormy day, by hand', () => {
  const day = pretend(); // about $20, so a 20% gap is $4
  const rule = { start: 'auction', gap: 0.2, narrow: false, lean: 'none', storm: 'same' };
  const quote = (changes, turn = 0, contracts = 0, one = day) => pricesFrom({ ...rule, ...changes })({ ...whatIsKnown(one, turn), contracts });
  assert.deepEqual(quote({}), { buy: 1800, sell: 2200 });
  // Holding 4 contracts and leaning a lot: 4 x 15% of the $4 gap is $2.40 lower.
  assert.deepEqual(quote({ lean: 'lot' }, 0, 4), { buy: 1560, sell: 1960 });
  assert.deepEqual(quote({ lean: 'lot' }, 0, -4), { buy: 2040, sell: 2440 });
  // Later in the day the range is $10 wide, and it was $20 at first, so the gap halves.
  const calm = pretend({ real: flat(20) });
  assert.deepEqual(quote({ narrow: true }, 5, 0, calm), { buy: 1900, sell: 2100 });
  assert.deepEqual(quote({}, 5, 0, calm), { buy: 1800, sell: 2200 });
  // One $116 hour makes it a stormy day. Now the average is $24, and 20% of it is $4.80.
  const stormy = pretend({ auction: [116, ...flat(20, 23)] });
  assert.deepEqual(quote({}, 0, 0, stormy), { buy: 2160, sell: 2640 });
  assert.deepEqual(quote({ storm: 'double' }, 0, 0, stormy), { buy: 1920, sell: 2880 });
  assert.deepEqual(quote({ storm: 'out' }, 0, 0, stormy), { buy: LOWEST, sell: HIGHEST });
  assert.deepEqual(quote({ storm: 'out' }), { buy: 1800, sell: 2200 });
});

test('prices near or below zero still work', () => {
  const rule = { start: 'auction', gap: 0.2, narrow: false, lean: 'little', storm: 'same' };
  const quote = (price) => pricesFrom(rule)({ ...whatIsKnown(pretend({ auction: flat(price) }), 0), contracts: 0 });
  assert.deepEqual(quote(-20), { buy: -2200, sell: -1800 });
  assert.deepEqual(quote(0), { buy: -100, sell: 100 }); // sized as if power cost $10
  // The gap between two zones can be near zero while power itself costs $50.
  const spread = pretend({ auction: flat(-2), size: 50, peak: 60 });
  assert.deepEqual(pricesFrom(rule)({ ...whatIsKnown(spread, 0), contracts: 0 }), { buy: -700, sell: 300 });
  assert.equal(whatIsKnown(spread, 0).stormy, false);
  assert.equal(whatIsKnown({ ...spread, peak: 100 }, 0).stormy, true);
});

test('what a contract pays is the average in whole cents, over 23, 24 or 25 hours', () => {
  assert.equal(realAverage(pretend({ real: flat(30.1) })), 3010);
  assert.equal(realAverage(pretend({ real: [...flat(10, 12), ...flat(20, 12)] })), 1500);
  assert.equal(realAverage(pretend({ real: flat(-4.25) })), -425);
  const short = noisy(3, 23);
  const long = noisy(4, 25);
  assert.equal(realAverage(short), Math.round(short.real.reduce((sum, price) => sum + Math.round(price * 100), 0) / 23));
  // In spring the first turn has only 2 hours. In fall it has 4.
  assert.deepEqual([1, 2, 7].map((turn) => hoursOver(short, turn)), [2, 5, 20]);
  assert.deepEqual([1, 2, 7].map((turn) => hoursOver(long, turn)), [4, 7, 22]);
  assert.deepEqual([hoursOver(short, 8), hoursOver(long, 8), clockOf(pretend()).length], [23, 25, 24]);
});

test('the same day and seed bring the same visitors, whatever anyone quotes', () => {
  const day = noisy(7);
  assert.deepEqual(inviteVisitors(day, 5), inviteVisitors(day, 5));
  assert.notDeepEqual(inviteVisitors(day, 5), inviteVisitors(day, 6));
  assert.equal(inviteVisitors(day, 5).length, TURNS * VISITORS);
  assert.equal(inviteVisitors(day, 5, 4).length, 4 * VISITORS);
  const play = (seed) => {
    const names = Object.keys(RIVALS);
    return playOut(openDay(day, seed, names), names.map((name) => pricesFrom(RIVALS[name].rule)), seenBy(day), realAverage(day));
  };
  assert.deepEqual(play(5), play(5));
});

test('about 1 visitor in 5 is better informed, and only those are close to the real average', () => {
  const [informed, random] = [[], []];
  for (let seed = 1; seed <= 400; seed++) {
    const day = noisy(seed);
    for (const [i, visitor] of inviteVisitors(day, seed).entries()) {
      const { low, high } = whatIsKnown(day, Math.floor(i / VISITORS));
      const furthest = Math.max(50, (high - low) * 50);
      const off = Math.abs(visitor.value - realAverage(day)) / furthest;
      (visitor.informed ? informed : random).push(off);
    }
  }
  assert.ok(Math.abs(informed.length / (informed.length + random.length) - 0.2) < 0.01);
  assert.ok(Math.max(...informed) <= 0.16);
  assert.ok(random.filter((off) => off > 0.5).length > random.length / 2);
});

test('money balances and nobody passes the limit, in 5,000 pretend games with every kind of rule', () => {
  const rivals = Object.values(RIVALS).map(({ rule }) => rule);
  const seen = { trades: 0, none: 0, full: 0, belowZero: 0, stormy: 0, hours: new Set() };
  for (let seed = 1; seed <= 5000; seed++) {
    const hours = [24, 23, 25][seed % 7 === 0 ? 1 : seed % 11 === 0 ? 2 : 0];
    const day = noisy(seed, hours);
    const rules = [EVERY_RULE[seed % EVERY_RULE.length], ...rivals.slice(0, seed % 4)];
    const market = playOut(openDay(day, seed, rules.map((_, i) => `${i}`)), rules.map(pricesFrom), seenBy(day), realAverage(day));
    const everyone = addUpEveryone(market);
    for (const amount of Object.values(everyone)) assert.equal(amount, 0);
    let [cash, contracts] = [rules.map(() => 0), rules.map(() => 0)];
    for (const { trader, side, price } of market.visits) {
      if (trader === null) continue;
      cash[trader] -= side * price;
      contracts[trader] += side;
      assert.ok(Math.abs(contracts[trader]) <= LIMIT);
    }
    market.traders.forEach((trader, i) => {
      assert.equal(trader.cash, cash[i]);
      assert.equal(trader.contracts, contracts[i]);
      assert.equal(trader.profit, cash[i] + contracts[i] * realAverage(day));
    });
    const trades = market.visits.filter(({ trader }) => trader !== null).length;
    seen.trades += trades;
    seen.none += trades === 0;
    seen.full += market.visits.some(({ full }) => full.length > 0);
    seen.belowZero += realAverage(day) < 0;
    seen.stormy += whatIsKnown(day, 0).stormy;
    seen.hours.add(hours);
  }
  // The unusual cases really came up.
  assert.ok(seen.trades > 100000 && seen.none > 20 && seen.full > 500 && seen.belowZero > 200 && seen.stormy > 200, JSON.stringify(seen));
  assert.equal(seen.hours.size, 3);
});

// --- The real days ---

const file = new URL('../site/data/play.json', import.meta.url);

test('on the real practice days, each rival earns its line about itself', { skip: !existsSync(file) }, () => {
  const { days } = JSON.parse(readFileSync(file, 'utf8'));
  const average = (numbers) => numbers.reduce((sum, number) => sum + number, 0) / numbers.length;
  const quotes = (name) => days.map((day) => Array.from({ length: TURNS }, (_, turn) => {
    const known = { ...whatIsKnown(day, turn), contracts: 0 };
    const { buy, sell } = pricesFrom(RIVALS[name].rule)(known);
    return { middle: (buy + sell) / 200, width: (sell - buy) / 100, known };
  }));
  const [polaris, echo, comet, saturn] = ['polaris', 'echo', 'comet', 'saturn'].map(quotes);
  days.forEach((day, i) => {
    assert.ok(Math.abs(polaris[i][0].middle - average(day.polaris)) < 0.011);
    assert.ok(Math.abs(echo[i][0].middle - average(day.yesterday)) < 0.011);
  });
  // Comet swings further than Polaris when the newest prices surprise it.
  const swing = (all) => average(all.flatMap((turns) => turns.slice(1).map(({ middle }, i) => Math.abs(middle - turns[i].middle))));
  assert.ok(swing(comet) > 1.5 * swing(polaris), `${swing(comet)} against ${swing(polaris)}`);
  // Saturn's gap is wider than anyone else's at the same table.
  const width = (all) => average(all.flat().map((quote) => quote.width));
  assert.ok(width(saturn) > 1.2 * Math.max(width(polaris), width(echo), width(comet)));
});
