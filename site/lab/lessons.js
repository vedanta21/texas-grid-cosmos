// The two lessons built into the Lab. Both work on results from the practice year, and
// never on the sealed one. results is a list of { rule, profits }.

import { seededRandom } from '../js/random.js';
import { sumUp } from '../market/year.js';
import { EVERY_RULE } from './practice.js';

// --- 1. Winning often isn't the same as making money ---

// Of all the rules that lose by more than luck explains, the one that makes money most often.
// Null if none of those makes money in more than half its games.
export function winsOftenButLoses(results) {
  let found = null;
  for (const { rule, profits } of results) {
    const score = sumUp(profits);
    if (score.won <= 0.5 || score.average >= -score.luck) continue;
    if (!found || score.won > found.score.won) found = { rule, profits, score };
  }
  return found;
}

// How many winning games there were, and how few of the worst days cost more than all of
// them made together
export function whyItLoses(profits) {
  const wins = profits.filter((profit) => profit > 0);
  let left = wins.reduce((total, profit) => total + profit, 0);
  let worstDays = 0;
  for (const profit of [...profits].sort((a, b) => a - b)) {
    if (left < 0 || profit >= 0) break;
    left += profit;
    worstDays++;
  }
  return { winners: wins.length, worstDays };
}

// --- 2. The best of many is partly the luckiest ---

export const RANDOM_RULES = 200;
const SEED = 1; // the first one, so nobody can say it was picked for a good story

// Draw rules like cards from a deck that holds every possible one. The same seed always
// draws the same ones.
export function drawRules(count = RANDOM_RULES, seed = SEED) {
  const random = seededRandom(seed);
  const deck = [...EVERY_RULE];
  return Array.from({ length: count }, () => deck.splice(Math.floor(random() * deck.length), 1)[0]);
}

// For each month, the rule with the best average on that month's days. there is its score in
// that month, and rest is its score on every other day of the year. The year starts in the
// last week of December, so December's days come from both of its ends.
export function bestOfEachMonth(days, results) {
  const monthOf = ({ day }) => day.slice(5, 7);
  return [...new Set(days.map(monthOf))].sort().map((month) => {
    const inside = days.map((day) => monthOf(day) === month);
    let best = null;
    for (const { rule, profits } of results) {
      const there = sumUp(profits.filter((_, i) => inside[i]));
      if (!best || there.average > best.there.average) best = { rule, profits, there };
    }
    return { month, rule: best.rule, there: best.there, rest: sumUp(best.profits.filter((_, i) => !inside[i])) };
  });
}
