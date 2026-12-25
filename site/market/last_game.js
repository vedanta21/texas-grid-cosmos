// Your last game of Make a Market, kept in this browser so the Lab can start from the way
// you played it.

import { isRule } from './rules.js';

const NAME = 'texas-grid-cosmos-last-game';

// game is { day, zone, profit, rule, change }. profit is in cents. rule is your style, and
// change is the one part to try next, as a whole rule, or null when nothing clearly helps.
export function keepLastGame(game) {
  try {
    localStorage.setItem(NAME, JSON.stringify(game));
  } catch {
    // Some browsers refuse to store anything. Then the Lab just starts from its own rule.
  }
}

export function lastGame() {
  try {
    const game = JSON.parse(localStorage.getItem(NAME));
    if (!isRule(game?.rule) || !/^\d{4}-\d\d-\d\d$/.test(game.day)) return null;
    return { ...game, change: isRule(game.change) ? game.change : null };
  } catch {
    return null;
  }
}
