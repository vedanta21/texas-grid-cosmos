// Checks the first Trading Floor's rules, which still run on the shared market. That game had
// one trader and ten rounds. Its screen is gone, but its games remain the measure of whether
// the market still works exactly as it did. Run with: node --test "tests/*.mjs"
//
// Money here is in whole cents, so 2700 is $27.00.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { seededRandom } from '../site/js/random.js';
import {
  explainProfit, LIMIT, nextVisitor, openForTrading, playOut, playPolaris, polarisPrices, reveal, ROUNDS, startGame,
  startingPrices, toCents, VISITORS,
} from './first_rules.mjs';

const DAY = { real: 30, public: 28, forecast: 31, usual_miss: 5 };
const WIDE = { buy: 0, sell: 9000 }; // nobody trades at these
const sum = (numbers) => numbers.reduce((total, number) => total + number, 0);

// Make everyone who visits think a contract is worth a value from this list.
function gameWithVisitors(values, day = DAY) {
  const game = startGame(day, 1);
  const visitors = game.visitors.map((visitor, i) => ({ ...visitor, value: values[i % values.length] }));
  return { ...game, visitors };
}

function playRound(game, prices) {
  game = openForTrading(game, prices);
  for (let i = 0; i < VISITORS; i++) game = nextVisitor(game);
  return game;
}

// Days with ordinary, tiny, negative and storm-sized averages.
function randomDay(random) {
  const size = [5, 40, 40, 900][Math.floor(random() * 4)];
  const price = () => Math.round((random() * 1.5 - 0.3) * size * 100) / 100;
  return { real: price(), public: price(), forecast: price(), usual_miss: Math.round(random() * 3000) / 100 };
}

// Prices anywhere around the week's average, with a gap from one cent up.
const randomPrices = (random) => ({ day }) => {
  const reach = Math.max(1000, Math.abs(toCents(day.public)));
  const buy = Math.max(-25000, Math.round(toCents(day.public) + (random() * 2 - 1.2) * reach)); // -$250 is the floor
  return { buy, sell: buy + 1 + Math.floor(random() ** 2 * reach) };
};

test('a visitor sells below your buy price, buys above your sell price, or leaves', () => {
  const game = playRound(gameWithVisitors([2600, 3600, 3000, 2700, 3500]), { buy: 2700, sell: 3500 });
  // The last two think it's worth exactly your price, so they have no reason to trade.
  assert.deepEqual(game.visits.map(({ side }) => side), [1, -1, 0, 0, 0]);
  assert.deepEqual(game.visits.slice(0, 2).map(({ price }) => price), [2700, 3500]);
});

test('closing a trade books its gain against the average price paid', () => {
  // Buy at $20, $30 and $40, which is $30 on average. Then sell one at $36.
  let game = gameWithVisitors([1000]);
  const steps = [];
  for (const [buy, sell] of [[2000, 9000], [3000, 9000], [4000, 9000]]) {
    game = openForTrading({ ...game, state: 'pricing' }, { buy, sell });
    game = nextVisitor(game);
    steps.push(game.you);
  }
  assert.deepEqual(steps.at(-1), { cash: -9000, contracts: 3, openCost: 9000, closedGain: 0 });
  game.visitors[3] = { ...game.visitors[3], value: 5000 };
  game = nextVisitor(openForTrading({ ...game, state: 'pricing' }, { buy: 100, sell: 3600 }));
  assert.equal(game.visits.at(-1).closed, 600);
  assert.deepEqual(game.you, { cash: -5400, contracts: 2, openCost: 6000, closedGain: 600 });
});

test('owing contracts works the same way in reverse', () => {
  let game = gameWithVisitors([5000, 1000]);
  game = nextVisitor(openForTrading(game, { buy: 3000, sell: 4000 })); // owe one, paid $40 for it
  assert.deepEqual(game.you, { cash: 4000, contracts: -1, openCost: -4000, closedGain: 0 });
  game = nextVisitor(game); // buy it back for $30
  assert.equal(game.visits.at(-1).closed, 1000);
  assert.deepEqual(game.you, { cash: 1000, contracts: 0, openCost: 0, closedGain: 1000 });
});

