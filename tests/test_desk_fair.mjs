// The Desk has to be fair: on the practice year's real days, no simple habit may earn money on
// average after costs, and neither may waiting for the crowd to come to you, following a move that way,
// or trading a pattern on the chart. (desk_search.py tries thousands of patterns, on the prices alone.) This
// plays the days through the real order engine, in several threads. To see the numbers, run it alone:
// node --test tests/test_desk_fair.mjs

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { test } from 'node:test';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';

import { clockHabits, deskDays, FOLDER, gainsOn, HABITS, PATTERNS, playHabit, playPatient, playPatientFollower, playSuggestion, profitOf, stoppedOut, summary } from './desk_habits.mjs';

const skip = !existsSync(new URL('index.json', FOLDER)); // the days are exported, not part of the repo
const PARTS = Math.min(8, Math.max(1, availableParallelism() - 2));
const WAYS = [null, 1, 1.25, 1.5]; // how far from the fair price to wait, in halves of the gap. null is at the best price.

const FOLLOWERS = {
  'after a move of 3% in an hour': {},
  'after a rise of 3% in an hour': { only: 1 },
  'after a fall of 3% in an hour': { only: -1 },
  'after every move of 15 minutes': { quarters: 1, size: 0 },
};

// Every thread plays its own share of the days, and gives back one result for each.
const play = (habits) => (days) => days.map((day) => Object.fromEntries(Object.entries(habits).map(([name, wish]) => [name, profitOf(playHabit(day, wish))])));
const JOBS = {
  habits: play(HABITS),
  patterns: play(PATTERNS),
  suggestion: (days) => days.map((day) => ['buy', 'sell'].map((side) => {
    const game = playSuggestion(day, side);
    const last = game.fills.at(-1);
    return { side, profit: profitOf(game), fees: game.fees, end: last.role ?? 'midnight', given: last.role ? -gainsOn(day, game).at(-1).gain : 0 };
  })),
  followers: (days) => days.map((day) => Object.fromEntries(Object.entries(FOLLOWERS).map(([name, way]) => [name, profitOf(playPatientFollower(day, way))]))),
  stops: (days) => days.flatMap(stoppedOut),
  patience: (days) => days.filter(({ number }) => number % 4 === 0).map((day) => WAYS.map((far) => {
    const gains = gainsOn(day, playPatient(day, { far }));
    const total = (value) => gains.reduce((sum, { size, gain }) => sum + size * value(gain), 0);
    return { contracts: total(() => 1), gained: total((gain) => gain), fees: total(() => day.terms.fee), most: Math.max(0, ...gains.map(({ gain }) => gain / day.terms.fee)) };
  })),
};

const everyDay = async (job) => (await Promise.all(Array.from({ length: PARTS }, (_, part) => new Promise((resolve, reject) => {
  new Worker(new URL(import.meta.url), { workerData: { job, part } }).once('message', resolve).once('error', reject);
})))).flat();

