// Checks how rules are played over many days, how your style is measured, and the background
// worker's jobs. Run with: node --test "tests/*.mjs"

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { seededRandom } from '../site/js/random.js';
import { hoursOver, openDay, realAverage, seenBy, TURNS } from '../site/market/day.js';
import { playOut } from '../site/market/market.js';
import { LEANS, pricesFrom, RIVALS, STARTS } from '../site/market/rules.js';
import { bestChange, contractsBefore, GAPS, measureStyle, oneChange } from '../site/market/style.js';
import { compare, playDay, playYear, seedOf, sumUp, TABLE, YOU } from '../site/market/year.js';

// Pretend days: the auction is off by some amount, and the four ways of guessing disagree.
function pretendDays(count, seed = 1) {
  const random = seededRandom(seed);
  return Array.from({ length: count }, (_, i) => {
    const middle = 20 + random() * 40;
    const near = (shift, reach) => Array.from({ length: 24 }, () => middle + shift + (random() - 0.5) * reach);
    const wide = 5 + random() * 10;
    return {
      day: new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10), zone: 'LZ_WEST',
      auction: near(0, 20), real: near((random() - 0.5) * 16, 30), polaris: near(5, 20), yesterday: near(-9, 30),
      low: Array.from({ length: 8 }, (_, turn) => middle - wide * (1 - turn / 9)),
      high: Array.from({ length: 8 }, (_, turn) => middle + wide * (1 - turn / 9)),
    };
  });
}
const DAYS = pretendDays(60);
const RULE = { start: 'auction', gap: 0.22, narrow: true, lean: 'little', storm: 'same' };

test('the average, the share won, the worst and the luck, by hand', () => {
  // Four games: +$4, -$2, +$1 and +$1. The average is $1. The squared distances from it are
  // 9, 9, 0 and 0, which add up to 18. 18 / 3 is 6, and its square root is 2.449. Divide by
  // the square root of 4 games: 1.2247. Twice that is $2.45.
  const { games, average, won, worst, best, luck } = sumUp([400, -200, 100, 100]);
  assert.deepEqual({ games, average, won, worst, best }, { games: 4, average: 100, won: 0.75, worst: -200, best: 400 });
  assert.equal(luck.toFixed(2), '244.95');
  // On the same days, the first rule made $1, $3 and $2 more: $2 on average.
  assert.equal(compare([300, 100, 200], [200, -200, 0]).average, 200);
});

test('a day is always the same game, in the Lab and in a game you play yourself', () => {
  const day = DAYS[8];
  assert.equal(seedOf(day), 20250109);
  const inTheLab = playDay(day, RULE);
  const byHand = playOut(
    openDay(day, seedOf(day), ['You', 'Polaris', 'Echo', 'Comet']),
    [RULE, ...TABLE.map((rival) => RIVALS[rival].rule)].map(pricesFrom), seenBy(day), realAverage(day),
  );
  assert.deepEqual(inTheLab, byHand);
  assert.deepEqual(playDay(day, RULE), inTheLab);
  assert.deepEqual(playYear(DAYS, RULE)[8], inTheLab.traders.map(({ profit }) => profit));
});

test('one game is enough to measure a style', () => {
  let [right, tried] = [0, 0];
  for (const start of Object.keys(STARTS)) {
    for (const lean of Object.keys(LEANS)) {
      for (const narrow of [true, false]) {
        for (const gap of [0.06, 0.12, 0.22, 0.4]) {
          for (const day of DAYS.slice(0, 3)) {
            const rule = { start, gap, narrow, lean, storm: 'same' };
            const game = playDay(day, rule);
            const measured = measureStyle(game, day);
            tried++;
            // A lean can't show in a game where you never held anything when a turn began.
            const held = Array.from({ length: TURNS }, (_, i) => contractsBefore(game, i + 1)).some((contracts) => contracts !== 0);
            if (!held) measured.lean = lean;
            right += Object.keys(rule).every((part) => measured[part] === rule[part]);
          }
        }
      }
    }
  }
  assert.ok(right / tried > 0.95, `${right} of ${tried}`);
});

test('measuring a style never looks at a later price', () => {
  const day = DAYS[3];
  const game = playDay(day, RULE);
  for (const turn of [0, 3, 7]) {
    // Judge only the first turns, with every price after them ruined.
    const begun = { ...game, prices: game.prices.slice(0, turn + 1) };
    const ruined = { ...day, real: day.real.map((price, hour) => (hour < hoursOver(day, turn) ? price : 9e5)) };
    assert.deepEqual(measureStyle(begun, ruined), measureStyle(begun, day));
  }
});

test('every change to a rule touches one part and stays inside the choices', () => {
  for (const gap of GAPS) {
    for (const start of Object.keys(STARTS)) {
      for (const lean of Object.keys(LEANS)) {
        const rule = { start, gap, narrow: false, lean, storm: 'double' };
        for (const { part, rule: other } of oneChange(rule)) {
          assert.deepEqual(Object.keys(rule).filter((name) => rule[name] !== other[name]), [part]);
          assert.ok(GAPS.includes(other.gap) && other.lean in LEANS && other.start in STARTS);
        }
      }
    }
  }
});

test('the best change is really the best, and only counts when it beats luck', () => {
  const rule = { ...RULE, gap: 0.05, lean: 'none' };
  const yours = (one) => playYear(DAYS, one).map((profits) => profits[YOU]);
  const { before, change } = bestChange(DAYS, rule);
  assert.deepEqual(before, sumUp(yours(rule)));
  assert.ok(change, 'such a tight gap should have something to improve');
  assert.ok(change.more.average > change.more.luck);
  for (const { rule: other } of oneChange(rule)) {
    const { average, luck } = compare(yours(other), yours(rule));
    assert.ok(average <= change.more.average || average <= luck);
  }
  assert.equal(bestChange(DAYS, { ...RULE, gap: 0.8, storm: 'out' }).before.games, 60);
});

test('the background worker answers like the page would', async () => {
  // A stand-in for the browser's worker, which only passes messages along
  const listeners = [];
  const answers = [];
  globalThis.self = { addEventListener: (_, listen) => listeners.push(listen), postMessage: (message) => answers.push(message) };
  await import('../site/market/worker.js');
  const say = (data) => listeners.forEach((listen) => listen({ data: structuredClone(data) }));
  say({ set: 1, days: DAYS });
  say({ id: 7, job: 'play', set: 1, rules: [RULE, RIVALS.saturn.rule] });
  say({ id: 8, job: 'play', set: 1, rules: [RULE], first: 10, last: 20, rivals: ['saturn'] });
  say({ id: 9, job: 'improve', set: 1, rule: { ...RULE, gap: 0.05 } });
  say({ id: 10, job: 'play', set: 99, rules: [RULE] });
  assert.deepEqual(answers[0], { id: 7, answer: [playYear(DAYS, RULE), playYear(DAYS, RIVALS.saturn.rule)] });
  assert.deepEqual(answers[1], { id: 8, answer: [playYear(DAYS.slice(10, 20), RULE, ['saturn'])] });
  assert.deepEqual(answers[2].answer, bestChange(DAYS, { ...RULE, gap: 0.05 }));
  assert.equal(answers[3].id, 10);
  assert.ok(answers[3].problem); // a bad job gets an answer too, so nothing waits forever
  delete globalThis.self;
});
