// Plays hundreds of random games on the Desk and checks after every step that nothing breaks its
// promises. The money is counted again here, from the fills alone and in another way.
// Run with: node --test "tests/*.mjs"
//
// Every game is played once. What goes wrong is written down under the promise it breaks, so each
// test at the end speaks for one promise.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { visitorsAt } from '../site/desk/crowd.js';
import {
  accountWorth, act, advance, AT_FILL, averageEntry, KEEP, marginUsed, openDesk, preview, priceNow, problemWith, replay, roomFor,
  skip, START, waitingOrders,
} from '../site/desk/engine.js';
import { minutesIn, reveal } from '../site/desk/known.js';
import { decisions } from '../site/desk/story.js';
import { seededRandom } from '../site/js/random.js';
import { strange } from './pretend_desk.mjs';

const GAMES = 240;
const BOLD = 5; // in 1 game of so many, contracts are so cheap that you can hold more than the crowd wants
const BELOW = 6; // and in 1 of so many, prices are below zero for a good part of the day
const SIGN = { buy: 1, sell: -1 };
const FOLDER = new URL('../site/data/desk/', import.meta.url);

const PROMISES = {
  money: 'cash, fees and position add up to the dollar, counted from the fills alone',
  entry: 'the average entry is right, except for the rounding to whole dollars',
  orders: 'an order never fills beyond its size, and never again once it has filled or was canceled',
  limits: 'a limit order never gets a worse price than its limit, and a stop never trades before it goes off',
  exits: 'the take-profit and the stop-loss always cover exactly what you hold',
  closing: 'an exit or a close never opens a position, and never turns one around',
  margin: 'nothing opens beyond your money, and too little margin always closes everything',
  waiting: 'an order that could trade with the crowd never just waits, and neither does a stop that the price has passed',
  book: 'the book is in order, and its two sides never cross',
  refused: 'an action is refused exactly when problemWith gives a reason',
  preview: 'the preview of an order that fills at once is what it costs',
  crowd: 'the same prices and the same visitors come, whatever you do',
  midnight: 'midnight cancels what waits, pays every contract, and ends the game',
  again: 'the saved list of actions gives the same game, in one go or in small steps',
  untouched: 'no move changes the game it was given',
};
const broken = Object.fromEntries(Object.keys(PROMISES).map((name) => [name, []]));

// How often the rare things came up. Without them the games would prove little.
const seen = { actions: 0, refused: 0, moves: 0, stops: 0, 'partial fills': 0, 'turned around': 0, 'forced closes': 0, 'closes that waited': 0, 'canceled for money': 0, 'accounts below $0': 0, 'prices below $0': 0 };

function deepFreeze(thing) {
  if (thing && typeof thing === 'object' && !Object.isFrozen(thing)) Object.values(Object.freeze(thing)).forEach(deepFreeze);
  return thing;
}

// --- A player who tries everything ---