if (isMainThread) {
  test('no simple habit earns money on average after costs', { skip }, async (t) => {
    const played = await everyDay('habits');
    for (const name of Object.keys(HABITS)) {
      const { days, mean, luck, won, worst } = summary(played.map((results) => results[name]));
      t.diagnostic(`${name.padEnd(24)} ${mean.toFixed(0).padStart(6)} a day, luck ${luck.toFixed(0)}, won ${Math.round(won * 100)}%, worst ${worst.toFixed(0)}, ${days} days`);
      assert.ok(days > 350 && mean < 0, `${name} earns ${mean.toFixed(0)} a day`);
    }
  });

  test('trading a pattern on the chart earns no more than luck', { skip }, async (t) => {
    const played = await everyDay('patterns');
    for (const name of Object.keys(PATTERNS)) {
      const profits = played.map((results) => results[name]);
      const { days, mean, luck, worst } = summary(profits);
      t.diagnostic(`${name.padEnd(24)} ${mean.toFixed(0).padStart(6)} a day, luck ${luck.toFixed(0)}, worst ${worst.toFixed(0)}, traded on ${profits.filter(Boolean).length} of ${days} days`);
      assert.ok(days > 350 && mean <= luck, `${name} earns ${mean.toFixed(0)} a day, and luck explains ${luck.toFixed(0)}`);
    }
  });

  test("the ticket's own suggestion earns no more than luck", { skip }, async (t) => {
    const played = (await everyDay('suggestion')).flat();
    const mean = (numbers) => numbers.reduce((sum, number) => sum + number, 0) / numbers.length;
    for (const side of ['buy', 'sell']) {
      const result = summary(played.filter((trade) => trade.side === side).map(({ profit }) => profit));
      t.diagnostic(`${side}: ${result.mean.toFixed(0)} a day, luck ${result.luck.toFixed(0)}, won ${Math.round(100 * result.won)}%, worst ${result.worst.toFixed(0)}`);
      assert.ok(result.days > 350 && result.mean <= result.luck, `${side} earns ${result.mean.toFixed(0)} a day`);
    }
    // Both ways together, the price's own moves cancel out. So what's left is what trading takes.
    const both = summary(played.map(({ profit }) => profit));
    t.diagnostic(`both: ${both.mean.toFixed(0)} a day, luck ${both.luck.toFixed(0)}, ${mean(played.map(({ fees }) => fees)).toFixed(0)} of it fees`);
    for (const end of ['loss', 'take']) {
      const some = played.filter((trade) => trade.end === end);
      t.diagnostic(`${end}: ${Math.round((100 * some.length) / played.length)}% of trades, closed ${mean(some.map(({ given }) => given)).toFixed(0)} worse than the fair price`);
    }
  });

  test('no hour of the day is worth more than luck', { skip }, () => {
    const days = deskDays().map(clockHabits);
    for (const name of Object.keys(days[0])) {
      const { mean, luck } = summary(days.map((results) => results[name]));
      assert.ok(mean <= luck, `${name} earns ${mean.toFixed(0)} a day, and luck explains ${luck.toFixed(0)}`);
    }
  });

  // A round trip with patient orders costs very little. So if a move said anything about the next hour,
  // this is who would earn money on it.
  test('following a move with patient orders earns no more than luck', { skip }, async (t) => {
    const played = await everyDay('followers');
    for (const name of Object.keys(FOLLOWERS)) {
      const { days, mean, luck, won, worst } = summary(played.map((results) => results[name]));
      t.diagnostic(`${name.padEnd(32)} ${mean.toFixed(0).padStart(5)} a day, luck ${luck.toFixed(0)}, won ${Math.round(won * 100)}%, worst ${worst.toFixed(0)}, ${days} days`);
      assert.ok(days > 350 && mean <= luck, `following ${name} earns ${mean.toFixed(0)} a day, and luck explains ${luck.toFixed(0)}`);
    }
  });

  test("the ticket's planned loss is what a stop-loss really costs on average", { skip }, async (t) => {
    const all = await everyDay('stops');
    for (const side of ['buy', 'sell']) {
      const stops = all.filter((stop) => stop.side === side);
      const [planned, lost] = ['planned', 'lost'].map((name) => stops.reduce((sum, stop) => sum + stop[name], 0) / stops.length);
      const over = stops.filter((stop) => stop.lost > stop.planned).length / stops.length;
      t.diagnostic(`${side}: ${stops.length} stopped out, planned $${planned.toFixed(0)} and lost $${lost.toFixed(0)} on average, ${Math.round(over * 100)}% lost more than planned`);
      assert.ok(stops.length > 500 && Math.abs(lost / planned - 1) < 0.15, `planned ${planned.toFixed(0)}, lost ${lost.toFixed(0)}`);
    }
  });

  // Whoever waits gets part of the gap instead of paying it. That may earn back some of the fee,
  // but no contract may ever gain more than it costs.
  test('waiting patiently on both sides never earns more than its fees', { skip }, async (t) => {
    const played = await everyDay('patience');
    assert.ok(played.length > 85);
    WAYS.forEach((far, i) => {
      const total = (name) => played.reduce((sum, ways) => sum + ways[i][name], 0);
      const contracts = total('contracts');
      const most = Math.max(...played.map((ways) => ways[i].most));
      t.diagnostic(`waiting ${far === null ? 'at the best price' : `${far} half gaps away`}: ${(contracts / played.length).toFixed(0)} contracts a day, each ${(total('gained') / contracts).toFixed(2)} better than fair, for ${(total('fees') / contracts).toFixed(2)} in fees`);
      assert.ok(contracts > 500 && most <= 1, `one contract gained ${most.toFixed(2)} times its fee`);
    });
  });
} else {
  parentPort.postMessage(JOBS[workerData.job](deskDays().filter((_, i) => i % PARTS === workerData.part)));
}
