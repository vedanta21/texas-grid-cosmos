// The market behind Make a Market. The lesson after a game plays whole years on it too.
//
// It trades one contract, which will pay some price that nobody running the market
// knows yet. In each round, every trader posts two prices at the same time: what
// they'd pay for a contract, and what they'd sell one for. Then visitors arrive one
// at a time. Each has their own idea of what a contract is worth, looks at everyone's
// prices, and takes the one that's best for them. If none is, they walk away.
//
// This file only does the arithmetic. It never loads or draws anything, and it has no
// luck of its own: the visitors are decided before it starts, so the same visitors and
// the same prices always give the same result. Money is in whole cents, because
// computers add whole numbers exactly.
//
// A market is always in one of four states, and each state allows one move:
//
//   pricing    the traders can post their prices       postPrices
//   trading    this round's visitors are arriving      nextVisitor
//   closed     every round is over                     settle
//   settled    the real price is out                   none
//
// A move takes a market and returns the next one. It never changes the old one.

export const LIMIT = 10; // the most contracts a trader can own, or owe
export const LOWEST = -25000; // cents, the lowest and highest prices a trader can post
export const HIGHEST = 1000000;

export const toCents = (dollars) => Math.round(dollars * 100);

// names has one for each trader. Each visitor is { value, informed, pick }: what they
// think a contract is worth in cents, whether they know more than the traders do, and a
// random number from 0 to 1 that chooses for them when several prices are equally good.
export function openMarket({ names, visitors, rounds }) {
  if (visitors.length === 0 || visitors.length % rounds !== 0) {
    throw new RangeError('Every round needs the same number of visitors, and at least one.');
  }
  return {
    state: 'pricing',
    round: 1,
    rounds,
    traders: names.map((name) => ({ name, cash: 0, contracts: 0, openCost: 0, closedGain: 0 })),
    prices: [], // for each round, every trader's { buy, sell }
    visitors,
    visits: [], // what each visitor did, in order
    real: null, // unknown until the market settles
  };
}

export const visitorsPerRound = ({ visitors, rounds }) => visitors.length / rounds;

// --- The moves ---

// prices has a { buy, sell } for each trader, in the same order as names.
export function postPrices(market, prices) {
  allow(market, 'pricing', 'open for trading');
  if (prices.length !== market.traders.length) throw new RangeError('Every trader has to post two prices.');
  prices.forEach(checkPrices);
  return { ...market, state: 'trading', prices: [...market.prices, prices.map(({ buy, sell }) => ({ buy, sell }))] };
}

function checkPrices({ buy, sell }) {
  checkPrice(buy, 'buy');
  checkPrice(sell, 'sell');
  if (buy >= sell) throw new RangeError('Your buy price has to be below your sell price.');
}

function checkPrice(price, name) {
  if (!Number.isFinite(price)) throw new RangeError(`Set a ${name} price in dollars, like 25.50.`);
  if (!Number.isInteger(price)) throw new RangeError('Prices have to be in whole cents.');
  if (price < LOWEST || price > HIGHEST) throw new RangeError(`Your ${name} price has to be between \u2212$250 and $10,000.`);
}

// Let one visitor in. A price is worth taking if it beats the visitor's own value by at
// least a cent, and they take the one that beats it by the most.
export function nextVisitor(market) {
  allow(market, 'trading', 'let a visitor in');
  const { round, traders } = market;
  const visitor = market.visitors[market.visits.length];

  // side is +1 when the trader gains a contract and -1 when the trader gives one up.
  const offers = [];
  market.prices.at(-1).forEach(({ buy, sell }, trader) => {
    if (visitor.value < buy) offers.push({ trader, side: 1, price: buy, gain: buy - visitor.value });
    if (visitor.value > sell) offers.push({ trader, side: -1, price: sell, gain: visitor.value - sell });
  });
  const hasRoom = ({ trader, side }) => Math.abs(traders[trader].contracts + side) <= LIMIT;
  const best = Math.max(0, ...offers.filter(hasRoom).map(({ gain }) => gain));
  const ties = offers.filter((offer) => offer.gain === best && hasRoom(offer));
  const taken = ties[Math.floor(visitor.pick * ties.length)] ?? null;
  // The traders whose price this visitor liked better, who had no room for the trade
  const full = offers.filter((offer) => offer.gain > best && !hasRoom(offer)).map(({ trader }) => trader);

  const visit = {
    round,
    trader: taken?.trader ?? null,
    side: taken?.side ?? 0,
    price: taken?.price ?? null,
    informed: visitor.informed,
    full,
    closed: null, // what the trader locked in, if this closed one of their open contracts
  };
  const visits = [...market.visits, visit];
  if (!taken) return endRoundIfDone({ ...market, visits });

  const before = traders[taken.trader];
  const after = trade(before, taken.side, taken.price);
  if (before.contracts * taken.side < 0) visit.closed = after.closedGain - before.closedGain;
  return endRoundIfDone({ ...market, visits, traders: traders.map((one, i) => (i === taken.trader ? after : one)) });
}