// Prices are on steps of 5 cents, except for a few that have to be refused. Adding 0 turns -0 into 0.
// A bold player mostly builds up one side, to more than the crowd can take at once, and then wants out.
function someAction(random, game, bold) {
  if (bold && random() < 0.8) {
    return Math.abs(game.position) < 220 ? { do: 'place', side: bold, type: 'market', size: 20 } : { do: 'close' };
  }
  const pick = (list) => list[Math.floor(random() * list.length)];
  const sign = Math.sign(game.position);
  const near = (from, reach) => 5 * Math.round((from + reach * game.terms.usual) / 5) + (random() < 0.02 ? 1 : 0);
  const far = () => 0.002 + random() ** 2 * 0.2;
  const exitsFrom = (from, way) => ({ take: random() < 0.5 ? null : near(from, way * far()), loss: random() < 0.4 ? null : near(from, -way * far()) });
  const order = pick([{ id: 1 }, ...waitingOrders(game).slice(-6)]);
  const kind = random();

  if (kind < 0.62) {
    const side = pick(['buy', 'sell']);
    const type = pick(['market', 'market', 'limit', 'limit', 'limit', 'stop']);
    const way = type === 'limit' ? -SIGN[side] : SIGN[side];
    // Most limits wait near the price, some are past it. A few stops are on the wrong side.
    const price = type === 'market' ? null : near(priceNow(game), random() < 0.2 ? -way * far() : way * far() * pick([0.05, 0.3, 1]));
    const room = roomFor(game, side);
    const size = pick([1, 2, Math.ceil(random() * 9), Math.ceil(random() * room), room, room + 1, Math.floor(random() * 3)]);
    return { do: 'place', side, type, size, price, ...exitsFrom(price ?? priceNow(game), SIGN[side]) };
  }
  if (kind < 0.78) return { do: 'move', id: order.id, price: near(random() < 0.5 ? priceNow(game) : order.price ?? 0, (random() - 0.5) * far()) };
  if (kind < 0.86) return { do: 'cancel', id: order.id };
  if (kind < 0.94) return { do: 'exits', ...exitsFrom(priceNow(game), sign || 1) };
  return { do: 'close' };
}

// --- Counting again ---

// A separate count for each game. It only uses what the fills say, never the engine's cash or basis.
const newCount = () => ({
  position: 0, paid: 0, fees: 0, // paid: what you paid for contracts, minus what you got for them
  average: 0, closes: 0, // the average entry, and how many fills took contracts off
  filled: new Map(), over: new Set(), // contracts filled for each order, and the orders that are done
  off: new Set(), // stops that went off
  fills: 0, events: 0, // how many of the game's fills and events are counted already
});

// What the account is worth when a contract is worth `now`
const worthOf = (count, now) => START - count.paid - count.fees + count.position * now;

// Was this fill allowed at all? `opening` is how many of its contracts are new, and don't close old ones.
function checkFill(count, game, fill, opening, wrong) {
  const { order: id, minute, side, size, price, role, fee } = fill;
  const { type, size: ordered, price: asked } = game.orders[id - 1];
  const filled = (count.filled.get(id) ?? 0) + size;
  if (!Number.isInteger(size) || size < 1 || filled > ordered) wrong('orders', `order ${id} filled ${filled} of ${ordered}`);
  if (count.over.has(id)) wrong('orders', `order ${id} filled after it was over`);
  if (type === 'limit' && SIGN[side] * (asked - price) < 0) wrong('limits', `order ${id} got ${price} for ${asked}`);
  if (type === 'stop' || (type === 'market' && asked !== null && !count.off.has(id))) wrong('limits', `stop ${id} traded before it went off`);
  if (role && opening) wrong('closing', `a ${role} order for ${size} at a position of ${count.position}`);
  if (fee !== size * game.terms.fee) wrong('money', `a fee of ${fee} for ${size}`);

  // A new contract needs 80% of its margin when it fills. The account counts at the middle price of
  // that minute, or of the one before when a visitor came first.
  const after = Math.abs(count.position + SIGN[side] * size);
  const worth = Math.max(worthOf(count, game.prices[minute - 1]), worthOf(count, game.prices[minute]));
  if (opening && after * AT_FILL * game.terms.margin > worth) wrong('margin', `${after} contracts with ${worth}`);
}

function countFill(count, game, fill, wrong) {
  const { order: id, side, size, price } = fill;
  const held = Math.abs(count.position);
  const closing = Math.sign(count.position) === -SIGN[side] ? Math.min(held, size) : 0;
  const opening = size - closing;
  checkFill(count, game, fill, opening, wrong);

  if (opening) {
    const kept = closing ? 0 : held; // after turning around, nothing is left of the old position
    count.average = (count.average * kept + price * opening) / (kept + opening);
  }
  count.position += SIGN[side] * size;
  count.paid += SIGN[side] * size * price;
  count.fees += size * game.terms.fee;
  count.closes += closing ? 1 : 0;
  count.filled.set(id, (count.filled.get(id) ?? 0) + size);
  if (closing && opening) seen['turned around'] += 1;
  if (game.orders[id - 1].state === 'waiting') seen['partial fills'] += 1;
}

