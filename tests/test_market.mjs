// Checks the market that every game and the Strategy Lab share. Run with: node --test "tests/*.mjs"
//
// Money here is in whole cents, so 2700 is $27.00.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { seededRandom } from '../site/js/random.js';
import {
  addUpEveryone, explainProfit, HIGHEST, LIMIT, LOWEST, nextVisitor, openMarket, playOut, postPrices, settle, visitorsPerRound,
} from '../site/market/market.js';
import * as firstRules from '../site/trade/market.js';
import { playOldGames } from './old_games.mjs';

const sum = (numbers) => numbers.reduce((total, number) => total + number, 0);
const visitorsWorth = (values, pick = 0) => values.map((value) => ({ value, informed: false, pick }));
const everyoneIn = (market) => {
  while (market.state === 'trading') market = nextVisitor(market);
  return market;
};

test('2,100 games from before the rules moved still come out exactly the same', () => {
  const record = JSON.parse(readFileSync(new URL('old_games.json', import.meta.url), 'utf8'));
  const games = playOldGames(firstRules);
  assert.deepEqual(games.map(({ profit }) => profit), record.profits);
  // Every price, visitor, trade and dollar goes into this one, not only the profits.
  assert.equal(createHash('sha256').update(JSON.stringify(games)).digest('hex'), record.fingerprint);
});

// A game small enough to check by hand. Ann buys at $20 and sells at $30. Bob buys at $22 and
// sells at $26.
//
//   1. Someone who thinks it's worth $15 sells. Bob pays more than Ann, so Bob gets it for $22.
//   2. Someone who thinks it's worth $40 buys. Bob charges less, so Bob sells it for $26. That
//      closes the one he bought: +$4.
//   3. Someone who thinks it's worth $24 likes nobody's price, and leaves.
//   4. Another $40 one buys from Bob for $26. Now he owes one.
//
// The real price is $29. Ann made nothing. Bob made $4, and lost $3 on the one he owed: +$1.
test('one tiny game, by hand', () => {
  const visitors = visitorsWorth([1500, 4000, 2400, 4000]);
  let market = openMarket({ names: ['Ann', 'Bob'], visitors, rounds: 1 });
  market = postPrices(market, [{ buy: 2000, sell: 3000 }, { buy: 2200, sell: 2600 }]);
  market = everyoneIn(market);
  assert.deepEqual(market.visits.map(({ trader, side, price, closed }) => [trader, side, price, closed]), [
    [1, 1, 2200, null],
    [1, -1, 2600, 400],
    [null, 0, null, null],
    [1, -1, 2600, null],
  ]);
  const [ann, bob] = settle(market, 2900).traders;
  assert.deepEqual(ann, { name: 'Ann', cash: 0, contracts: 0, openCost: 0, closedGain: 0, settlement: 0, profit: 0 });
  assert.deepEqual(bob, { name: 'Bob', cash: 3000, contracts: -1, openCost: -2600, closedGain: 400, settlement: -300, profit: 100 });
});

test('a visitor takes the best price of all, whichever way they want to trade', () => {
  const prices = [{ buy: 2000, sell: 2900 }, { buy: 2500, sell: 3500 }, { buy: 2300, sell: 2700 }];
  const who = (value) => {
    const market = openMarket({ names: ['a', 'b', 'c'], visitors: visitorsWorth([value]), rounds: 1 });
    const { trader, side, price } = nextVisitor(postPrices(market, prices)).visits[0];
    return [trader, side, price];
  };
  assert.deepEqual(who(1000), [1, 1, 2500]); // b pays the most
  assert.deepEqual(who(5000), [2, -1, 2700]); // c charges the least
  assert.deepEqual(who(2600), [null, 0, null]); // nobody's price beats their own
  assert.deepEqual(who(2500), [null, 0, null]); // exactly b's price is no better than keeping it

  // Someone can buy from one trader for less than another one pays. Then a visitor may like both,
  // and takes the one that gains them more.
  const crossed = [{ buy: 3500, sell: 4000 }, { buy: 2000, sell: 3000 }];
  const pickAt = (value) => {
    const market = openMarket({ names: ['a', 'b'], visitors: visitorsWorth([value]), rounds: 1 });
    return nextVisitor(postPrices(market, crossed)).visits[0].trader;
  };
  assert.equal(pickAt(3100), 0); // selling to a gains $4, and buying from b gains $1
  assert.equal(pickAt(3400), 1); // now it's $1 against $4
});

