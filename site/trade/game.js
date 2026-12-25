// A game of Make a Market: one hidden day, you, and up to 3 rivals.
//
// The market's rules are in ../market/. This file plays a turn, says what everyone is worth
// so far, and works out afterward where the money came from. It never draws anything.
//
// A whole game follows from the day, the seed, the rivals and the prices you posted. So
// that's all that has to be kept to bring one back after a reload.

import { expected, openDay, realAverage, seenBy, TURNS, whatIsKnown } from '../market/day.js';
import { nextVisitor, postPrices, settle } from '../market/market.js';
import { pricesFrom, RIVALS } from '../market/rules.js';
import { contractsBefore } from '../market/style.js';
import { namesAt, seedOf, TABLE, YOU } from '../market/year.js';

export function newGame(day, { seed = seedOf(day), rivals = TABLE, turns = TURNS } = {}) {
  return { day, seed, rivals, market: openDay(day, seed, namesAt(rivals), turns) };
}

// Play one turn. Your prices and the rivals' are posted at the same moment, and then the
// visitors come. After the last turn the day is over, and every contract pays its average.
export function playTurn(game, yours) {
  const { day, rivals } = game;
  const see = seenBy(day, game.market.rounds);
  const theirs = rivals.map((rival, i) => pricesFrom(RIVALS[rival].rule)(see(game.market, i + 1)));
  let market = postPrices(game.market, [yours, ...theirs]);
  while (market.state === 'trading') market = nextVisitor(market);
  if (market.state === 'closed') market = settle(market, realAverage(day));
  return { ...game, market };
}

export const isOver = ({ market }) => market.state === 'settled';

// How many turns are over
export const turnsOver = ({ market }) => market.prices.length;

// What was known at the start of each turn, up to now. After the last turn that ends with
// the whole day, when nothing is left to guess.
export function knownSoFar(game) {
  const { day, market } = game;
  const { rounds: turns } = market;
  const over = turnsOver(game);
  const all = Array.from({ length: Math.min(over + 1, turns) }, (_, turn) => whatIsKnown(day, turn, turns));
  if (over < turns) return all;
  const real = realAverage(day) / 100;
  const before = all.at(-1);
  const newest = day.real.slice(before.finished.length);
  return [...all, { ...before, turn: turns, finished: day.real, newest, low: real, high: real }];
}

export const knownNow = (game) => knownSoFar(game).at(-1);

// What one contract is worth at the start of a turn, in cents: the hours that are over at
// their real prices, and the rest at the auction's. After the last turn it's what it pays.
const worthOfOne = (day, turn, turns) =>
  turn < turns ? Math.round(expected(whatIsKnown(day, turn, turns)) * 100) : realAverage(day);

// What a trader would have if the day ended the way the market expects
export function worthNow({ day, market }, trader = YOU) {
  const { cash, contracts } = market.traders[trader];
  return cash + contracts * worthOfOne(day, market.prices.length, market.rounds);
}

// The traders' places, best first. Equal ones share a place.
export function standings(game) {
  const all = game.market.traders.map(({ name }, trader) => ({ trader, name, worth: worthNow(game, trader) }));
  const placed = all.map((one) => ({ ...one, place: 1 + all.filter(({ worth }) => worth > one.worth).length }));
  return placed.sort((a, b) => a.place - b.place || a.trader - b.trader);
}

// Two prices to begin with: 10% either side of what the auction expects, in whole quarters
export function startingPrices(day, turns = TURNS) {
  const known = whatIsKnown(day, 0, turns);
  const [middle, half] = [expected(known) * 100, known.size * 10];
  const tidy = (cents) => Math.round(cents / 25) * 25;
  return { buy: tidy(middle - half), sell: tidy(middle + half) };
}

// --- Where the money came from ---
//
// A trader's worth can only change in two ways. A trade is worth its distance from what a
// contract is worth at that moment: buy at $28 when it's worth $30, and you're $2 ahead at
// once. That's what the gap earns. Then new prices come in, a contract is worth more or
// less, and every one you hold moves with it. Added up over the day, the two are exactly
// the profit.
export function whereItCameFrom({ day, market }, trader = YOU) {
  const turns = market.prices.map((_, i) => {
    const [before, after] = [i, i + 1].map((turn) => worthOfOne(day, turn, market.rounds));
    const trades = market.visits.filter((visit) => visit.trader === trader && visit.round === i + 1);
    const held = contractsBefore(market, i + 2, trader);
    return {
      turn: i,
      trades: trades.length,
      gap: trades.reduce((total, { side, price }) => total + side * (before - price), 0),
      held, // contracts, while this turn's prices came in
      moved: after - before, // what one contract gained
      move: held * (after - before),
    };
  });
  const add = (part) => turns.reduce((total, turn) => total + turn[part], 0);
  return { turns, gap: add('gap'), move: add('move') };
}

// The moment that made or lost the most: one turn's trades, or one turn's new prices
export function biggestMoment(game, trader = YOU) {
  const moments = whereItCameFrom(game, trader).turns.flatMap((turn) => [
    { ...turn, kind: 'gap', gain: turn.gap },
    { ...turn, kind: 'move', gain: turn.move },
  ]);
  const biggest = moments.reduce((most, one) => (Math.abs(one.gain) > Math.abs(most.gain) ? one : most));
  return biggest.gain === 0 ? null : biggest;
}

// How each turn went, for the card you can copy: up, down, or nothing happened
export const marksOf = (game, trader = YOU) =>
  whereItCameFrom(game, trader).turns.map(({ gap, move }) => Math.sign(gap + move));

// --- Keeping a game ---

export const packed = ({ day, seed, rivals, market }) => ({
  day: day.day,
  seed,
  rivals,
  turns: market.rounds,
  prices: market.prices.map((prices) => prices[YOU]),
});

// Play a kept game again up to where you were, or give back null if it doesn't fit any more.
export function unpacked(kept, days) {
  try {
    const { seed, rivals, turns, prices } = kept;
    const day = days.find((one) => one.day === kept.day);
    return prices.reduce(playTurn, newGame(day, { seed, rivals, turns }));
  } catch {
    return null;
  }
}
