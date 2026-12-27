// The Desk's order engine: orders, fills and money for one hidden day.
//
// It only does arithmetic. It never draws, loads, or looks at a clock, and all its luck comes
// from the seed. So the same day, seed and actions always give the same fills, to the cent,
// and a saved game is just its list of actions.
//
//   openDesk(day, seed)          a new game, with the night already traded by the crowd
//   advance(game, day, minutes)  let time pass
//   skip(game, day)              let it pass until there's a big move, or something happens to you
//   act(game, action)            place, move or cancel an order, set exits, or close everything
//
// Each one takes a game and returns the next. The old one never changes.
//
// Prices are whole cents per MWh, and a contract is 100 MWh. So a cent of price is a dollar for
// each contract, and money here is in dollars. Your position is above 0 when you own contracts
// and below 0 when you're short, which means you sold contracts you didn't have.

import { CALM, makersWant, moodAfter, TICK, visitorsAt } from './crowd.js';
import { minutesIn, opensAt, QUARTER, reveal, whatIsKnown } from './known.js';

export const START = 10000; // dollars
export const KEEP = 0.5; // the share of your margin that your account has to stay above
const MOST = 999; // contracts in one order
// An order needs its full margin when you place it, and this share of it when it fills. By then
// its own fees, and small moves of the price, have shrunk your account a little.
export const AT_FILL = 0.8;
const FAR = 0.05; // a big move, as a share of the day's usual price
export const isFar = (from, to, { usual }) => Math.abs(to - from) >= FAR * usual;

const OTHER = { buy: 'sell', sell: 'buy' };
const SIGN = { buy: 1, sell: -1 };

// --- Moves ---

export function openDesk(day, seed) {
  const known = whatIsKnown(day, 0);
  const game = {
    seed, minute: 0, minutes: known.minutes, terms: known.terms, over: false,
    fair: known.prices[0], mood: CALM, net: 0, // net: what the crowd and you bought, minus sold, this minute
    book: { buy: [], sell: [] }, // the makers' waiting orders, best price first
    orders: [], // yours, waiting and done
    exits: { take: null, loss: null }, // your take-profit and stop-loss prices
    position: 0,
    basis: 0, // what your open contracts cost, or minus what you got for them when you're short
    cash: START, // plus closed profits, minus fees
    fees: 0,
    count: 0, // numbers every order by when it came, so earlier ones go first
    fills: [], events: [], log: [],
    prices: [], volumes: [0], // the middle price at the end of each minute, and the contracts traded in it
  };
  requote(game);
  game.prices.push(middle(game));
  run(game, day, opensAt(day));
  // The crowd has settled by the time you come in, even when the last minute brought a surprise.
  game.mood = CALM;
  requote(game);
  game.prices[game.prices.length - 1] = middle(game);
  return game;
}

export function advance(game, day, minutes = 1) {
  const next = copy(game);
  run(next, day, minutes);
  return next;
}

// Let time pass until there's something to look at: the price is a good way from where it was,
// or something happened to your orders. It stops after it has happened, never before.
export function skip(game, day) {
  const next = copy(game);
  while (!next.over && next.events.length === game.events.length && next.fills.length === game.fills.length) {
    if (isFar(game.fair, next.fair, next.terms)) break;
    passMinute(next, day);
  }
  return next;
}

// action is { do: 'place', side, type, size, price, take, loss }, { do: 'move', id, price },
// { do: 'cancel', id }, { do: 'exits', take, loss } or { do: 'close' }. Ask problemWith() first.
export function act(game, action) {
  const problem = problemWith(game, action);
  if (problem) throw new RangeError(`This isn't possible now: ${problem}`);
  const next = copy(game);
  next.log.push({ ...action, minute: game.minute });
  MOVES[action.do](next, action);
  matchYours(next);
  return next;
}

