// The Trading Floor's rules.
//
// You run a tiny market for one hidden day in one zone. A contract pays that
// day's real average price, and nobody knows it until the end. Each round shows
// one more clue. Then you name two prices: what you'd pay for a contract, and
// what you'd sell one for. Visitors arrive one at a time, and each sells you one
// contract, buys one from you or walks away.
//
// This file only does the arithmetic. It never loads or draws anything, and all
// its luck comes from a seed, so the same day and seed always replay exactly.
// Money is in whole cents, because computers add whole numbers exactly.
//
// A game is always in one of four states, and each state allows one move:
//
//   pricing    the newest clue is out, and you can set your prices   openForTrading
//   trading    this round's visitors are arriving                    nextVisitor
//   closed     all 10 rounds are over, but the day is still hidden   reveal
//   revealed   the real price is out, and everything is settled      none
//
// A move takes a game and returns the next one. It never changes the old one.

import { seededRandom } from '../js/random.js';

export const ROUNDS = 10;
export const VISITORS = 5; // in each round
export const LIMIT = 10; // the most contracts you can own, or owe

// These were chosen by playing every hidden day many times, never by looking at one.
const INFORMED_SHARE = 0.4; // 2 in 5 visitors know more than you
const RANDOM_MISS = 0.6; // the furthest off a random trader can be, as a share of the price
const INFORMED_MISS = 0.1; // the same for a better-informed one
const SMALLEST_PRICE = 1000; // cents. Near $0, or below it, misses are sized as if the price were $10.

export const LOWEST = -25000; // cents, the lowest and highest prices you can set
export const HIGHEST = 1000000;

export const toCents = (dollars) => Math.round(dollars * 100);

// --- Playing ---

// day is one of the hidden days in trading.json, with its prices in dollars.
export function startGame(day, seed) {
  return {
    state: 'pricing',
    day,
    round: 1,
    prices: [], // each round's { buy, sell }, once it's open
    visitors: inviteVisitors(day, seed),
    visits: [], // what each visitor did, in order
    you: { cash: 0, contracts: 0, openCost: 0, closedGain: 0 },
    real: null, // hidden until the reveal
  };
}

// Two fair prices to begin with: 10% either side of last week's average, tidied to
// 50 cents, or to $5 when prices are high.
export function startingPrices(day) {
  const center = toCents(day.public);
  const tidy = Math.abs(center) < 10000 ? 50 : 500;
  const half = Math.max(Math.abs(center), SMALLEST_PRICE) / 10;
  return { buy: Math.round((center - half) / tidy) * tidy, sell: Math.round((center + half) / tidy) * tidy };
}

// Everyone who will visit is decided before the game starts, so you and Polaris
// get exactly the same people. A value is what that visitor thinks a contract is
// worth. Random traders guess around last week's average, which anyone can look
// up. Better-informed ones nearly know the real price.
function inviteVisitors(day, seed) {
  const random = seededRandom(seed);
  return Array.from({ length: ROUNDS * VISITORS }, () => {
    const informed = random() < INFORMED_SHARE;
    const center = toCents(informed ? day.real : day.public);
    const furthest = (informed ? INFORMED_MISS : RANDOM_MISS) * Math.max(Math.abs(center), SMALLEST_PRICE);
    // Like rolling two dice: small misses are common and the furthest are rare.
    const miss = (random() + random() - 1) * furthest;
    return { informed, value: Math.round(center + miss), cash: 0, contracts: 0 };
  });
}

export function openForTrading(game, { buy, sell }) {
  allow(game, 'pricing', 'open for trading');
  checkPrice(buy, 'buy');
  checkPrice(sell, 'sell');
  if (buy >= sell) throw new RangeError('Your buy price has to be below your sell price.');
  return { ...game, state: 'trading', prices: [...game.prices, { buy, sell }] };
}

function checkPrice(price, name) {
  if (!Number.isFinite(price)) throw new RangeError(`Set a ${name} price in dollars, like 25.50.`);
  if (!Number.isInteger(price)) throw new RangeError('Prices have to be in whole cents.');
  if (price < LOWEST || price > HIGHEST) throw new RangeError(`Your ${name} price has to be between \u2212$250 and $10,000.`);
}

// Let one visitor in. They compare your two prices with their own value.
export function nextVisitor(game) {
  allow(game, 'trading', 'let a visitor in');
  const { you, round } = game;
  const { buy, sell } = game.prices.at(-1);
  const at = game.visits.length;
  const visitor = game.visitors[at];

  // side is +1 when you gain a contract and -1 when you give one up.
  let side = 0;
  if (visitor.value < buy) side = 1; // they'd rather have your money
  if (visitor.value > sell) side = -1; // they'd rather have a contract
  const atLimit = side !== 0 && Math.abs(you.contracts + side) > LIMIT;
  if (atLimit) side = 0; // you can't take the trade, so they leave

  const visit = { round, side, price: side === 1 ? buy : sell, atLimit, informed: visitor.informed, closed: null };
  if (side === 0) return endRoundIfDone({ ...game, visits: [...game.visits, visit] });

  const after = trade(you, side, visit.price);
  if (you.contracts * side < 0) visit.closed = after.closedGain - you.closedGain;
  const visitors = [...game.visitors];
  visitors[at] = { ...visitor, cash: side * visit.price, contracts: -side };
  return endRoundIfDone({ ...game, visitors, visits: [...game.visits, visit], you: after });
}