test('after every trade, all the cash and contracts add up to exactly zero', () => {
  const random = seededRandom(11);
  let trades = 0;
  let closed = 0;
  for (let i = 0; i < 3000; i++) {
    const day = randomDay(random);
    const choose = randomPrices(random);
    let game = startGame(day, i);
    while (game.state !== 'closed') {
      game = game.state === 'pricing' ? openForTrading(game, choose(game)) : nextVisitor(game);
      const everyone = [game.you, ...game.visitors];
      assert.equal(sum(everyone.map(({ cash }) => cash)), 0);
      assert.equal(sum(everyone.map(({ contracts }) => contracts)), 0);
      assert.ok(everyone.every(({ cash }) => Number.isInteger(cash)));
      assert.ok(Math.abs(game.you.contracts) <= LIMIT);
      assert.equal(game.you.cash, game.you.closedGain - game.you.openCost);
    }
    trades += game.visits.filter(({ side }) => side !== 0).length;

    // The gains booked along the way, plus the settlement, are the whole profit.
    const booked = sum(game.visits.map((visit) => visit.closed ?? 0));
    closed += game.visits.filter((visit) => visit.closed !== null).length;
    const end = reveal(game);
    assert.equal(booked, end.you.closedGain);
    assert.equal(booked + end.settlement, end.you.cash + end.you.contracts * toCents(day.real));
    assert.equal(booked + end.settlement, end.profit);

    // So are the gains split by trader, and by round.
    const { random: guessers, informed, rounds } = explainProfit(end);
    for (const { bought, buy, sold, sell, trades, gain } of rounds) {
      assert.equal(bought + sold, trades);
      assert.equal(bought * (end.real - buy) + sold * (sell - end.real), gain); // so the table explains the chart
    }
    assert.equal(guessers.gain + informed.gain, end.profit);
    assert.equal(sum(rounds.map(({ gain }) => gain)), end.profit);
  }
  assert.ok(trades > 50000 && closed > 10000, `${trades} trades, ${closed} of them closed`);
});

test('a game with no trades ends at exactly $0', () => {
  const end = playOut(gameWithVisitors([3000]), () => WIDE);
  assert.deepEqual(end.you, { cash: 0, contracts: 0, openCost: 0, closedGain: 0 });
  assert.equal(end.settlement, 0);
  assert.equal(end.profit, 0);
  const why = explainProfit(end);
  assert.deepEqual([why.random, why.informed], [{ trades: 0, gain: 0 }, { trades: 0, gain: 0 }]);
  assert.deepEqual([why.best, why.worst], [null, null]);
});

test('you can never own or owe more than the limit', () => {
  const everyoneSells = playOut(gameWithVisitors([1000]), () => ({ buy: 2000, sell: 3000 }));
  assert.equal(everyoneSells.you.contracts, LIMIT);
  assert.equal(everyoneSells.visits.filter(({ side }) => side === 1).length, LIMIT);
  assert.equal(everyoneSells.visits.filter(({ atLimit }) => atLimit).length, ROUNDS * VISITORS - LIMIT);
  const everyoneBuys = playOut(gameWithVisitors([5000]), () => ({ buy: 2000, sell: 3000 }));
  assert.equal(everyoneBuys.you.contracts, -LIMIT);
});

test('a day below $0 works, for prices and for profits', () => {
  const day = { real: -5, public: -2, forecast: -4, usual_miss: 3 };
  // Someone pays you $6 to take a contract that will cost you $5. You gain $1.
  let game = gameWithVisitors([-700], day);
  game = nextVisitor(openForTrading(game, { buy: -600, sell: 100 }));
  assert.deepEqual(game.you, { cash: 600, contracts: 1, openCost: -600, closedGain: 0 });
  while (game.state !== 'closed') game = game.state === 'pricing' ? openForTrading(game, { buy: -900, sell: 900 }) : nextVisitor(game);
  // 4 more sold at -$6 in that first round, and nobody after it.
  const end = reveal(game);
  assert.equal(end.profit, 5 * 100);

  // Values still spread out around an average near $0, instead of all being equal.
  const values = startGame({ ...day, real: 0, public: 0 }, 5).visitors.map(({ value }) => value);
  assert.ok(new Set(values).size > 30);
  assert.ok(values.every((value) => Math.abs(value) <= 600));
});

