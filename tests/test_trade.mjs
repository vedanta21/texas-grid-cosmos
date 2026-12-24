// Checks the Trading Floor's rules and wording. Run with: node --test "tests/*.mjs"
//
// Money here is in whole cents, so 2700 is $27.00.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { isWhole } from '../site/js/keep.js';
import { seededRandom } from '../site/js/random.js';
import { acrossView, fitView, markRuler, placeLabels, priceAt } from '../site/trade/layout.js';
import {
  explainProfit,
  HIGHEST,
  LIMIT,
  lookBack,
  LOWEST,
  nextVisitor,
  openForTrading,
  playOut,
  playPolaris,
  polarisPrices,
  reveal,
  ROUNDS,
  startGame,
  startingPrices,
  toCents,
  VISITORS,
} from '../site/trade/market.js';
import {
  describeAdvice, describePosition, describeRound, describeSettlement, describeTrades, describeWinner, nameClue, readPrice, signed,
} from '../site/trade/words.js';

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

// --- The price scale ---

test('a price and its place on the scale convert both ways', () => {
  const view = fitView([-500, 3000, 230000], [2500, 3500], 0.1);
  for (const price of [-25000, -500, 0, 1, 2700, 75457, 1000000]) {
    assert.ok(Math.abs(priceAt(view, acrossView(view, price)) - price) < 0.01);
  }
});

test('the scale holds still until something no longer fits', () => {
  const view = fitView([2500, 3000], [2400, 3200], 0.1);
  assert.equal(fitView([2500, 3000, 2800], [2300, 3300], 0.1, view), view);
  const wider = fitView([2500, 3000, 75000], [2300, 3300], 0.1, view);
  assert.notEqual(wider, view);
  assert.ok(acrossView(wider, 75000) < 0.95);
});

test('labels close together stack up, and no line cuts through words', () => {
  // Three lines 20 pixels apart, each with 100 pixels of words to its right.
  const spots = placeLabels([{ x: 100, wide: 100 }, { x: 120, wide: 100 }, { x: 140, wide: 100 }], 600);
  assert.deepEqual(spots, [{ row: 2, left: 106 }, { row: 1, left: 126 }, { row: 0, left: 146 }]);
  // Far apart, they can share the lowest row. Near the right edge, words go on the left.
  assert.deepEqual(placeLabels([{ x: 100, wide: 100 }, { x: 550, wide: 100 }], 600), [{ row: 0, left: 106 }, { row: 0, left: 444 }]);
});

// --- The real hidden days. They're skipped on a computer without the data. ---

const FILE = new URL('../site/data/trading.json', import.meta.url);
const days = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')).days : null;
const needsDays = { skip: days ? false : 'needs site/data/trading.json' };

test('every hidden day fits the scale, on a phone and on a wide screen', needsDays, () => {
  for (const width of [288, 358, 1214]) {
    let bare = 0;
    for (const day of days) {
      const { buy, sell } = startingPrices(day);
      assert.ok(buy < sell);
      const clues = [toCents(day.public)];
      let view = null;
      for (const { price } of day.clues) {
        if (price !== null) clues.push(toCents(price));
        view = fitView(clues, [buy, sell], 148 / width, view);
        for (const known of [...clues, buy, sell]) {
          const across = acrossView(view, known);
          assert.ok(across > 0.05 && across < 0.95, `${day.day}: ${known} is ${across} of the way across`);
        }

        const marks = markRuler(view, width);
        const numbers = marks.filter(({ size }) => size === 'named').map(({ x }) => x).sort((a, b) => a - b);
        assert.ok(numbers.every((x, i) => i === 0 || x - numbers[i - 1] >= 50));
        assert.ok(numbers.length > 0);
        if (numbers.length < 2) bare++;

        const wide = 140;
        const spots = placeLabels(clues.map((clue) => ({ x: acrossView(view, clue) * width, wide })), width);
        for (const [i, spot] of spots.entries()) {
          assert.ok(spot.row < 6 && spot.left >= 0 && spot.left + wide <= width);
          assert.ok(spots.every((other, j) => i === j || other.row !== spot.row || Math.abs(other.left - spot.left) >= wide));
        }
      }
    }
    assert.ok(bare < 40, `${bare} of ${days.length * ROUNDS} rounds have a ruler with one number`);
  }
});