const MOVES = {
  place: (game, order) => addOrder(game, order),
  cancel: (game, { id }) => cancelOrder(game, waiting(game, id), 'you'),
  exits: (game, { take, loss }) => setExits(game, { take, loss }),
  move(game, { id, price }) {
    const order = waiting(game, id);
    if (order.price === price) return undefined; // it keeps its place in line
    if (order.role) return setExits(game, { ...game.exits, [order.role]: price });
    // The exits it will bring keep their distance.
    for (const exit of ['take', 'loss']) if (order[exit] !== null) order[exit] += price - order.price;
    Object.assign(order, { price, slip: null, came: game.count++ }); // a new price goes to the back of the line
    return undefined;
  },
  close(game) {
    setExits(game, { take: null, loss: null });
    addOrder(game, { side: game.position > 0 ? 'sell' : 'buy', type: 'market', size: Math.abs(game.position), role: 'close' });
  },
};

// The same game again, from its list of actions
export function replay(day, seed, log, minute) {
  let game = openDesk(day, seed);
  for (const { minute: when, ...action } of log) game = act(advance(game, day, when - game.minute), action);
  return advance(game, day, minute - game.minute);
}

// --- Questions about a game ---

export const waitingOrders = ({ orders }) => orders.filter(({ state }) => state === 'waiting');
export const priceNow = ({ prices }) => prices.at(-1);
export const openProfit = (game) => game.position * priceNow(game) - game.basis;
export const accountWorth = (game) => game.cash + openProfit(game);
export const averageEntry = ({ position, basis }) => (position ? basis / position : null);
export const marginUsed = ({ position, terms }) => Math.abs(position) * terms.margin;

// How many contracts your money lets you buy or sell. Getting out of what you hold is always possible.
function moneyFor(game, side, share = 1) {
  const most = Math.max(0, Math.floor(accountWorth(game) / (share * game.terms.margin)));
  return Math.max(most - SIGN[side] * game.position, -SIGN[side] * game.position, 0);
}

// The same, if every order that already waits on that side fills too
export function roomFor(game, side) {
  const coming = waitingOrders(game).filter((order) => order.side === side && !order.role).reduce((sum, { left }) => sum + left, 0);
  return Math.min(Math.max(moneyFor(game, side) - coming, 0), MOST);
}

// Why an action can't happen, or null when it can
export function problemWith(game, action) {
  if (game.over) return 'over';
  if (action.do === 'close') return game.position && !isClosing(game) ? null : 'nothing';
  if (action.do === 'exits') return game.position ? exitProblem(game, action, Math.sign(game.position), priceNow(game)) : 'nothing';
  if (action.do !== 'place') {
    const order = waiting(game, action.id);
    if (!order || order.role === 'forced') return 'gone';
    if (action.do === 'cancel') return null;
    if (order.type === 'market') return 'gone'; // it has no price to move
    if (!onStep(action.price)) return 'step';
    if (order.role) return exitProblem(game, { [order.role]: action.price }, Math.sign(game.position), priceNow(game));
    return priceProblem(game, { ...order, price: action.price });
  }
  const { side, type, size, price } = action;
  if (!Number.isInteger(size) || size < 1 || size > MOST) return 'size';
  if (type !== 'market' && priceProblem(game, action)) return priceProblem(game, action);
  if (size > roomFor(game, side)) return 'money';
  return exitProblem(game, action, SIGN[side], type === 'market' ? priceNow(game) : price);
}

const onStep = (price) => Number.isInteger(price) && price % TICK === 0;

function priceProblem(game, { type, side, price }) {
  if (!onStep(price)) return 'step';
  // A stop waits for the price to get worse. On the wrong side it would go off at once.
  return type === 'stop' && SIGN[side] * (price - priceNow(game)) <= 0 ? 'stop' : null;
}

// A take-profit has to be on the winning side of the price, and a stop-loss on the losing side.
function exitProblem(game, { take = null, loss = null }, sign, from) {
  if ((take !== null && !onStep(take)) || (loss !== null && !onStep(loss))) return 'step';
  if (take !== null && sign * (take - from) <= 0) return 'take';
  return loss !== null && sign * (loss - from) >= 0 ? 'loss' : null;
}

