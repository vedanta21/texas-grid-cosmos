// Plays simple habits on the Desk's real days, through the real order engine.
//
// A habit is a function of what's known: wish(known, start) says how many contracts it wants
// to hold now. It looks a few minutes after each new price, when the gap has calmed down.

import { readFileSync } from 'node:fs';

import { TICK } from '../site/desk/crowd.js';
import { act, accountWorth, advance, openDesk, problemWith, START, waitingOrders } from '../site/desk/engine.js';
import { minutesIn, opensAt, QUARTER, reveal, whatIsKnown } from '../site/desk/known.js';

export const FOLDER = new URL('../site/data/desk/', import.meta.url);
const read = (name) => JSON.parse(readFileSync(new URL(`${name}.json`, FOLDER), 'utf8'));
export const deskDays = () => Array.from({ length: read('index').days }, (_, i) => ({ number: i + 1, ...read(i + 1) }));

const WAIT = 5; // minutes after a new price
const moved = (prices, quarters) => Math.sign(prices.at(-1) - (prices.at(-1 - quarters) ?? prices.at(-1)));

// Follow the last move, looking once every so many quarters. Without a move, keep what you have.
const follow = (quarters, sign) => (known, start, held) => {
  const since = known.prices.length - start; // quarters since the Desk opened
  if (since === 0 || since % quarters) return held;
  return sign * moved(known.prices, quarters) || held;
};

export const HABITS = {
  'always buy': () => 1,
  'always short': () => -1,
  'follow every 15 minutes': follow(1, 1),
  'fade every 15 minutes': follow(1, -1),
  'follow every hour': follow(4, 1),
  'fade every hour': follow(4, -1),
  'follow every 4 hours': follow(16, 1),
  'fade every 4 hours': follow(16, -1),
};

export function playHabit(day, wish) {
  let game = openDesk(day, day.number);
  const start = whatIsKnown(day, opensAt(day)).prices.length;
  game = advance(game, day, WAIT);
  while (!game.over) {
    const change = wish(whatIsKnown(day, game.minute), start, game.position) - game.position;
    const order = { do: 'place', side: change > 0 ? 'buy' : 'sell', type: 'market', size: Math.abs(change) };
    if (change && !problemWith(game, order)) game = act(game, order); // without enough money left, it sits out
    game = advance(game, day, QUARTER);
  }
  return game;
}

// A trader who never pays the gap: wait for others on both sides, and pull the orders just before
// each new price. `far` is how far from the fair price to wait, in halves of the gap. Without it,
// it's always at the best price in the book.
export function playPatient(day, { far = null, most = 3 } = {}) {
  let game = openDesk(day, day.number);
  while (!game.over) {
    const orders = waitingOrders(game);
    const last = game.minute % QUARTER === QUARTER - 1;
    for (const { id } of orders) if (last || far === null) game = act(game, { do: 'cancel', id });
    for (const [side, sign] of last ? [] : [['buy', 1], ['sell', -1]]) {
      const away = game.fair - sign * far * day.terms.halfGap;
      const price = far === null ? game.book[side][0]?.price : sign * Math.floor((sign * away) / TICK) * TICK;
      const order = { do: 'place', side, type: 'limit', size: 1, price };
      const waits = far !== null && orders.some((other) => other.side === side);
      if (!waits && sign * game.position < most && !problemWith(game, order)) game = act(game, order);
    }
    game = advance(game, day, 1);
  }
  return game;
}

export const profitOf = (game) => accountWorth(game) - START;

// Every habit that only needs a clock: own a contract from one hour to a later one, or be short.
// Worked out from the prices alone, with the same costs: { 'buy from 9 to 14': profit, ... }
export function clockHabits(day) {
  const { halfGap, fee } = day.terms;
  const known = whatIsKnown(day, minutesIn(day));
  const price = (hour) => (hour === 24 ? reveal(day, minutesIn(day)).pays : known.prices.at(-1 - (24 - hour) * 4));
  const once = halfGap + TICK / 2 + fee; // half a step is lost to rounding
  const results = {};
  for (let start = 6; start < 24; start++) {
    for (let end = start + 1; end <= 24; end++) {
      const paid = once + (end === 24 ? fee : once);
      results[`buy from ${start} to ${end}`] = price(end) - price(start) - paid;
      results[`short from ${start} to ${end}`] = price(start) - price(end) - paid;
    }
  }
  return results;
}

// What each of a game's contracts was worth against the fair price of its moment, before fees.
// That leaves out where the price went later, which is luck.
export const gainsOn = (day, { fills }) =>
  fills.map(({ minute, side, size, price }) => ({ size, gain: (side === 'buy' ? 1 : -1) * (whatIsKnown(day, minute).prices.at(-1) - price) }));

export function summary(profits) {
  const mean = profits.reduce((sum, profit) => sum + profit, 0) / profits.length;
  const spread = Math.sqrt(profits.reduce((sum, profit) => sum + (profit - mean) ** 2, 0) / (profits.length - 1));
  return { mean, luck: (2 * spread) / Math.sqrt(profits.length), worst: Math.min(...profits), won: profits.filter((profit) => profit > 0).length / profits.length, days: profits.length };
}