test('the storm of January 26, 2026 plays and balances', needsDays, () => {
  const storm = days.find(({ day }) => day === '2026-01-26');
  for (let seed = 0; seed < 50; seed++) {
    const polaris = playPolaris(storm, seed);
    assert.equal(polaris.profit, polaris.you.closedGain + polaris.settlement);
    // Its forecast was $1,690 and the real average was $755, so it bought all it
    // could from people who knew better.
    assert.equal(polaris.you.contracts, LIMIT);
    assert.ok(polaris.profit < -900000); // $9,000
    const wide = playOut(startGame(storm, seed), () => ({ buy: 40000, sell: 90000 }));
    assert.ok(wide.profit > 0);
  }
});

// Four ways to play. Each centers on something and leaves a gap to match.
const average = (prices) => sum(prices) / prices.length;
const cluePrices = ({ day, round }) => day.clues.slice(0, round).map(({ price }) => price).filter((price) => price !== null);
function centerOnClues(share) {
  return (game) => {
    const seen = cluePrices(game);
    const center = toCents(seen.length ? average(seen) : game.day.public);
    const half = Math.max(1, Math.round(share * Math.max(Math.abs(center), 1000)));
    return { buy: center - half, sell: center + half };
  };
}

// Centers on last week's average, and moves both prices down as it buys and up as it sells.
const leanAgainstContracts = ({ day, you }) => {
  const half = 0.2 * Math.max(Math.abs(toCents(day.public)), 1000);
  const center = toCents(day.public) - 0.2 * half * you.contracts;
  return { buy: Math.round(center - half), sell: Math.round(center + half) };
};

test('good play pays: Polaris is beatable, and careless or timid play does worse', needsDays, () => {
  const results = { polaris: [], sensible: [], careless: [], timid: [], untouched: [], leaning: [] };
  for (let seed = 0; seed < 5; seed++) {
    days.forEach((day, i) => {
      const start = startGame(day, seed * 1000 + i);
      const profit = {
        polaris: playPolaris(day, seed * 1000 + i).profit,
        sensible: playOut(start, centerOnClues(0.2)).profit,
        careless: playOut(start, centerOnClues(0.01)).profit,
        timid: playOut(start, centerOnClues(0.5)).profit,
        untouched: playOut(start, () => startingPrices(day)).profit,
        leaning: playOut(start, leanAgainstContracts).profit,
      };
      for (const name of Object.keys(profit)) results[name].push(profit[name]);
    });
  }
  const games = results.polaris.length;
  const middle = (name) => [...results[name]].sort((a, b) => a - b)[Math.floor(games / 2)];
  const inProfit = (name) => results[name].filter((profit) => profit > 0).length / games;
  assert.ok(inProfit('polaris') > 0.8);
  assert.ok(inProfit('sensible') > 0.6);
  const beats = (name) => results[name].filter((profit, i) => profit > results.polaris[i]).length / games;
  assert.ok(beats('sensible') > 0.3 && beats('sensible') < 0.45, `the sensible player wins ${beats('sensible')} of games`);
  // Pressing the button 10 times wins about 1 game in 3. Learning to lean wins about 2 in 3.
  assert.ok(beats('untouched') > 0.25 && beats('untouched') < 0.4, `untouched prices win ${beats('untouched')} of games`);
  assert.ok(beats('leaning') > 0.6, `leaning wins ${beats('leaning')} of games`);
  assert.ok(middle('careless') < 0);
  assert.ok(middle('timid') < middle('sensible') / 2);
});

// --- Looking back ---

