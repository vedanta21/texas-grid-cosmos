// Plays a rule on many hidden days, and sums up how it went.
//
// The date is the seed. So each day always brings the same visitors, to a game you play
// yourself and to the Lab, and two rules can be compared on exactly the same games.

import { inviteVisitors, realAverage, seenBy, TURNS } from './day.js';
import { openMarket, playOut } from './market.js';
import { pricesFrom, RIVALS } from './rules.js';

export const TABLE = ['polaris', 'echo', 'comet']; // the rivals you meet, unless you choose others
export const YOU = 0; // your place among a market's traders. The rivals come after you.

export const seedOf = ({ day }) => Number(day.replaceAll('-', '')); // 2025-04-03 gives 20250403

export const namesAt = (rivals) => ['You', ...rivals.map((rival) => RIVALS[rival].name)];

// What's the same about a day whoever trades it, worked out once
const ready = new WeakMap();
function prepare(day) {
  if (!ready.has(day)) {
    ready.set(day, { visitors: inviteVisitors(day, seedOf(day)), see: seenBy(day), real: realAverage(day) });
  }
  return ready.get(day);
}

// One whole game: your rule against the rivals, who go by their names in RIVALS
export function playDay(day, rule, rivals = TABLE) {
  const { visitors, see, real } = prepare(day);
  const rules = [rule, ...rivals.map((rival) => RIVALS[rival].rule)];
  return playOut(openMarket({ names: namesAt(rivals), visitors, rounds: TURNS }), rules.map(pricesFrom), see, real);
}

// Every trader's profit on every day, in cents: one list for each day, with yours first
export const playYear = (days, rule, rivals = TABLE) =>
  days.map((day) => playDay(day, rule, rivals).traders.map(({ profit }) => profit));

// What a list of profits says.
//
// luck answers "how far off could this average easily be, by luck alone?" Take how much the
// games differ from one another (the standard deviation) and divide by the square root of how
// many there were. That's the standard error, and two of them cover luck about 19 times in 20.
export function sumUp(profits) {
  const games = profits.length;
  const average = profits.reduce((total, profit) => total + profit, 0) / games;
  const spread = Math.sqrt(profits.reduce((total, profit) => total + (profit - average) ** 2, 0) / (games - 1));
  return {
    games,
    average,
    won: profits.filter((profit) => profit > 0).length / games, // the share that made money
    worst: Math.min(...profits),
    best: Math.max(...profits),
    luck: (2 * spread) / Math.sqrt(games),
  };
}

// How much better the first rule did than the second, on the same games. Taking the
// difference day by day cancels the luck that both of them shared.
export const compare = (first, second) => sumUp(first.map((profit, i) => profit - second[i]));