// The waiting orders at each price, best first: [{ price, crowd, yours }]
export function ladder(game, side, steps) {
  const rows = new Map();
  const add = (price, name, size) => rows.set(price, { price, crowd: 0, yours: 0, ...rows.get(price), [name]: (rows.get(price)?.[name] ?? 0) + size });
  for (const { price, left } of game.book[side]) add(price, 'crowd', left);
  for (const { price, left, type, side: way } of waitingOrders(game)) if (type === 'limit' && way === side) add(price, 'yours', left);
  return [...rows.values()].sort((a, b) => SIGN[side] * (b.price - a.price)).slice(0, steps);
}

// What an order would cost if it filled now, or at its own price, and what its stop-loss would
// usually lose. Dollars.
export function preview(game, { side, type, size, price, loss = null }) {
  const { fee, halfGap, slip } = game.terms;
  const limit = type === 'market' ? SIGN[side] * Infinity : price;
  const { taken, gap } = type === 'stop' ? { taken: 0, gap: halfGap * size } : takeFrom(game, side, size, limit);
  // Your exits keep their distance from the price you get. So a plan is that distance, plus how far
  // the price usually jumps past a stop-loss, plus the fee to get out again.
  const from = type === 'market' ? priceNow(game) + (SIGN[side] * gap) / (taken || 1) : price;
  const risk = loss === null ? null : (Math.abs(from - loss) + slip + 2 * fee) * size;
  return { cost: gap + fee * size, risk };
}

// How many of the contracts waiting now an order would take, and how much worse than the middle
// price they are, all together
function takeFrom(game, side, size, limit) {
  let taken = 0;
  let gap = 0;
  for (const { price, left } of game.book[OTHER[side]]) {
    if (SIGN[side] * (limit - price) < 0) break;
    const some = Math.min(size - taken, left);
    taken += some;
    gap += some * SIGN[side] * (price - priceNow(game));
  }
  return { taken, gap };
}

// --- Time ---

function run(game, day, minutes) {
  for (let i = 0; i < minutes && !game.over; i++) passMinute(game, day);
}

function passMinute(game, day) {
  game.minute += 1;
  if (game.minute === minutesIn(day)) return settle(game, reveal(day, game.minute).pays);

  const before = game.fair;
  if (game.minute % QUARTER === 0) game.fair = whatIsKnown(day, game.minute).prices.at(-1);
  game.mood = moodAfter(game.mood, { net: game.net, jump: game.fair - before, terms: game.terms });
  game.net = 0;
  game.volumes.push(0);

  requote(game);
  for (const { side, size, limit } of visitorsAt(game.minute, game, game.mood, game.seed)) trade(game, { side, left: size }, limit);
  game.prices.push(middle(game));

  for (const order of waitingOrders(game)) if (order.type === 'stop' && SIGN[order.side] * (priceNow(game) - order.price) >= 0) goOff(game, order);
  matchYours(game);
  checkMargin(game);
  return undefined;
}

// At midnight every contract pays the day's average, minus the usual fee for getting out. Whatever
// still waits is canceled.
function settle(game, pays) {
  for (const order of waitingOrders(game)) cancelOrder(game, order, 'midnight');
  const profit = game.position * pays - game.basis;
  const fee = game.terms.fee * Math.abs(game.position);
  game.events.push({ minute: game.minute, what: 'settled', position: game.position, price: pays, profit, fee });
  Object.assign(game, { cash: game.cash + profit - fee, fees: game.fees + fee, position: 0, basis: 0, fair: pays, over: true, pays });
  game.prices.push(pays);
  game.volumes.push(0);
}

// --- The book ---

// Every minute the makers cancel what no longer fits, and fill the rest back up. If an order of
// yours is in the way of a new one, they trade with it first, at your price.
function requote(game) {
  const quarter = Math.floor(game.minute / QUARTER);
  const want = {};
  for (const side of ['buy', 'sell']) {
    want[side] = makersWant(side, { ...game, quarter }, game.mood, game.seed);
    const sizes = new Map(want[side].map(({ price, size }) => [price, size]));
    // The earliest orders keep their place. What's too much goes from the back of the line.
    game.book[side] = game.book[side].filter((order) => {
      order.left = Math.min(order.left, sizes.get(order.price) ?? 0);
      sizes.set(order.price, (sizes.get(order.price) ?? 0) - order.left);
      return order.left > 0;
    });
    want[side] = want[side].map(({ price }) => ({ price, size: sizes.get(price) })).filter(({ size }) => size > 0);
  }
  for (const side of ['buy', 'sell']) {
    for (const { price, size } of want[side]) {
      const order = { side, price, left: size, came: game.count++ };
      trade(game, order, price, true);
      if (order.left) insert(game.book[side], order);
    }
  }
}

