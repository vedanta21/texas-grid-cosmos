// Checks that no single habit always wins, over thousands of games on the real hidden days.
// To see the tables too, run it alone: node --test tests/test_balance.mjs

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { expected, openDay, realAverage, seenBy } from '../site/market/day.js';
import { HIGHEST, LOWEST, playOut } from '../site/market/market.js';
import { pricesFrom, RIVALS } from '../site/market/rules.js';
import { compare, namesAt, seedOf, sumUp, TABLE } from '../site/market/year.js';

const at = (name) => new URL(`../site/data/${name}.json`, import.meta.url);
const loadFile = (name) => JSON.parse(readFileSync(at(name)));
const needs = (name) => ({ skip: !existsSync(at(name)) }); // the days are exported, not part of the repo
const percent = (share) => `${Math.round(100 * share)}%`;
const dollars = (cents) => (cents / 100).toFixed(2);
const mean = (numbers) => numbers.reduce((sum, number) => sum + number, 0) / numbers.length;

const CAREFUL = { start: 'auction', gap: 0.22, narrow: true, lean: 'little', storm: 'same' };
const HABITS = {
  careful: CAREFUL,
  'leans a lot': { ...CAREFUL, lean: 'lot' },
  'never leans': { ...CAREFUL, lean: 'none' },
  'a 4% gap': { ...CAREFUL, gap: 0.04 },
  'a 15% gap': { ...CAREFUL, gap: 0.15 },
  'a 30% gap': { ...CAREFUL, gap: 0.3 },
  'an 80% gap': { ...CAREFUL, gap: 0.8 },
  "starts from Polaris's forecast": { ...CAREFUL, start: 'polaris' },
  "starts from yesterday's prices": { ...CAREFUL, start: 'yesterday' },
  'chases the newest prices': { ...CAREFUL, start: 'newest' },
};
const SITS_OUT = () => ({ buy: LOWEST, sell: HIGHEST }); // prices nobody would ever take

// The prices a game starts with, never touched again: 10% either side of what the auction expects
function untouched() {
  let first;
  return (known) => {
    if (known.turn === 0) {
      const [middle, half] = [expected(known) * 100, known.size * 10];
      first = { buy: Math.round(middle - half), sell: Math.round(middle + half) };
    }
    return first;
  };
}

const VISITORS = [0, 1e8, 2e8]; // added to each day's seed, for 3 different crowds

// Play one habit on every hidden day against the usual rivals: its profits, and its share of
// first places. A tie for first counts as half of one, or a third.
//
// The 3 games on one day share that day's prices, so they aren't 3 separate pieces of luck. That's
// why luck comes from each day's average, over 362 days, and not from all 1,086 games.
function playEveryDay(days, choose) {
  const rules = [choose, ...TABLE.map((id) => pricesFrom(RIVALS[id].rule))];
  const profits = [];
  let firsts = 0;
  for (const day of days) {
    for (const extra of VISITORS) {
      const open = openDay(day, seedOf(day) + extra, namesAt(TABLE));
      const all = playOut(open, rules, seenBy(day), realAverage(day)).traders.map(({ profit }) => profit);
      const best = Math.max(...all);
      if (all[0] === best) firsts += 1 / all.filter((profit) => profit === best).length;
      profits.push(all[0]);
    }
  }
  const daily = days.map((_, i) => mean(profits.slice(i * VISITORS.length, (i + 1) * VISITORS.length)));
  return { daily, first: firsts / profits.length, score: { ...sumUp(profits), luck: sumUp(daily).luck } };
}

test('no habit always wins, and the extremes lose', needs('play'), (t) => {
  const { days } = loadFile('play');
  const chosen = {
    ...Object.fromEntries(Object.entries(HABITS).map(([name, rule]) => [name, pricesFrom(rule)])),
    'never touches the prices': untouched(),
    'sits out': SITS_OUT,
  };
  const results = Object.fromEntries(Object.entries(chosen).map(([name, choose]) => [name, playEveryDay(days, choose)]));
  for (const [name, { first, score }] of Object.entries(results)) {
    t.diagnostic(
      `${name}: first ${percent(first)}, made money ${percent(score.won)}, average ${dollars(score.average)} ` +
        `give or take ${dollars(score.luck)}, worst day ${dollars(score.worst)}, ${score.games} games`,
    );
    assert.ok(score.games >= 1000);
    assert.ok(first > 0 && first < 2 / 3, `${name} came first in ${percent(first)}`);
  }
  // What the game teaches has to be true of it.
  const { careful } = results;
  assert.ok(careful.score.average > careful.score.luck, 'careful play should pay');
  assert.ok(careful.first > 0.45 && careful.first < 0.65, `careful play came first in ${percent(careful.first)}`);
  assert.ok(results['a 4% gap'].score.average < -results['a 4% gap'].score.luck, 'a tiny gap should lose money');
  assert.ok(results['an 80% gap'].first < 0.15, 'a huge gap should win almost no customers');
  for (const name of ['a 4% gap', 'an 80% gap', 'never touches the prices']) {
    const { first, score } = results[name];
    assert.ok(first < careful.first - 0.15 && score.average < careful.score.average, `${name} should trail careful play`);
  }
  for (const start of ["starts from yesterday's prices", 'chases the newest prices']) {
    const { average, luck } = compare(careful.daily, results[start].daily);
    assert.ok(average > luck, `careful play should beat a trader who ${start}`);
  }
  assert.equal(results['sits out'].score.average, 0);
});
