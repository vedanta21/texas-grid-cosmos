// The practice year. Each rule plays it once, in the background, and its profits are kept.

import { ask } from '../market/ask.js';
import { GAPS, LEANS, STARTS, STORMS } from '../market/rules.js';
import { YOU } from '../market/year.js';

const AT_ONCE = 8; // rules. A slider waits behind this many at most, for about a tenth of a second.

// The same for two rules only if every part is the same
export const keyOf = ({ start, gap, narrow, lean, storm }) => [start, gap, narrow, lean, storm].join(' ');
export const sameRule = (one, other) => keyOf(one) === keyOf(other);

// Every sentence the Lab can make
export const EVERY_RULE = Object.keys(STARTS).flatMap((start) =>
  GAPS.flatMap((gap) =>
    [true, false].flatMap((narrow) =>
      Object.keys(LEANS).flatMap((lean) => Object.keys(STORMS).map((storm) => ({ start, gap, narrow, lean, storm }))))));

// Your profit on each of these days, in cents, against the usual rivals
export async function playDays(days, rule) {
  const [year] = await ask('play', days, { rules: [rule] });
  return year.map((profits) => profits[YOU]);
}

export function openYear(days, play = playDays) {
  const played = new Map();

  function profitsOf(rule) {
    const key = keyOf(rule);
    if (!played.has(key)) {
      played.set(key, play(days, rule));
      played.get(key).catch(() => played.delete(key)); // so a later try can work
    }
    return played.get(key);
  }

  // Many rules, a few at a time. Gives { rule, profits } for each, or null if you leave first.
  async function playMany(rules, onProgress, signal) {
    const results = [];
    while (results.length < rules.length) {
      const some = rules.slice(results.length, results.length + AT_ONCE);
      const profits = await Promise.all(some.map(profitsOf));
      if (signal.aborted) return null;
      results.push(...some.map((rule, i) => ({ rule, profits: profits[i] })));
      onProgress(results.length);
    }
    return results;
  }

  return { days, profitsOf, playMany };
}