test('equal prices are a tie, and the seed settles it fairly', () => {
  const same = { buy: 2000, sell: 3000 };
  const winner = (pick, names = ['a', 'b', 'c']) => {
    const market = openMarket({ names, visitors: visitorsWorth([1000], pick), rounds: 1 });
    return nextVisitor(postPrices(market, names.map(() => same))).visits[0].trader;
  };
  assert.deepEqual([0, 0.33, 0.34, 0.66, 0.67, 0.999].map((pick) => winner(pick)), [0, 0, 1, 1, 2, 2]);
  assert.equal(winner(0.4), winner(0.4));

  // One cent better isn't a tie any more.
  const market = openMarket({ names: ['a', 'b'], visitors: visitorsWorth([1000], 0), rounds: 1 });
  assert.equal(nextVisitor(postPrices(market, [same, { buy: 2001, sell: 3000 }])).visits[0].trader, 1);
});

test('a trader with no room is passed over for the next best price', () => {
  const visitors = visitorsWorth(Array(2 * LIMIT + 3).fill(1000));
  let market = openMarket({ names: ['a', 'b'], visitors, rounds: 1 });
  market = everyoneIn(postPrices(market, [{ buy: 2500, sell: 3000 }, { buy: 2000, sell: 3000 }]));
  const traders = market.visits.map(({ trader }) => trader);
  assert.deepEqual(traders, [...Array(LIMIT).fill(0), ...Array(LIMIT).fill(1), null, null, null]);
  assert.deepEqual(market.visits.map(({ full }) => full), [...Array(LIMIT).fill([]), ...Array(LIMIT).fill([0]), ...Array(3).fill([0, 1])]);
  assert.deepEqual(market.traders.map(({ contracts }) => contracts), [LIMIT, LIMIT]);

  // A full trader can still go the other way.
  const mixed = openMarket({ names: ['a'], visitors: visitorsWorth([...Array(LIMIT + 1).fill(1000), 9000]), rounds: 1 });
  const [{ contracts }] = everyoneIn(postPrices(mixed, [{ buy: 2000, sell: 3000 }])).traders;
  assert.equal(contracts, LIMIT - 1);
});

// Markets with one to four traders, prices from storms down to below $0, and visitors who think
// all sorts of things.
function anyMarket(random) {
  const names = ['a', 'b', 'c', 'd'].slice(0, 1 + Math.floor(random() * 4));
  const rounds = 1 + Math.floor(random() * 10);
  const size = [500, 4000, 4000, 90000][Math.floor(random() * 4)];
  const center = Math.round((random() * 1.5 - 0.3) * size);
  const visitors = Array.from({ length: rounds * (1 + Math.floor(random() * 9)) }, () => ({
    value: Math.round(center + (random() - 0.5) * size),
    informed: random() < 0.4,
    pick: random(),
  }));
  const choose = () => {
    const buy = Math.max(LOWEST, Math.round((center + (random() - 0.6) * size * 0.4) / 50) * 50); // round prices, so ties happen
    return { buy, sell: buy + 50 * Math.ceil(random() ** 2 * 40) };
  };
  return { market: openMarket({ names, visitors, rounds }), choose, real: Math.round(center + (random() - 0.5) * size) };
}

test('after every trade, everyone in the market added up is exactly zero', () => {
  const random = seededRandom(7);
  let [trades, ties, below] = [0, 0, 0];
  for (let i = 0; i < 4000; i++) {
    let { market, choose, real } = anyMarket(random);
    while (market.state !== 'closed') {
      market = market.state === 'pricing' ? postPrices(market, market.traders.map(choose)) : nextVisitor(market);
      assert.deepEqual(addUpEveryone(market), { cash: 0, contracts: 0 });
      for (const { cash, contracts, openCost, closedGain } of market.traders) {
        assert.ok(Number.isInteger(cash) && Math.abs(contracts) <= LIMIT);
        assert.equal(cash, closedGain - openCost);
      }
      const visit = market.visits.at(-1);
      if (market.state !== 'trading' || !visit?.side) continue;
      const theirs = market.prices.at(-1)[visit.trader];
      if (market.prices.at(-1).filter(({ buy, sell }) => (visit.side === 1 ? buy === theirs.buy : sell === theirs.sell)).length > 1) ties++;
    }

    // Settling up moves money between them, and makes none.
    const end = settle(market, real);
    const visitorsMade = sum(end.visits.map(({ side, price }) => (side === 0 ? 0 : side * (price - real))));
    assert.equal(sum(end.traders.map(({ profit }) => profit)) + visitorsMade, 0);
    end.traders.forEach((trader, number) => {
      const why = explainProfit(end, number);
      assert.equal(trader.closedGain + trader.settlement, trader.profit);
      assert.equal(why.random.gain + why.informed.gain, trader.profit);
      assert.equal(sum(why.rounds.map(({ gain }) => gain)), trader.profit);
      trades += why.trades.length;
    });
    if (real < 0) below++;
  }
  assert.ok(trades > 20000 && ties > 1000 && below > 300, `${trades} trades, ${ties} ties, ${below} markets below $0`);
});