// One contract goes one way and its price goes the other.
//
// openCost is what a trader's open contracts cost them, or minus what they were paid for
// the ones they owe. A trade that brings them back toward zero closes one contract at the
// average cost of those open. Its gain is known at once, whatever the real price turns
// out to be. So this is always true: cash = closedGain - openCost.
function trade({ name, cash, contracts, openCost, closedGain }, side, price) {
  const paid = side * price; // below 0 when the trader is the one being paid
  const after = { name, cash: cash - paid, contracts: contracts + side };
  if (contracts * side >= 0) return { ...after, openCost: openCost + paid, closedGain };
  const averageCost = Math.round(openCost / Math.abs(contracts));
  return { ...after, openCost: openCost - averageCost, closedGain: closedGain - paid - averageCost };
}

function endRoundIfDone(market) {
  if (market.visits.length < market.round * visitorsPerRound(market)) return market;
  if (market.round === market.rounds) return { ...market, state: 'closed' };
  return { ...market, state: 'pricing', round: market.round + 1 };
}

// The real price is out. Every contract a trader still owns pays it, and every one they
// still owe costs it.
export function settle(market, real) {
  allow(market, 'closed', 'reveal the day');
  if (!Number.isInteger(real)) throw new RangeError('The real price has to be in whole cents.');
  const traders = market.traders.map((one) => ({
    ...one,
    settlement: one.contracts * real - one.openCost,
    profit: one.cash + one.contracts * real, // the same as closedGain + settlement
  }));
  return { ...market, state: 'settled', real, traders };
}

function allow(market, state, move) {
  if (market.state !== state) throw new Error(`You can't ${move} while the game is ${market.state}.`);
}

// --- Playing by rules ---

// Play a whole market. A strategy is a function: what its trader can see goes in, and a
// buy price and a sell price come out. see(market, trader) says what that is, so what a
// strategy can know is decided in one place, for people, Polaris and rivals alike.
export function playOut(market, strategies, see, real) {
  while (market.state !== 'closed') {
    market =
      market.state === 'pricing'
        ? postPrices(market, strategies.map((choose, trader) => choose(see(market, trader))))
        : nextVisitor(market);
  }
  return settle(market, real);
}

// --- Checking the books ---

// Everyone's cash and contracts added up, the visitors' too. Every trade moves a contract
// one way and its price the other, so both are zero, always.
export function addUpEveryone({ traders, visits }) {
  const total = { cash: 0, contracts: 0 };
  for (const { cash, contracts } of traders) {
    total.cash += cash;
    total.contracts += contracts;
  }
  for (const { side, price } of visits) {
    if (side === 0) continue;
    total.cash += side * price; // the visitor's end of the trade
    total.contracts -= side;
  }
  return total;
}

// --- Afterward: where the money came from ---

// Against the real price, a contract bought gained (real - price) and one sold gained
// (price - real). Added up, these are exactly the trader's profit.
export function explainProfit(market, trader = 0) {
  allow(market, 'settled', 'explain the profit');
  const trades = market.visits
    .filter((visit) => visit.trader === trader)
    .map((visit) => ({ ...visit, gain: visit.side * (market.real - visit.price) }));
  const add = (test) => {
    const some = trades.filter(test);
    return { trades: some.length, gain: some.reduce((total, { gain }) => total + gain, 0) };
  };
  const rounds = market.prices.map((prices, i) => {
    const inRound = (test) => add((one) => one.round === i + 1 && test(one));
    return {
      round: i + 1,
      buy: prices[trader].buy,
      bought: inRound(({ side }) => side === 1).trades,
      sell: prices[trader].sell,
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