test('moves in the wrong order are refused', () => {
  const pricing = startGame(DAY, 1);
  const trading = openForTrading(pricing, WIDE);
  let closed = pricing;
  while (closed.state !== 'closed') closed = closed.state === 'pricing' ? openForTrading(closed, WIDE) : nextVisitor(closed);
  const revealed = reveal(closed);

  assert.throws(() => nextVisitor(pricing), /can't let a visitor in while the game is pricing/);
  assert.throws(() => openForTrading(trading, WIDE), /can't open for trading while the game is trading/);
  for (const early of [pricing, trading]) assert.throws(() => reveal(early), /can't reveal the day while/);
  for (const late of [closed, revealed]) {
    assert.throws(() => openForTrading(late, WIDE), /can't open for trading while/);
    assert.throws(() => nextVisitor(late), /can't let a visitor in while/);
  }
  assert.throws(() => reveal(revealed), /can't reveal the day while the game is revealed/);
  assert.throws(() => explainProfit(closed), /can't explain the profit while the game is closed/);
});

test('the real price stays out of the game until the reveal', () => {
  let game = startGame(DAY, 1);
  while (game.state !== 'closed') {
    assert.equal(game.real, null);
    assert.equal(game.profit, undefined);
    game = game.state === 'pricing' ? openForTrading(game, WIDE) : nextVisitor(game);
  }
  assert.equal(game.real, null);
  assert.equal(reveal(game).real, 3000);
});

test('impossible prices are refused with a reason', () => {
  const game = startGame(DAY, 1);
  const open = (buy, sell) => () => openForTrading(game, { buy, sell });
  assert.throws(open(3000, 3000), /buy price has to be below your sell price/);
  assert.throws(open(3500, 3000), /buy price has to be below your sell price/);
  for (const blank of [NaN, Infinity, -Infinity, null, undefined, '', '30']) {
    assert.throws(open(blank, 3000), /Set a buy price in dollars/);
    assert.throws(open(3000, blank), /Set a sell price in dollars/);
  }
  assert.throws(open(2500.5, 3000), /whole cents/);
  assert.throws(open(-25001, 3000), /between/);
  assert.throws(open(3000, 1000001), /between/);
  assert.equal(game.state, 'pricing'); // a refused move changes nothing
});

test('a move never changes the game it was given', () => {
  const freeze = (thing) => {
    Object.values(thing).forEach((part) => part && typeof part === 'object' && freeze(part));
    return Object.freeze(thing);
  };
  let game = freeze(startGame(DAY, 4));
  while (game.state !== 'closed') {
    game = freeze(game.state === 'pricing' ? openForTrading(game, { buy: 2500, sell: 3100 }) : nextVisitor(game));
  }
  assert.equal(reveal(game).state, 'revealed');
});

test('the same seed brings you and Polaris the same visitors', () => {
  const who = ({ visitors }) => visitors.map(({ value, informed }) => [value, informed]);
  const mine = playOut(startGame(DAY, 99), () => ({ buy: 2600, sell: 3300 }));
  assert.deepEqual(who(mine), who(playPolaris(DAY, 99)));
  assert.deepEqual(playPolaris(DAY, 99), playPolaris(DAY, 99));
  assert.notDeepEqual(who(startGame(DAY, 99)), who(startGame(DAY, 100)));
});

test('about 2 in 5 visitors are better informed, and they miss by far less', () => {
  const day = { ...DAY, real: 100, public: 50 };
  const visitors = Array.from({ length: 400 }, (_, seed) => startGame(day, seed).visitors).flat();
  const informed = visitors.filter((visitor) => visitor.informed);
  assert.ok(Math.abs(informed.length / visitors.length - 0.4) < 0.01);
  assert.ok(informed.every(({ value }) => value >= 9000 && value <= 11000));
  assert.ok(visitors.every(({ informed: knows, value }) => knows || (value >= 2000 && value <= 8000)));
});

test('Polaris centers on its forecast, widens with its misses and leans toward zero', () => {
  // Half the gap is $2 plus a fifth of its usual $5 miss, so $3 each way.
  assert.deepEqual(polarisPrices(DAY, 0), { buy: 2800, sell: 3400 });
  // Each contract it owns moves both prices down by 15% of that $3, or 45 cents.
  assert.deepEqual(polarisPrices(DAY, 2), { buy: 2710, sell: 3310 });
  assert.deepEqual(polarisPrices(DAY, -2), { buy: 2890, sell: 3490 });
  assert.deepEqual(polarisPrices({ ...DAY, usual_miss: 20 }, 0), { buy: 2500, sell: 3700 });
});

test('Polaris never looks at the real price', () => {
  const secret = { ...DAY };
  Object.defineProperty(secret, 'real', { get: () => assert.fail('Polaris peeked') });
  for (let contracts = -LIMIT; contracts <= LIMIT; contracts++) polarisPrices(secret, contracts);
});

test('the starting prices sit either side of last week, and are easy to read', () => {
  assert.deepEqual(startingPrices({ public: 22.67 }), { buy: 2050, sell: 2500 });
  assert.deepEqual(startingPrices({ public: 151.23 }), { buy: 13500, sell: 16500 });
  // Near $0, or below it, there's still a gap between them.
  assert.deepEqual(startingPrices({ public: 0 }), { buy: -100, sell: 100 });
  assert.deepEqual(startingPrices({ public: -12 }), { buy: -1300, sell: -1100 });
});

// --- Reloading the page ---

test('a game that is reloaded after every step ends the same as one that never is', () => {
  const reload = (game) => JSON.parse(JSON.stringify(game)); // how the browser keeps it
  for (let seed = 0; seed < 40; seed++) {
    const random = seededRandom(seed);
    let game = startGame(DAY, seed);
    let reloaded = reload(game);
    const step = (move) => {
      game = move(game);
      reloaded = reload(move(reloaded));
      assert.deepEqual(reloaded, game);
    };
    for (let round = 1; round <= ROUNDS; round++) {
      const buy = 2000 + Math.floor(random() * 1000);
      const prices = { buy, sell: buy + 50 + Math.floor(random() * 900) };
      step((now) => openForTrading(now, prices));
      while (game.state === 'trading') step(nextVisitor);
    }
    step(reveal);
    assert.deepEqual(explainProfit(reloaded), explainProfit(game));
  }
});
