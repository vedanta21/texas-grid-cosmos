// Your favorite rules, kept in this browser. Each is { name, rule }.

import { isRule } from '../market/rules.js';
import { sameRule } from './practice.js';
import { read, write } from './storage.js';
import { nameFor } from './words.js';

const NAME = 'texas-grid-cosmos-saved-rules';
export const MOST = 12;
export const LONGEST = 24; // letters in a name

const tidy = (name) => name.trim().replace(/\s+/g, ' ').slice(0, LONGEST).trim();

export function savedRules() {
  const kept = read(NAME);
  if (!Array.isArray(kept)) return [];
  return kept
    .filter((one) => typeof one?.name === 'string' && tidy(one.name) && isRule(one.rule))
    .map(({ name, rule }) => ({ name: tidy(name), rule }))
    .slice(0, MOST);
}

// A name nobody else in the list has: "Night owl", then "Night owl 2"
export function freeName(wanted, list) {
  const taken = new Set(list.map(({ name }) => name));
  let name = wanted;
  for (let number = 2; taken.has(name); number++) name = `${wanted.slice(0, LONGEST - 3)} ${number}`;
  return name;
}

// Save a rule under a name, or under a name of its own if that's empty. Returns what went
// wrong, in words, or nothing.
export function saveRule(typed, rule) {
  const list = savedRules();
  const same = list.find((one) => sameRule(one.rule, rule));
  if (same) return `You already saved this rule as ${same.name}.`;
  if (list.length >= MOST) return `That's ${MOST} rules, the most this page keeps. Delete one first.`;
  write(NAME, [...list, { name: freeName(tidy(typed) || nameFor(rule), list), rule }]);
  return '';
}

export const deleteRule = (name) => write(NAME, savedRules().filter((one) => one.name !== name));
