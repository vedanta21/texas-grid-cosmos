// Runs in the background, beside the page. It plays whole years of games here, so the page's
// sliders and the sky never wait for them. ask.js sends the work and hands back the answers.

import { bestChange } from './style.js';
import { playYear } from './year.js';

const sets = new Map(); // the lists of days it was given, by number

const JOBS = {
  // Every trader's profit on every day, for each of these rules
  play: ({ days, rules, rivals }) => rules.map((rule) => playYear(days, rule, rivals)),
  improve: ({ days, rule, rivals }) => bestChange(days, rule, rivals),
};

self.addEventListener('message', ({ data: { id, job, set, days, first, last, ...details } }) => {
  if (days) {
    sets.set(set, days);
    return;
  }
  try {
    self.postMessage({ id, answer: JOBS[job]({ days: sets.get(set).slice(first, last), ...details }) });
  } catch (error) {
    self.postMessage({ id, problem: error.message });
  }
});
