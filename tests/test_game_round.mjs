// A round of the battery game, on a real day: May 6, 2025, in Austin.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { play } from '../site/game/battery.js';
import { advance, canDo, choose, isOver, minutesToGo, openRound, score } from '../site/game/round.js';
import { ticks } from '../site/game/timeline.js';
import { compareLeft, doing, lasting, raceText, shareText, signed, timeAt, verdict } from '../site/game/words.js';

const day = JSON.parse(readFileSync(new URL('storm_day.json', import.meta.url)));
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

test('a choice earns the price that comes out next, and nothing before it does', () => {
  const round = openRound(day);
  choose(round, 'C');
  advance(round, 14.9);
  assert.equal(round.me.profit, 0);
  assert.equal(round.known.prices.length, 0);
  advance(round, 0.2);
  assert.deepEqual(round.known.prices, day.prices.slice(0, 1));
  assert.equal(round.me.profit, -day.prices[0] * 25);
  assert.equal(round.me.level, 17);
});

test('a new choice counts for the turn that is still running', () => {
  const round = openRound(day);
  advance(round, 29);
  choose(round, 'C');
  advance(round, 1);
  assert.equal(round.moves, 'HC');
  assert.equal(round.me.profit, -day.prices[1] * 25);
});

test('the switch frees itself when the battery is full, and when it is empty', () => {
  const round = openRound(day);
  assert.ok(!canDo(round, 'S') && !choose(round, 'S'), 'an empty battery has nothing to sell');
  choose(round, 'C');
  assert.equal(minutesToGo(round), 150);
  advance(round, 150);
  assert.equal(round.me.level, 160);
  assert.equal(round.move, 'H');
  assert.ok(!choose(round, 'C'));
  choose(round, 'S');
  assert.equal(minutesToGo(round), 120);
  advance(round, 500);
  assert.equal(round.me.level, 0);
  assert.equal(round.moves.slice(10, 20), 'SSSSSSSSHH', 'one long step takes its turns one at a time');
});

test('one big step and many small ones give the same day', () => {
  const [big, small] = [openRound(day), openRound(day)];
  for (const round of [big, small]) choose(round, 'C');
  advance(big, 1440);
  while (!isOver(small)) advance(small, 0.7);
  assert.equal(small.moves, big.moves);
  assert.equal(small.moves.length, 96);
  assert.deepEqual(small.me, big.me);
});

test('a round can be put away and taken out again', () => {
  const round = openRound(day);
  choose(round, 'C');
  advance(round, 100);
  const again = openRound(day, { moves: round.moves, minute: round.minute, move: round.move });
  assert.deepEqual(again, round);
  // A clock that runs ahead of its moves would show weather and prices too early.
  assert.ok(openRound(day, { moves: 'CC', minute: 900 }).minute < 45);
  assert.equal(openRound(day, { moves: 'CC', minute: 0 }).minute, 30);
});

test('the score only comes when the day is over', () => {
  const round = openRound(day, { moves: day.moves.polaris.slice(0, 95) });
  assert.throws(() => score(round), RangeError);
  choose(round, day.moves.polaris[95]);
  advance(round, 15);
  const result = score(round);
  assert.equal(result.date, '2025-05-06');
  assert.equal(result.profit, play(day.moves.polaris, day.prices).profit);
  assert.equal(result.share, result.profits.polaris / result.profits.best);
  assert.equal(raceText(result), 'You and Polaris came out even.');
});

test('the words fit the numbers', () => {
  assert.equal(timeAt(0, HOURS), '12:00 AM');
  assert.equal(timeAt(795.6, HOURS), '1:15 PM');
  assert.equal(timeAt(1440, HOURS), 'Midnight');
  assert.equal(timeAt(125, [0, 1, 3]), '3:05 AM', 'the spring day skips 2 AM');
  assert.equal(lasting(60), '1 hour');
  assert.equal(lasting(135), '2 hours 15 minutes');
  assert.equal(signed(123456), '+$1,235');
  assert.equal(signed(-20), '$0');
  assert.equal(compareLeft({ left: [], expected: [1] }), 'No hour is over yet');
  assert.equal(compareLeft({ left: [28000], expected: [40000] }), '12 less than expected');
  assert.equal(compareLeft({ left: [28000], expected: [28400] }), 'as expected');
  assert.equal(verdict({ profit: -5000 }), 'You lost $50.');
  assert.equal(verdict({ profit: -40 }), 'You broke even.');
  // The gap is between the two amounts on screen, or they wouldn't add up.
  assert.equal(raceText({ profit: 1000_49, profits: { polaris: 900_50 } }), 'You beat Polaris by $99.');
  assert.equal(raceText({ profit: -900_50, profits: { polaris: 1000_49 } }), 'Polaris beat you by $1,901.');
  assert.match(shareText({ profit: 5, share: 0.61 }), /61%/);
  assert.match(shareText({ profit: 0, share: null }), /Nobody/);
});

test('near midnight, the game warns about power that will be worth nothing', () => {
  const round = openRound(day);
  choose(round, 'C');
  advance(round, 1200);
  assert.equal(doing(round, null), 'Full. Wait for a high price, then sell.');
  advance(round, 120);
  assert.match(doing(round, null), /^2 hours to midnight/);
});

test('the scale has a few round numbers, whatever the price', () => {
  for (const top of [60, 75.4, 188, 540, 2286, 5400]) {
    const marks = ticks(top);
    assert.ok(marks.length >= 1 && marks.length <= 4, `${top}: ${marks}`);
    assert.ok(marks.at(-1) <= top);
  }
});
