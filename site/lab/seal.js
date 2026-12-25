// The sealed year can judge a rule fairly only once. After that you know how it went, and you
// could keep changing the rule until the score looks good. So this browser remembers the first
// look: which rule it was, and its score.

import { isRule } from '../market/rules.js';
import { sameRule } from './practice.js';
import { read, write } from './storage.js';

const NAME = 'texas-grid-cosmos-sealed-year';
const PARTS = ['games', 'average', 'won', 'worst', 'luck']; // of a score, from sumUp() in year.js

// null if the year was never opened. Otherwise { rule, score }, both null if this page can't
// read what was kept. That still means someone looked.
export function firstLook() {
  const kept = read(NAME);
  if (kept === null) return null;
  const whole = isRule(kept?.rule) && PARTS.every((part) => Number.isFinite(kept.score?.[part]));
  return whole ? { rule: kept.rule, score: kept.score } : { rule: null, score: null };
}

export const isFirst = (rule) => {
  const first = firstLook();
  return Boolean(first?.rule) && sameRule(first.rule, rule);
};

// Grade a rule. play() gives its score on the sealed year, and it's only called when that
// score isn't known yet. peeked says whether somebody had already looked.
export async function openSeal(rule, play) {
  if (isFirst(rule)) return { score: firstLook().score, peeked: false };
  const score = await play();
  const peeked = firstLook() !== null;
  if (!peeked) write(NAME, { rule, score });
  return { score, peeked };
}