const around = (center, half) => ({ buy: center - half, sell: center + half });

test('looking back finds the habit that would have paid, with the same visitors', () => {
  const day = { ...DAY, public: 30, real: 30 };
  const advise = (prices, seed = 7) => lookBack(playOut(startGame(day, seed), () => prices), seed);
  // Replay it here too, with prices 20% either side of $30.
  const replayed = playOut(startGame(day, 7), () => around(3000, 600)).profit;
  assert.deepEqual(advise(around(3000, 50)), { habit: 'wider', profit: replayed });
  assert.deepEqual(advise(around(3000, 1700)), { habit: 'narrower', profit: replayed });
});

test('with a good gap already, it may say to lean, or nothing', () => {
  const day = { ...DAY, public: 30, real: 45 }; // better-informed visitors keep buying
  const found = Array.from({ length: 30 }, (_, seed) => lookBack(playOut(startGame(day, seed), () => around(3000, 600)), seed));
  assert.ok(found.every((advice) => advice === null || advice.habit === 'lean'));
  assert.ok(found.filter((advice) => advice !== null).length > 20);
  const lean = ({ you }) => around(3000 - Math.round(0.2 * 600 * you.contracts), 600);
  found.forEach((advice, seed) => {
    if (advice) assert.equal(advice.profit, playOut(startGame(day, seed), lean).profit);
  });
});