// Everything that happened since the last look
function countNews(count, game, wrong) {
  const events = game.events.slice(count.events);
  for (const { order: id, minute } of events.filter(({ what }) => what === 'stop')) {
    const { side, price } = game.orders[id - 1];
    if (SIGN[side] * (game.prices[minute] - price) < 0) wrong('limits', `stop ${id} at ${price} went off at ${game.prices[minute]}`);
    count.off.add(id);
  }
  for (const fill of game.fills.slice(count.fills)) countFill(count, game, fill, wrong);
  Object.assign(count, { fills: game.fills.length, events: game.events.length });
  seen.stops += events.filter(({ what }) => what === 'stop').length;
  seen['forced closes'] += events.filter(({ what }) => what === 'forced').length;
  seen['canceled for money'] += events.filter(({ why }) => why === 'money').length;
}

// --- The promises ---

function checkMoney(count, game, wrong) {
  const { position, cash, basis, fees } = game;
  if (position !== count.position || fees !== count.fees) wrong('money', `position ${position}, fees ${fees}`);
  if (accountWorth(game) !== worthOf(count, priceNow(game))) wrong('money', `worth ${accountWorth(game)} instead of ${worthOf(count, priceNow(game))}`);
  if (![cash, basis, fees].every(Number.isInteger) || (!position && basis)) wrong('money', `cash ${cash}, basis ${basis}`);
  // Every close can round away half a dollar.
  if (position && Math.abs(averageEntry(game) - count.average) * Math.abs(position) > count.closes / 2 + 1e-6) wrong('entry', `${averageEntry(game)} instead of ${count.average}`);
}

function checkOrders(count, game, wrong) {
  for (const { id, state, role, size, left } of game.orders) {
    const all = (count.filled.get(id) ?? 0) + left;
    // Only an order that closes everything can get smaller, when something else closed a part.
    const fits = role === 'close' || role === 'forced' ? all <= size : all === size;
    if (!fits || left < 0 || (state === 'filled') !== (left === 0)) wrong('orders', `order ${id}, ${state}, has ${left} left of ${size}`);
    if (state !== 'waiting') count.over.add(id);
  }
}

function checkExits(game, wrong) {
  const held = Math.abs(game.position);
  const getsOut = ({ side }) => SIGN[side] === -Math.sign(game.position);
  const waiting = waitingOrders(game);
  for (const role of ['take', 'loss']) {
    const own = waiting.filter((order) => order.role === role);
    const [exit] = own;
    if (!exit && game.exits[role] !== null) wrong('exits', `no ${role} order for ${game.exits[role]}`);
    if (exit && (own.length > 1 || !getsOut(exit) || exit.left !== held)) wrong('exits', `a ${role} order for ${exit.left} at a position of ${game.position}`);
    if (exit && exit.type !== 'market' && exit.price !== game.exits[role]) wrong('exits', `a ${role} order at ${exit.price} instead of ${game.exits[role]}`);
  }
  for (const order of waiting.filter(({ role }) => role === 'close' || role === 'forced')) {
    if (!getsOut(order) || order.left > held) wrong('closing', `closing ${order.left} at a position of ${game.position}`);
    seen['closes that waited'] += 1;
  }
}