function insert(orders, order) {
  const at = orders.findIndex((other) => SIGN[order.side] * (order.price - other.price) > 0);
  orders.splice(at === -1 ? orders.length : at, 0, order);
}

// The next order in line on one side: the best price, and the earliest among equals
function best(game, side, onlyYours = false) {
  let first = onlyYours ? undefined : game.book[side][0];
  for (const order of game.orders) {
    if (order.state !== 'waiting' || order.type !== 'limit' || order.side !== side) continue;
    const better = first ? SIGN[side] * (order.price - first.price) : 1;
    if (better > 0 || (better === 0 && order.came < first.came)) first = order;
  }
  return first;
}

// Fill an incoming order against the ones that wait, as long as the price is within its limit.
// It gets their price. Nobody trades with themselves, so yours only meets the crowd's.
function trade(game, incoming, limit, onlyYours = false) {
  while (incoming.left > 0 && incoming.state !== 'canceled') {
    const other = incoming.id ? game.book[OTHER[incoming.side]][0] : best(game, OTHER[incoming.side], onlyYours);
    if (!other || SIGN[incoming.side] * (limit - other.price) < 0) return;
    const yours = [incoming, other].find(({ id }) => id);
    const money = yours && !yours.role ? moneyFor(game, yours.side, AT_FILL) : Infinity;
    if (money === 0) {
      cancelOrder(game, yours, 'money'); // there was enough when you placed it, and now there isn't
      continue;
    }
    const size = Math.min(incoming.left, other.left, money);
    game.volumes[game.volumes.length - 1] += size;
    game.net += SIGN[incoming.side] * size;
    for (const order of [incoming, other]) {
      if (order.id) fill(game, order, size, other.price, order === other);
      else order.left -= size;
    }
    if (!other.id && other.left === 0) game.book[other.side].shift();
  }
}

// The middle between the best buyer and the best seller in the crowd. Your own orders don't
// count, so you can't move the price by placing one.
const middle = ({ book, fair }) => (book.buy.length && book.sell.length ? (book.buy[0].price + book.sell[0].price) / 2 : fair);

// --- Your orders ---

const waiting = (game, id) => game.orders.find((order) => order.id === id && order.state === 'waiting');

function addOrder(game, { side, type, size, price = null, take = null, loss = null, role = null }) {
  const came = game.count++;
  // slip: how far the price you got is from the one you asked for, once some of it has filled
  const order = { id: game.orders.length + 1, side, type, size, left: size, price, take, loss, role, came, placed: game.minute, slip: null, state: 'waiting' };
  game.orders.push(order);
  return order;
}

function cancelOrder(game, order, why) {
  order.state = 'canceled';
  if (order.role in game.exits) game.exits[order.role] = null;
  game.events.push({ minute: game.minute, what: 'canceled', order: order.id, why });
}

// A stop that goes off becomes a market order, so it takes whatever price it finds.
function goOff(game, order) {
  game.events.push({ minute: game.minute, what: 'stop', order: order.id, price: order.price });
  order.type = 'market';
}

// Let each of yours that can trade right now do so, the earliest first. A fill can bring new
// orders, and those get their turn too. A market order that finds too few contracts keeps
// waiting for more.
function matchYours(game) {
  const tried = new Set();
  for (;;) {
    const [order] = waitingOrders(game).filter(({ id, type }) => type !== 'stop' && !tried.has(id)).sort((a, b) => a.came - b.came);
    if (!order) return;
    tried.add(order.id);
    trade(game, order, order.type === 'market' ? SIGN[order.side] * Infinity : order.price);
  }
}

