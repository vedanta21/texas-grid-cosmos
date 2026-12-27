// Tests for the sentence about a big move: it uses nothing from later, the reason points the way the
// price went, and it says so when nothing explains the move. Run with: node --test "tests/*.mjs"

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { isFar, openDesk, skip } from '../site/desk/engine.js';
import { minutesIn, opensAt, QUARTER, whatIsKnown } from '../site/desk/known.js';
import { explain, standsOut } from '../site/desk/moves.js';
import { moveText } from '../site/desk/words.js';
import { flat, pretend, ruinAfter, steps, strange } from './pretend_desk.mjs';

const FOLDER = new URL('../site/data/desk/', import.meta.url);
const noData = !existsSync(new URL('index.json', FOLDER)); // the days are exported, not part of the repo
const realDay = (number) => JSON.parse(readFileSync(new URL(`${number}.json`, FOLDER), 'utf8'));
const LENGTHS = [92, 96, 100]; // quarters in a day: the clocks go forward, an ordinary day, the clocks go back

const strangeDays = Array.from({ length: 90 }, (_, seed) => strange(seed, LENGTHS[seed % 3]));
// 59 and 216 are the days when the clocks change.
const realDays = () => [59, 216, ...Array.from({ length: 60 }, (_, i) => 1 + i * 6)].map(realDay);

const quartersOf = (day) => Array.from({ length: (minutesIn(day) - opensAt(day)) / QUARTER }, (_, i) => opensAt(day) + i * QUARTER);
const sentence = (known) => moveText(explain(known), known.clock);

// The sentence at 10 AM on a pretend day whose price goes up or down $3 right then
const atTen = (changes, to = 3300) => sentence(whatIsKnown(pretend({ prices: steps([3000, 40], [to, 56]), ...changes }), 600));

// --- Nothing from later ---

function checkRuined(day) {
  let explained = 0;
  for (const minute of quartersOf(day)) {
    const [known, ruined] = [day, ruinAfter(day, minute, minute)].map((one) => whatIsKnown(one, minute));
    assert.deepEqual(explain(ruined), explain(known));
    assert.equal(standsOut(ruined), standsOut(known));
    if (explain(known)) explained += 1;
  }
  return explained;
}

test('ruining the rest of the day never changes an explanation', () => {
  const explained = strangeDays.map(checkRuined).reduce((sum, count) => sum + count, 0);
  assert.ok(explained > 1000, `only ${explained} explanations`);
});

test('ruining the rest of a real day never changes an explanation', { skip: noData }, () => {
  const explained = realDays().map(checkRuined).reduce((sum, count) => sum + count, 0);
  assert.ok(explained > 1000, `only ${explained} explanations`);
});

// --- The reason ---

function checkReasons(day) {
  const found = { turn: 0, miss: 0, unclear: 0 };
  const { usual } = day.terms;
  for (const minute of quartersOf(day)) {
    const known = whatIsKnown(day, minute);
    const move = explain(known);
    if (!move) continue;
    const way = Math.sign(move.change);
    const text = sentence(known);
    assert.match(text, way > 0 ? /^The price rose \$/ : /^The price fell \$/);
    assert.match(text, /^[^.!?]+(\.\d[^.!?]*)*\.$/); // one sentence. The other points are in prices.
    assert.ok(text.split(/\s+/).length <= 30, text);
    assert.equal(/likely because/.test(text), move.why !== null);
    assert.equal(/and nothing known so far says why\.$/.test(text), move.why === null);

    const { why, real, before, auctions } = move;
    if (why === 'turn') assert.ok(way * (real - before) >= 0.05 * usual, text);
    if (why === 'miss') assert.ok(way * (real - auctions) >= 0.25 * usual, text);
    found[why ?? 'unclear'] += 1;
  }
  return found;
}

const total = (days) => days.map(checkReasons).reduce((sum, found) => Object.fromEntries(Object.entries(sum).map(([name, count]) => [name, count + found[name]])));

test('the reason points the way the price went, in one short sentence', () => {
  for (const count of Object.values(total(strangeDays))) assert.ok(count > 10);
});

test('on real days too', { skip: noData }, () => {
  for (const count of Object.values(total(realDays()))) assert.ok(count > 10);
});

test('the sentence gives the numbers behind the reason', () => {
  const high = { quarters: steps([3000, 39], [9000, 57]) }; // the real price of 9:45 to 10 AM, out at 10 AM
  assert.equal(atTen(high), "The price rose $3.00 at 10 AM, likely because power's real-time price was $90, not the auction's $30.");
  assert.equal(atTen({ quarters: steps([3000, 39], [-1000, 57]) }, 2700), "The price fell $3.00 at 10 AM, likely because power's real-time price was \u2212$10, not the auction's $30.");
  assert.equal(atTen({ quarters: steps([1000, 39], [4000, 57]) }), "The price rose $3.00 at 10 AM, likely because power's real-time price went from $10 to $40.");
  assert.match(atTen({ quarters: steps([2920, 39], [3080, 57]) }), /went from \$29\.20 to \$30\.80\.$/); // whole dollars would hide it
});