function checkBook(game, wrong) {
  const { buy, sell } = game.book;
  const inOrder = (side, sign) => side.every(({ price, left, came }, i) => {
    const better = i ? sign * (side[i - 1].price - price) : 1;
    return left > 0 && (better > 0 || (better === 0 && side[i - 1].came < came));
  });
  if (!inOrder(buy, 1) || !inOrder(sell, -1) || buy[0]?.price >= sell[0]?.price) wrong('book', `${buy[0]?.price} and ${sell[0]?.price}`);
  if (game.prices.length !== game.minute + 1 || game.volumes.length !== game.minute + 1) wrong('book', `${game.prices.length} prices`);
  for (const { id, side, type, price } of waitingOrders(game)) {
    const other = side === 'buy' ? sell[0] : buy[0];
    if (other && (type === 'market' || (type === 'limit' && SIGN[side] * (price - other.price) >= 0))) wrong('waiting', `order ${id} at ${price} against ${other.price}`);
  }
}

// At the end of a minute, stops that the price has passed are gone, and so is a position without enough margin.
function checkMinute(game, wrong) {
  const waiting = waitingOrders(game);
  for (const { id, side, type, price, placed } of waiting) {
    if (type === 'stop' && placed < game.minute && SIGN[side] * (priceNow(game) - price) >= 0) wrong('waiting', `stop ${id} at ${price} with the price at ${priceNow(game)}`);
  }
  const short = !game.over && game.position && accountWorth(game) < KEEP * marginUsed(game);
  if (short && !waiting.some(({ role }) => role === 'forced')) wrong('margin', `worth ${accountWorth(game)} at a position of ${game.position}`);
  if (accountWorth(game) < 0) seen['accounts below $0'] += 1;
  if (priceNow(game) < 0) seen['prices below $0'] += 1;
}

function checkStep(count, game, wrong) {
  countNews(count, game, wrong);
  if (!game.over) checkMoney(count, game, wrong);
  checkOrders(count, game, wrong);
  checkExits(game, wrong);
  checkBook(game, wrong);
}

// The preview, for an order that filled completely in the same moment. Another market order that was
// already waiting could have filled along with it, so those are left out.
function checkPreview(before, action, after, wrong) {
  const order = after.orders[before.orders.length];
  if (action.do !== 'place' || order.state !== 'filled' || waitingOrders(before).some(({ type }) => type === 'market')) return;
  const cost = accountWorth(before) - accountWorth(after);
  if (preview(before, action).cost !== cost) wrong('preview', `${preview(before, action).cost} instead of ${cost} for ${JSON.stringify(action)}`);
}

function checkMidnight(count, game, day, wrong) {
  const { pays } = reveal(day, minutesIn(day));
  const { position, fee } = game.events.at(-1);
  const held = Math.abs(count.position);
  const cash = worthOf(count, pays) - held * day.terms.fee;
  if (position !== count.position || fee !== held * day.terms.fee) wrong('midnight', `${position} settled instead of ${count.position}`);
  if (game.cash !== cash || accountWorth(game) !== cash || game.pays !== pays) wrong('midnight', `cash ${game.cash} instead of ${cash}`);
  if (game.position || game.basis || waitingOrders(game).length) wrong('midnight', 'something is still open');
  if (problemWith(game, { do: 'close' }) !== 'over' || advance(game, day).minute !== game.minute) wrong('midnight', 'it went on');
  const shares = decisions(game).reduce((sum, { share }) => sum + share, 0);
  if (Math.abs(shares - (cash - START)) > 1e-6) wrong('midnight', `the decisions add up to ${shares} instead of ${cash - START}`);

  const yours = new Map(); // the contracts you traded in each minute, which are part of its volume
  for (const { minute, size } of game.fills) yours.set(minute, (yours.get(minute) ?? 0) + size);
  for (const [minute, size] of yours) if (size > game.volumes[minute]) wrong('book', `you traded ${size} of ${game.volumes[minute]} in minute ${minute}`);
}

// The same game from its saved list. Now time passes in one go from each action to the next.
function checkReplay(game, day, wrong) {
  const saved = JSON.parse(JSON.stringify(game.log));
  try {
    assert.deepEqual(replay(day, game.seed, saved, game.minute), game);
  } catch {
    wrong('again', `${saved.length} actions`);
  }
}