test('no trades at all is a fair result: nobody made or lost anything', () => {
  const market = openMarket({ names: ['a', 'b'], visitors: visitorsWorth(Array(12).fill(3000)), rounds: 4 });
  const wide = () => ({ buy: LOWEST, sell: HIGHEST });
  const end = playOut(market, [wide, wide], () => null, 5000);
  assert.deepEqual(end.traders.map(({ profit, settlement, cash }) => [profit, settlement, cash]), [[0, 0, 0], [0, 0, 0]]);
  assert.deepEqual(explainProfit(end, 1).best, null);
});

test('moves in the wrong order are refused, and so are impossible prices', () => {
  const market = openMarket({ names: ['a', 'b'], visitors: visitorsWorth([1000, 5000]), rounds: 1 });
  const fine = { buy: 2000, sell: 3000 };
  const trading = postPrices(market, [fine, fine]);
  const closed = everyoneIn(trading);
  assert.throws(() => nextVisitor(market), /can't let a visitor in while the game is pricing/);
  assert.throws(() => settle(market, 100), /can't reveal the day while the game is pricing/);
  assert.throws(() => postPrices(trading, [fine, fine]), /can't open for trading while the game is trading/);
  assert.throws(() => nextVisitor(closed), /can't let a visitor in while the game is closed/);
  assert.throws(() => explainProfit(closed), /can't explain the profit while the game is closed/);
  assert.throws(() => settle(settle(closed, 100), 100), /can't reveal the day while the game is settled/);
  assert.throws(() => settle(closed, 100.5), /whole cents/);

  assert.throws(() => postPrices(market, [fine]), /Every trader has to post two prices/);
  assert.throws(() => postPrices(market, [fine, { buy: 3000, sell: 3000 }]), /below your sell price/);
  assert.throws(() => postPrices(market, [fine, { buy: NaN, sell: 3000 }]), /Set a buy price/);
  assert.throws(() => postPrices(market, [{ buy: 20.5, sell: 3000 }, fine]), /whole cents/);
  assert.throws(() => postPrices(market, [{ buy: LOWEST - 1, sell: 3000 }, fine]), /between/);
  assert.throws(() => openMarket({ names: ['a'], visitors: visitorsWorth([1, 2, 3]), rounds: 2 }), /same number of visitors/);
  assert.throws(() => openMarket({ names: ['a'], visitors: [], rounds: 2 }), /at least one/);
  assert.equal(market.state, 'pricing'); // a refused move changes nothing
});

test('a move never changes the market it was given, and rounds end on time', () => {
  const freeze = (thing) => {
    Object.values(thing).forEach((part) => part && typeof part === 'object' && freeze(part));
    return Object.freeze(thing);
  };
  const random = seededRandom(3);
  let market = freeze(openMarket({ names: ['a', 'b'], visitors: visitorsWorth([2500, 1000, 4000, 1500, 3300, 900]), rounds: 3 }));
  assert.equal(visitorsPerRound(market), 2);
  const seen = [];
  while (market.state !== 'closed') {
    if (market.state === 'pricing') {
      seen.push([market.round, market.visits.length]);
      const buy = 2000 + Math.floor(random() * 5) * 100;
      market = freeze(postPrices(market, [{ buy, sell: buy + 900 }, { buy: 2100, sell: 3100 }]));
    } else market = freeze(nextVisitor(market));
  }
  assert.deepEqual(seen, [[1, 0], [2, 2], [3, 4]]);
  assert.equal(settle(market, 2600).state, 'settled');
});

test('a strategy only ever gets what see() gives it', () => {
  const market = openMarket({ names: ['a', 'b'], visitors: visitorsWorth([1000, 5000]), rounds: 2 });
  const given = [];
  const see = ({ round, traders }, trader) => ({ round, contracts: traders[trader].contracts });
  const strategy = (view) => {
    given.push(view);
    return { buy: 2000 - 100 * view.contracts, sell: 3000 };
  };
  playOut(market, [strategy, strategy], see, 2500);
  assert.deepEqual(given.map(({ round }) => round), [1, 1, 2, 2]);
  assert.deepEqual(given.map((view) => Object.keys(view)), Array(4).fill(['round', 'contracts']));
});