test('it says so when nothing known explains the move', () => {
  const unclear = 'The price rose $3.00 at 10 AM, and nothing known so far says why.';
  assert.equal(atTen({}), unclear); // the real price did nothing
  assert.equal(atTen({ quarters: steps([3000, 39], [1000, 57]) }), unclear); // it went the other way
  assert.equal(atTen({ quarters: steps([3000, 40], [9000, 56]) }), unclear); // it only came after 10 AM, so nobody knew
});

test('real wind, solar and demand were published the next morning, so they never change the sentence', () => {
  const figures = (at) => ({ demand: flat(at, 24), wind: flat(at, 24), solar: flat(at, 24) });
  for (const changes of [{}, { quarters: steps([3000, 39], [9000, 57]) }, { quarters: steps([1000, 39], [4000, 57]) }]) {
    for (const at of [0, 90000]) assert.equal(atTen({ ...changes, grid: figures(at) }), atTen(changes));
  }
});

test('when the two reasons disagree, the newest change wins in a jump, and nothing does in a slower move', () => {
  const quarters = steps([0, 39], [2000, 57]); // up a lot, and still far below the auction's $30
  assert.match(atTen({ quarters }), /went from \$0 to \$20\.$/);
  const slow = pretend({ quarters, prices: steps([3000, 39], [3100, 1], [3200, 56]) });
  assert.equal(sentence(whatIsKnown(slow, 600)), 'The price rose $2.00 between 9:30 AM and 10 AM, and nothing known so far says why.');
});

// --- When it says something ---

test('moves count from 6 AM, and times follow the clock on the days it changes', () => {
  for (const [count, clock] of [[92, '11 AM'], [96, '10 AM'], [100, '9 AM']]) {
    const day = pretend({ prices: steps([3000, 40], [3300, count - 40]) });
    assert.equal(sentence(whatIsKnown(day, 600)), `The price rose $3.00 at ${clock}, and nothing known so far says why.`);
    const opens = opensAt(day) / QUARTER;
    const early = pretend({ prices: steps([3000, opens], [3300, count - opens]) }); // a jump right at 6 AM came before you
    for (const minute of quartersOf(early)) assert.deepEqual([explain(whatIsKnown(early, minute)), standsOut(whatIsKnown(early, minute))], [null, false]);
  }
});

test('while time runs, a jump only counts if it is the biggest in 3 hours', () => {
  // Quarter by quarter. A big move is $1.50 here, so the jump at 7:30 AM is too small.
  const jumps = { 30: 140, 32: 200, 36: -300, 40: 250, 47: 299, 49: 200 };
  let at = 3000;
  const prices = Array.from({ length: 96 }, (_, i) => (at += jumps[i] ?? 0));
  const day = pretend({ prices });
  const stands = quartersOf(day).filter((minute) => standsOut(whatIsKnown(day, minute))).map((minute) => minute / QUARTER);
  assert.deepEqual(stands, [32, 36]);
  // The same $2.00 as at quarter 49 is news again once that one is more than 3 hours (12 quarters) old.
  const again = (quarter) => standsOut(whatIsKnown(pretend({ prices: prices.map((price, i) => price + (i >= quarter ? 200 : 0)) }), quarter * QUARTER));
  assert.deepEqual([again(61), again(62)], [false, true]);
});

function checkSkips(day) {
  let stops = 0;
  for (let game = openDesk(day, 1); !game.over;) {
    const next = skip(game, day);
    if (!next.over && isFar(game.fair, next.fair, next.terms)) {
      assert.match(sentence(whatIsKnown(day, next.minute)), next.fair > game.fair ? /^The price rose/ : /^The price fell/);
      stops += 1;
    }
    game = next;
  }
  return stops;
}

test('every big move you skip to gets a sentence, and the biggest jump of a day always does', { skip: noData }, () => {
  const days = realDays();
  assert.ok(days.map(checkSkips).reduce((sum, count) => sum + count, 0) > 300);
  for (const day of days) {
    const known = quartersOf(day).slice(1).map((minute) => whatIsKnown(day, minute));
    const jumpOf = ({ prices }) => Math.abs(prices.at(-1) - prices.at(-2));
    const biggest = known.reduce((most, one) => (jumpOf(one) > jumpOf(most) ? one : most));
    assert.equal(standsOut(biggest), isFar(biggest.prices.at(-2), biggest.prices.at(-1), day.terms));
  }
});