// --- One game ---

// Who came in the last minute. A game in which you do nothing has to bring the same ones.
const visitorsOf = (game) => JSON.stringify(visitorsAt(game.minute, game, game.mood, game.seed));

function playOne(day, seed, bold = null) {
  const random = seededRandom(seed * 7919);
  const count = newCount();
  let game = deepFreeze(openDesk(day, seed));
  let idle = game;
  let halfway = false;
  const wrong = (promise, what) => broken[promise].push(`game ${seed}, minute ${game.minute}: ${what}`);

  // The next game, or null when the move was refused. A frozen game can't be written to, so a move
  // that tries gives another kind of error.
  const next = (move) => {
    try {
      return deepFreeze(move());
    } catch (error) {
      if (!(error instanceof RangeError)) wrong('untouched', error.message);
      return null;
    }
  };

  while (!game.over) {
    for (let tries = Math.floor(random() * 4); tries > 0; tries--) {
      const action = deepFreeze(someAction(random, game, bold));
      const problem = problemWith(game, action);
      const after = next(() => act(game, action));
      if ((after === null) !== (problem !== null)) wrong('refused', `${JSON.stringify(action)}, and the problem is ${problem}`);
      seen[after ? 'actions' : 'refused'] += 1;
      if (!after) continue;
      if (action.do === 'move') seen.moves += 1;
      checkPreview(game, action, after, wrong);
      game = after;
      checkStep(count, game, wrong);
    }
    if (!halfway && game.minute > 800) {
      halfway = true;
      checkReplay(game, day, wrong);
    }

    const minutes = random() < 0.05 ? 60 : 1 + Math.floor(random() * 20);
    const later = next(() => (random() < 0.05 ? skip(game, day) : advance(game, day, minutes)));
    if (!later) return;
    idle = advance(idle, day, later.minute - game.minute);
    game = later;
    checkStep(count, game, wrong);
    checkMinute(game, wrong);
    if (idle.fair !== game.fair || visitorsOf(idle) !== visitorsOf(game)) wrong('crowd', `${visitorsOf(game)} instead of ${visitorsOf(idle)}`);
  }
  checkMidnight(count, game, day, wrong);
  checkReplay(game, day, wrong);
}

// --- The games ---

const withPrices = (day, change) => ({ ...day, ...Object.fromEntries(['auction', 'quarters', 'prices'].map((name) => [name, day[name].map(change)])) });

for (let seed = 1; seed <= GAMES; seed++) {
  let day = strange(seed, [96, 96, 92, 100][seed % 4]);
  if (seed % BELOW === 0) day = withPrices(day, (price) => price - day.prices[40]);
  if (seed % BOLD === 0) {
    // Such a day has to be calm, or the first jump would end the game.
    day = withPrices(day, (price) => Math.round(1000 + (price - day.prices[40]) / 30));
    day.terms = { usual: 1000, halfGap: 5, fee: 10, margin: 20 };
  }
  playOne(deepFreeze(day), seed, seed % BOLD ? null : ['buy', 'sell'][seed % 2]);
}

const real = !existsSync(new URL('index.json', FOLDER)) ? [] : [59, 216, 1, 2, 3, 4, 5, 6, 7, 8];
for (const number of real) playOne(deepFreeze(JSON.parse(readFileSync(new URL(`${number}.json`, FOLDER), 'utf8'))), 1000 + number);

for (const [name, says] of Object.entries(PROMISES)) {
  test(says, () => assert.deepEqual(broken[name].slice(0, 5), [], `${broken[name].length} times`));
}

test('the games were wild enough to mean something', (t) => {
  t.diagnostic(Object.entries(seen).map(([name, count]) => `${name} ${count}`).join(', '));
  assert.ok(seen.actions > 5000 && Object.values(seen).every((count) => count >= 15), JSON.stringify(seen));
});