// waited: whether your order was the one waiting, so it got its own price and paid no gap
function fill(game, order, size, price, waited) {
  const first = order.slip === null;
  order.slip ??= order.price === null ? 0 : price - order.price;
  order.left -= size;
  if (order.left === 0) order.state = 'filled';
  const before = Math.sign(game.position);
  const profit = addToPosition(game, SIGN[order.side] * size, price);
  const fee = game.terms.fee * size;
  game.cash += profit - fee;
  game.fees += fee;
  game.fills.push({ minute: game.minute, order: order.id, side: order.side, size, price, fee, profit, role: order.role, waited });

  // New contracts bring their own exits, as far from the price you got as you planned. The rest of
  // the same order doesn't bring them again, because you may have moved them by then. Once you're
  // out, or on the other side, the old ones go.
  if (Math.sign(game.position) !== before) game.exits = { take: null, loss: null };
  if (!order.role && Math.sign(game.position) === SIGN[order.side] && (first || before !== SIGN[order.side])) {
    for (const exit of ['take', 'loss']) if (order[exit] !== null) game.exits[exit] = order[exit] + order.slip;
  }
  matchExits(game);
}

// Add contracts to your position, or take some away, and return the profit on those it closed
function addToPosition(game, change, price) {
  const closing = Math.sign(change) === -Math.sign(game.position) ? -Math.sign(change) * Math.min(Math.abs(change), Math.abs(game.position)) : 0;
  // Their share of what the position cost. Rounding to whole dollars leaves the rest with the others.
  const share = closing === game.position ? game.basis : Math.round((game.basis * closing) / game.position);
  const opening = change + closing;
  game.position += change;
  game.basis += opening * price - share;
  return closing * price - share;
}

// --- Take-profit and stop-loss ---
//
// They're linked. Both always cover exactly the contracts you hold, so when one fills, the
// other shrinks by as much, and disappears with the last contract. An order that closes
// everything never does more than that either.

// Is an order already getting you out at any price?
const isClosing = (game) => waitingOrders(game).some(({ role, type }) => role && type === 'market');

function setExits(game, { take = null, loss = null }) {
  game.exits = { take, loss };
  matchExits(game);
}

function matchExits(game) {
  const held = Math.abs(game.position);
  const side = game.position > 0 ? 'sell' : 'buy';
  for (const order of waitingOrders(game)) {
    if (order.role !== 'close' && order.role !== 'forced') continue;
    if (!held || order.side !== side) cancelOrder(game, order, 'linked');
    else order.left = Math.min(order.left, held);
  }
  for (const [role, type] of [['take', 'limit'], ['loss', 'stop']]) {
    const price = game.exits[role];
    const order = game.orders.find((other) => other.role === role && other.state === 'waiting');
    // One that has already gone off is closing the position, so it only changes in size.
    const fits = order && order.side === side && (order.price === price || order.type === 'market');
    if (order && (!held || !fits)) cancelOrder(game, order, held ? 'replaced' : 'linked');
    if (!held || (price === null && !fits)) continue;
    game.exits[role] = price;
    if (!fits) addOrder(game, { side, type, size: held, price, role });
    else if (order.left !== held) {
      if (order.left < held) order.came = game.count++; // more contracts go to the back of the line
      order.size += held - order.left;
      order.left = held;
    }
  }
}

// --- Running out of margin ---

// Each contract ties up some of your money. When your account is worth less than half of that,
// everything is closed at whatever price there is.
function checkMargin(game) {
  if (!game.position || accountWorth(game) >= KEEP * marginUsed(game)) return;
  if (waitingOrders(game).some(({ role }) => role === 'forced')) return;
  game.events.push({ minute: game.minute, what: 'forced', position: game.position, worth: accountWorth(game), needed: KEEP * marginUsed(game) });
  for (const order of waitingOrders(game)) cancelOrder(game, order, 'forced');
  addOrder(game, { side: game.position > 0 ? 'sell' : 'buy', type: 'market', size: Math.abs(game.position), role: 'forced' });
  matchYours(game);
}

const copyAll = (orders) => orders.map((order) => ({ ...order }));

const copy = (game) => ({
  ...game, book: { buy: copyAll(game.book.buy), sell: copyAll(game.book.sell) }, orders: copyAll(game.orders), exits: { ...game.exits },
  fills: [...game.fills], events: [...game.events], log: [...game.log], prices: [...game.prices], volumes: [...game.volumes],
});
