// Turns the way you played into a rule, and looks for one change that would help it.

import { whatIsKnown } from './day.js';
import { LEANS, pricesFrom, STARTS } from './rules.js';
import { compare, playYear, sumUp, TABLE, YOU } from './year.js';

// The gaps a rule can have. Each step is about a fifth wider than the last.
export const GAPS = [0.04, 0.05, 0.06, 0.08, 0.1, 0.12, 0.15, 0.18, 0.22, 0.26, 0.3, 0.35, 0.4, 0.5, 0.6, 0.8];

// The simplest choices come first, because the first one wins a tie. One game can't show
// what you'd do on another kind of day, so a stormy day gets no change of its own.
const POSSIBLE = Object.keys(STARTS).flatMap((start) =>
  [false, true].flatMap((narrow) =>
    Object.keys(LEANS).flatMap((lean) => GAPS.map((gap) => ({ start, gap, narrow, lean, storm: 'same' })))));

// Try every rule on the turns you played. The one whose prices come closest to yours is your
// style. Any one price counts as at most a fifth of the day's price away, so a single odd
// turn can't decide it.
export function measureStyle(market, day, trader = YOU) {
  const turns = market.prices.map((prices, turn) => ({
    yours: prices[trader],
    known: { ...whatIsKnown(day, turn, market.rounds), contracts: contractsBefore(market, turn + 1, trader) },
  }));
  let [closest, least] = [null, Infinity];
  for (const rule of POSSIBLE) {
    const choose = pricesFrom(rule);
    let distance = 0;
    for (const { yours, known } of turns) {
      const its = choose(known);
      const most = known.size * 20; // cents
      distance += Math.min(most, Math.abs(its.buy - yours.buy)) + Math.min(most, Math.abs(its.sell - yours.sell));
    }
    if (distance < least) [closest, least] = [rule, distance];
  }
  return closest;
}

// How many contracts a trader held when a round began
export const contractsBefore = ({ visits }, round, trader = YOU) =>
  visits.reduce((total, visit) => total + (visit.trader === trader && visit.round < round ? visit.side : 0), 0);

// Rules that differ from this one in a single part
export function oneChange(rule) {
  const at = GAPS.indexOf(rule.gap);
  const leans = Object.keys(LEANS);
  const changes = [
    { part: 'gap', gap: GAPS[at + 2] },
    { part: 'gap', gap: GAPS[at - 2] },
    { part: 'narrow', narrow: !rule.narrow },
    { part: 'lean', lean: leans[leans.indexOf(rule.lean) + 1] },
    { part: 'lean', lean: leans[leans.indexOf(rule.lean) - 1] },
    { part: 'start', start: rule.start === 'auction' ? undefined : 'auction' },
    { part: 'storm', storm: rule.storm === 'same' ? 'double' : 'same' },
  ];
  return changes
    .filter(({ part, ...change }) => change[part] !== undefined)
    .map(({ part, ...change }) => ({ part, rule: { ...rule, ...change } }));
}

// The one change that would have made this rule the most over these days, or null if none
// clearly helps. "Clearly" means by more than luck alone could easily explain.
export function bestChange(days, rule, rivals = TABLE) {
  const yours = (one) => playYear(days, one, rivals).map((profits) => profits[YOU]);
  const before = yours(rule);
  const changes = oneChange(rule)
    .map((change) => ({ ...change, more: compare(yours(change.rule), before) }))
    .filter(({ more }) => more.average > more.luck)
    .sort((a, b) => b.more.average - a.more.average);
  return { before: sumUp(before), change: changes[0] ?? null };
}