// One contract goes one way and its price goes the other.
//
// openCost is what your open contracts cost you, or minus what you were paid for
// the ones you owe. A trade that brings you back toward zero closes one contract
// at the average cost of those open. Its gain is known at once, whatever the real
// price turns out to be. So this is always true: cash = closedGain - openCost.
function trade({ cash, contracts, openCost, closedGain }, side, price) {
  const paid = side * price; // below 0 when you're the one being paid
  const after = { cash: cash - paid, contracts: contracts + side };
  if (contracts * side >= 0) return { ...after, openCost: openCost + paid, closedGain };
  const averageCost = Math.round(openCost / Math.abs(contracts));
  return { ...after, openCost: openCost - averageCost, closedGain: closedGain - paid - averageCost };
}

function endRoundIfDone(game) {
  if (game.visits.length < game.round * VISITORS) return game;
  if (game.round === ROUNDS) return { ...game, state: 'closed' };
  return { ...game, state: 'pricing', round: game.round + 1 };
}

// Every contract still open now pays the real average price, and every one you
// still owe costs it.
export function reveal(game) {
  allow(game, 'closed', 'reveal the day');
  const real = toCents(game.day.real);
  const { cash, contracts, openCost } = game.you;
  return {
    ...game,
    state: 'revealed',
    real,
    settlement: contracts * real - openCost,
    profit: cash + contracts * real, // the same as closedGain + settlement
  };
}

function allow(game, state, move) {
  if (game.state !== state) throw new Error(`You can't ${move} while the game is ${game.state}.`);
}

// --- After the reveal: where the money came from ---

// Against the real price, a contract you bought gained (real - price) and one you
// sold gained (price - real). Added up, these are exactly your profit.
export function explainProfit(game) {
  allow(game, 'revealed', 'explain the profit');
  const trades = game.visits
    .filter((visit) => visit.side !== 0)
    .map((visit) => ({ ...visit, gain: visit.side * (game.real - visit.price) }));
  const add = (test) => {
    const some = trades.filter(test);
    return { trades: some.length, gain: some.reduce((total, { gain }) => total + gain, 0) };
  };
  const rounds = game.prices.map(({ buy, sell }, i) => {
    const inRound = (test) => add((trade) => trade.round === i + 1 && test(trade));
    return {
      round: i + 1,
      buy,
      bought: inRound(({ side }) => side === 1).trades,
      sell,
      sold: inRound(({ side }) => side === -1).trades,
      ...inRound(() => true),
    };
  });
  const busy = rounds.filter((round) => round.trades > 0).sort((a, b) => b.gain - a.gain);
  return {
    trades,
    rounds,
    random: add(({ informed }) => !informed),
    informed: add(({ informed }) => informed),
    best: busy[0] ?? null,
    worst: busy.length > 1 ? busy.at(-1) : null,
  };
}

// --- After the reveal: what would have worked better ---

// Two habits that pay on most days, in the order they're worth learning. Each takes the
// middle of your two prices and half the gap between them, and changes one of the two.
const HABITS = {
  // Buy 20% below the middle and sell 20% above it. A narrower gap earns too little from
  // each random trader, and a wider one sends too many of them away.
  gap: ({ middle }) => ({ middle, half: 0.2 * Math.max(Math.abs(middle), SMALLEST_PRICE) }),
  // Move both prices down while you own contracts and up while you owe some, by a tenth of
  // the gap for each. That brings in the visitors who'd take you back toward zero.
  lean: ({ middle, half }, contracts) => ({ middle: middle - 0.2 * half * contracts, half }),
};
const WORTH_SAYING = 500; // cents. Less than this could be chance.

// Play a finished game again with your own prices, the same visitors and one habit changed.
// Returns the first habit that would have earned clearly more, or null.
export function lookBack(game, seed) {
  allow(game, 'revealed', 'look back');
  const halfGap = ({ buy, sell }) => (sell - buy) / 2;
  for (const [habit, change] of Object.entries(HABITS)) {
    const again = playOut(startGame(game.day, seed), ({ round, you }) => {
      const mine = game.prices[round - 1];
      const { middle, half } = change({ middle: (mine.buy + mine.sell) / 2, half: halfGap(mine) }, you.contracts);
      const buy = between(LOWEST, Math.round(middle - half), HIGHEST - 1);
      return { buy, sell: between(buy + 1, Math.round(middle + half), HIGHEST) };
    });
    if (again.profit - game.profit < WORTH_SAYING) continue;
    const total = (prices) => prices.reduce((sum, round) => sum + halfGap(round), 0);
    const name = habit === 'lean' ? 'lean' : total(again.prices) > total(game.prices) ? 'wider' : 'narrower';
    return { habit: name, profit: again.profit };
  }
  return null;
}

const between = (low, value, high) => Math.max(low, Math.min(value, high));

// --- Polaris ---

// Polaris centers its prices on its own forecast. It leaves a wider gap when its
// forecasts have been missing by more, and it shifts both prices down for each
// contract it owns and up for each one it owes, to work its way back to zero.
export function polarisPrices({ forecast, usual_miss: usualMiss }, contracts) {
  const halfGap = 2 + 0.2 * usualMiss;
  const center = forecast - 0.15 * halfGap * contracts;
  return { buy: toCents(center - halfGap), sell: toCents(center + halfGap) };
}

export const playPolaris = (day, seed) =>
  playOut(startGame(day, seed), ({ you }) => polarisPrices(day, you.contracts));

// Play a whole game with a rule for choosing prices.
export function playOut(game, choosePrices) {
  while (game.state !== 'closed') {
    game = game.state === 'pricing' ? openForTrading(game, choosePrices(game)) : nextVisitor(game);
  }
  return reveal(game);
}