test('looking back works at the edges of what you can type, and only after the reveal', () => {
  for (const prices of [
    { buy: HIGHEST - 1, sell: HIGHEST }, { buy: LOWEST, sell: LOWEST + 1 }, { buy: LOWEST, sell: HIGHEST }, { buy: -1, sell: 0 },
  ]) {
    const game = playOut(startGame(DAY, 3), () => prices);
    const before = structuredClone(game);
    const advice = lookBack(game, 3);
    assert.ok(advice === null || advice.profit >= game.profit + 500);
    assert.deepEqual(game, before);
  }
  assert.throws(() => lookBack(startGame(DAY, 3), 3), /can't look back while the game is pricing/);
});

test('advice from one day helps on another', needsDays, () => {
  const random = seededRandom(12);
  const pick = () => [days[Math.floor(random() * days.length)], Math.floor(random() * 1e9)];
  let [before, after, games] = [0, 0, 0];
  for (let i = 0; i < 1500; i++) {
    const [first, seed] = pick();
    const advice = lookBack(playOut(startGame(first, seed), () => startingPrices(first)), seed);
    if (advice?.habit !== 'wider') continue;
    const [next, luck] = pick();
    const polaris = playPolaris(next, luck).profit;
    const { buy, sell } = startingPrices(next);
    const middle = Math.round((buy + sell) / 2);
    const wide = around(middle, Math.round(0.2 * Math.max(Math.abs(middle), 1000)));
    games++;
    if (playOut(startGame(next, luck), () => ({ buy, sell })).profit > polaris) before++;
    if (playOut(startGame(next, luck), () => wide).profit > polaris) after++;
  }
  assert.ok(games > 500);
  assert.ok(after / games > before / games + 0.15, `wins ${before} of ${games} games before the advice and ${after} after`);
});

// --- Words ---

test('a round is told in one line', () => {
  const sold = { side: 1, price: 2700, atLimit: false };
  const bought = { side: -1, price: 3500, atLimit: false };
  const left = { side: 0, price: 3500, atLimit: false };
  const full = { ...left, atLimit: true };
  assert.equal(describeRound([sold, left, bought, sold, left]), 'Two traders sold to you at $27.00. One bought at $35.00. Two walked away.');
  assert.equal(describeRound([bought, left, left, left, left]), 'One trader bought from you at $35.00. Four walked away.');
  assert.equal(describeRound([left, left, left, left, left]), 'All five visitors walked away.');
  assert.equal(describeRound([sold, full, full, full, full]), "One trader sold to you at $27.00. Four had to leave, because you're at your limit of 10 contracts.");
});

test('the table at the end says how many you traded, and at what price', () => {
  assert.equal(describeTrades(2, 2700), '2 at $27.00');
  assert.equal(describeTrades(0, -350), '0 at \u2212$3.50');
});

test('a position says which way you want the price to go', () => {
  assert.equal(describePosition(2), 'You own 2 contracts, so a high price is good for you.');
  assert.equal(describePosition(-3), 'You owe 3 contracts, so a low price is good for you.');
  assert.equal(describePosition(1), 'You own 1 contract, so a high price is good for you.');
  assert.match(describePosition(0), /own nothing and owe nothing/);
  assert.match(describePosition(LIMIT), /most you can own/);
  assert.match(describePosition(-LIMIT), /most you can owe/);
});

test('the advice says what to do and what it would have made', () => {
  assert.equal(describeAdvice(null), '');
  assert.equal(
    describeAdvice({ habit: 'wider', profit: 6410 }),
    "Next time, try a wider gap. Buying 20% below your middle price and selling 20% above it, you'd have made $64.10 from the same visitors.",
  );
  assert.match(describeAdvice({ habit: 'narrower', profit: -4000 }), /^Next time, try a narrower gap\. .* you'd have lost only \$40\.00 to the same visitors\.$/);
  assert.match(describeAdvice({ habit: 'lean', profit: 0 }), /^Next time, lean\. .* you'd have made \$0\.00 from the same visitors\.$/);
});

test('gains carry a sign, and the ending reads right', () => {
  assert.deepEqual([signed(800), signed(-320), signed(0)], ['+$8.00', '\u2212$3.20', '$0.00']);
  const end = (contracts, settlement) => describeSettlement({ you: { contracts }, settlement });
  assert.equal(end(3, -810), 'Your last 3 contracts settled at that price: \u2212$8.10.');
  assert.equal(end(-1, 407), 'The last contract you owed settled at that price: +$4.07.');
  assert.equal(end(0, 0), 'You had no contracts left to settle.');
  assert.equal(describeWinner(5000, 3120), 'You win by $18.80');
  assert.equal(describeWinner(-5000, 3120), 'Polaris wins by $81.20');
  assert.equal(describeWinner(0, 0), "It's a tie");
});

test('every price clue gets a short name for the scale', needsDays, () => {
  const names = new Set(days.flatMap(({ clues }) => clues.filter(({ price }) => price !== null).map(({ text }) => nameClue(text))));
  assert.deepEqual([...names], ['Past year', 'Week before', '2 days before', 'Day before', 'Polaris']);
});

test('typed prices are read as cents', () => {
  assert.deepEqual(['27', '$27.50', ' 1,250.5 ', '-5', '\u2212$5.25', '0'].map(readPrice), [2700, 2750, 125050, -500, -525, 0]);
  for (const nonsense of ['', '  ', '$', 'abc', '12abc', '1.2.3', '1,250,50']) assert.ok(Number.isNaN(readPrice(nonsense)));
});

test('cents after a comma are cents, and a comma before three digits marks thousands', () => {
  assert.deepEqual(['20,50', '20,5', '-3,25', '1.250,50', '$0,99'].map(readPrice), [2050, 2050, -325, 125050, 99]);
  assert.deepEqual(['1,250', '12,250.5', '1,250,000'].map(readPrice), [125000, 1225050, 125000000]);
});

// --- Reloading the page ---

test('a kept game goes on only if it has every part a fresh one has', () => {
  const fresh = startGame(DAY, 1);
  const kept = JSON.parse(JSON.stringify(playRound(fresh, WIDE)));
  assert.ok(isWhole(kept, fresh));
  for (const part of Object.keys(fresh)) assert.ok(!isWhole({ ...kept, [part]: undefined }, fresh), part);
  for (const nothing of [null, undefined, 5, 'game']) assert.ok(!isWhole(nothing, fresh));
});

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
