// Checks the Desk's orders, fills and money with numbers you can work out by hand. Random games are
// in test_desk_games.mjs, and what's known when is in test_desk_known.mjs.
// Run with: node --test "tests/*.mjs"
//
// Prices are whole cents and money is in dollars. A contract is 100 MWh, so 1 cent is $1 for each
// one. Unless a test says otherwise a contract is worth 3000 all day, half the gap is 15, the fee is
// 30, and each contract ties up $1,000 of your $10,000.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CALM, makersWant, visitorsAt } from '../site/desk/crowd.js';
import {
  accountWorth, act, advance, averageEntry, ladder, marginUsed, openDesk, openProfit, preview, priceNow, problemWith, replay,
  roomFor, skip, START, waitingOrders,
} from '../site/desk/engine.js';
import { flat, gap, pretend, steps, strange } from './pretend_desk.mjs';

const place = (side, type, size, more = {}) => ({ do: 'place', side, type, size, ...more });
const exits = (take, loss) => ({ do: 'exits', take, loss });
const close = { do: 'close' };
const JUMP = 600; // 10 AM, when the price of a gap() day jumps

// A book that's easy to add up: [price, contracts], best price first
const QUIET = { buy: [[2985, 5], [2980, 7], [2975, 9]], sell: [[3015, 5], [3020, 7], [3025, 9]] };

// The same game with another book. It lasts until the next minute, when the makers put their own
// orders back.
function withBook(game, book) {
  const line = (side) => book[side].map(([price, left], i) => ({ side, price, left, came: i }));
  const middle = (book.buy[0][0] + book.sell[0][0]) / 2;
  return { ...game, book: { buy: line('buy'), sell: line('sell') }, prices: [...game.prices.slice(0, -1), middle], mood: CALM, net: 0 };
}
const start = (day = pretend()) => withBook(openDesk(day, 1), QUIET);

// Go to a minute, with a crowd that has forgotten its last trades. When the price then jumps by 3%
// of the usual price or more, the makers stand 2 or 3 half gaps away, and no visitor goes that far.
const go = (game, day, minute) => advance({ ...advance(game, day, minute - 1 - game.minute), mood: CALM, net: 0 }, day);

// One minute in which exactly these visitors come, such as ['sell', 4]. Each accepts any price up to
// half the gap from the fair one. The seed decides who comes, so this looks for one that brings them.
function meet(game, day, ...wanted) {
  const minute = game.minute + 1;
  const about = { ...game, quarter: Math.floor(minute / 15) };
  for (let seed = 1; seed < 1e6; seed++) {
    const came = visitorsAt(minute, about, CALM, seed);
    const fits = came.length === wanted.length && came.every(({ side, size, limit }, i) => side === wanted[i][0] && size === wanted[i][1] && Math.abs(limit - game.fair) >= game.terms.halfGap);
    if (fits && makersWant('buy', about, CALM, seed)[0].size >= 4) return advance({ ...game, seed, mood: CALM, net: 0 }, day);
  }
  throw new Error('No seed brings these visitors.');
}

const fillsOf = (game) => game.fills.map(({ side, size, price }) => [side, size, price]);
const exitsOf = (game) => waitingOrders(game).filter(({ role }) => role === 'take' || role === 'loss').map(({ role, side, type, left, price }) => [role, side, type, left, price]);
const orderOf = (game, id) => game.orders.find((order) => order.id === id);
const whyGone = (game, id) => game.events.find(({ what, order }) => what === 'canceled' && order === id)?.why;
const soldIn = (game) => game.fills.reduce((sum, { side, size }) => sum + (side === 'sell' ? size : 0), 0);

// --- Market and limit orders ---

test('a big market order walks through several prices', () => {
  // 5 at 3015, 7 at 3020 and 3 of the 9 at 3025: 15,075 + 21,140 + 9,075 = 45,290
  const game = act(start(pretend({ terms: { margin: 500 } })), place('buy', 'market', 15));
  assert.deepEqual(fillsOf(game), [['buy', 5, 3015], ['buy', 7, 3020], ['buy', 3, 3025]]);
  assert.deepEqual([game.position, game.basis, game.fees, game.cash], [15, 45290, 450, 9550]);
  assert.equal(averageEntry(game), 45290 / 15);
  // At the middle price of 3000 they're worth 45,000. So you're down 290 for the gap, and 450 in fees.
  assert.deepEqual([openProfit(game), accountWorth(game)], [-290, 10000 - 290 - 450]);
  assert.deepEqual(ladder(game, 'sell', 1), [{ price: 3025, crowd: 6, yours: 0 }]);
});

test('a limit order takes what is cheap enough, and waits with the rest', () => {
  // 5 at 3015 and 7 at 3020 are within the limit. The 9 at 3025 aren't.
  const game = act(start(pretend({ terms: { margin: 500 } })), place('buy', 'limit', 14, { price: 3020 }));
  assert.deepEqual(fillsOf(game), [['buy', 5, 3015], ['buy', 7, 3020]]);
  assert.deepEqual(ladder(game, 'buy', 2), [{ price: 3020, crowd: 0, yours: 2 }, { price: 2985, crowd: 5, yours: 0 }]);
  assert.equal(priceNow(game), 3000); // your own waiting order doesn't move the price
});

test('a limit order waits behind earlier orders at its price, and fills in parts', () => {
  // The crowd's 4 at 2985 came first, and you want 5. A seller of 4 takes those, and a seller of 3
  // gets to yours. A minute later a seller of 2 brings the rest.
  const day = pretend();
  let game = withBook(openDesk(day, 1), { buy: [[2985, 4]], sell: [[3015, 5]] });
  game = meet(act(game, place('buy', 'limit', 5, { price: 2985 })), day, ['sell', 4], ['sell', 3]);
  assert.deepEqual(fillsOf(game), [['buy', 3, 2985]]);
  assert.deepEqual([orderOf(game, 1).state, orderOf(game, 1).left, game.position], ['waiting', 2, 3]);
  game = meet(game, day, ['sell', 2]);
  assert.deepEqual(fillsOf(game), [['buy', 3, 2985], ['buy', 2, 2985]]);
  assert.deepEqual([orderOf(game, 1).state, orderOf(game, 1).left], ['filled', 0]);
  assert.deepEqual([game.basis, game.cash], [5 * 2985, 10000 - 5 * 30]);
});

test('a better price goes before an earlier one', () => {
  const day = pretend();
  let game = act(start(day), place('buy', 'limit', 2, { price: 2985 }));
  game = act(game, place('buy', 'limit', 2, { price: 2990 })); // later, but it pays more
  game = meet(game, day, ['sell', 2]);
  assert.deepEqual(game.fills.map(({ order, size, price }) => [order, size, price]), [[2, 2, 2990]]);
});

test('at the same price, your earlier order fills first', () => {
  const day = pretend();
  let game = act(start(day), place('buy', 'limit', 2, { price: 2990 }));
  game = meet(act(game, place('buy', 'limit', 2, { price: 2990 })), day, ['sell', 3]);
  assert.deepEqual(game.fills.map(({ order, size }) => [order, size]), [[1, 2], [2, 1]]);
});

test('you never trade with yourself', () => {
  // You offer 3 at 3005, the best price there is. Your own market order still buys from the crowd.
  let game = act(start(), place('sell', 'limit', 3, { price: 3005 }));
  game = act(game, place('buy', 'market', 3));
  assert.deepEqual(fillsOf(game), [['buy', 3, 3015]]);
  assert.equal(orderOf(game, 1).left, 3);
});

test('when a new price passes your limit order, you get your own price', () => {
  // It falls from 3000 to 2700. Everyone who now wants to sell for less meets your 2950 first.
  const day = gap(2700);
  const game = go(act(start(day), place('buy', 'limit', 3, { price: 2950 })), day, JUMP);
  assert.deepEqual([fillsOf(game), game.fills[0].minute], [[['buy', 3, 2950]], JUMP]);
  assert.equal(openProfit(game), 3 * (2700 - 2950));
});

test('a market order that finds too few contracts waits for more', () => {
  const day = pretend({ terms: { margin: 200 } });
  let game = act(start(day), place('buy', 'market', 25)); // the book has 5 + 7 + 9 = 21
  assert.deepEqual([game.position, orderOf(game, 1).left, orderOf(game, 1).state], [21, 4, 'waiting']);
  assert.equal(problemWith(game, { do: 'move', id: 1, price: 3000 }), 'gone'); // it has no price to move
  assert.equal(problemWith(game, { do: 'cancel', id: 1 }), null);
  game = advance(game, day);
  assert.deepEqual([game.position, orderOf(game, 1).state], [25, 'filled']);
});

// --- Stops ---

test('a price that jumps past a stop-loss gets you out at the worse price', () => {
  // You buy 2 at 3015, with a stop at 2900. The price jumps from 3000 to 2700. That's 10% of the
  // usual price, so the makers stand 3 half gaps away: 2700 - 45 = 2655.
  const day = gap(2700);
  let game = go(act(start(day), place('buy', 'market', 2, { loss: 2900 })), day, JUMP - 1);
  assert.equal(game.position, 2);
  game = go(game, day, JUMP);
  assert.deepEqual(fillsOf(game).at(-1), ['sell', 2, 2655]);
  assert.deepEqual([game.position, game.cash], [0, 10000 + 2 * (2655 - 3015) - 4 * 30]);
  assert.deepEqual(game.events, [{ minute: JUMP, what: 'stop', order: 2, price: 2900 }]);
});

test('an entry stop buys once the price has risen to it, and not before', () => {
  // The stop is at 3100. The price goes to 3040, and later to 3130. That second move is 3% of the
  // usual price, so the makers stand 2 half gaps away: 3130 + 30 = 3160.
  const day = pretend({ prices: steps([3000, 30], [3040, 10], [3130, 56]) });
  let game = go(act(start(day), place('buy', 'stop', 2, { price: 3100 })), day, JUMP - 1);
  assert.deepEqual([game.position, orderOf(game, 1).state], [0, 'waiting']);
  game = go(game, day, JUMP);
  assert.deepEqual(fillsOf(game), [['buy', 2, 3160]]);
});

test('an entry stop can sell short, and its exits stay as far from the price it gets as planned', () => {
  // The stop was at 2950, and the price falls from 3000 to 2700. The best buyer is at 2655, which is
  // 295 lower. So the take-profit goes from 2500 to 2205, and the stop-loss from 3000 to 2705.
  const day = gap(2700);
  const game = go(act(start(day), place('sell', 'stop', 3, { price: 2950, take: 2500, loss: 3000 })), day, JUMP);
  assert.deepEqual([fillsOf(game), game.position, game.basis], [[['sell', 3, 2655]], -3, -3 * 2655]);
  assert.deepEqual(exitsOf(game), [['take', 'buy', 'limit', 3, 2205], ['loss', 'buy', 'stop', 3, 2705]]);
});

test('a jump past an entry stop and its take-profit does not sell for less than the crowd pays', () => {
  // The stop at 3050 buys at 3300 + 45 = 3345, or 295 higher. The best buyer pays 3300 - 45 = 3255,
  // so the old take-profit at 3100 would give 155 away.
  const day = gap(3300);
  let game = go(act(start(day), place('buy', 'stop', 3, { price: 3050, take: 3100, loss: 3000 })), day, JUMP);
  assert.deepEqual([fillsOf(game), game.exits], [[['buy', 3, 3345]], { take: 3395, loss: 3295 }]);
  game = advance(game, day, 60);
  assert.ok(game.fills.slice(1).every(({ price }) => price >= 3255));
});

// --- Take-profit and stop-loss, linked ---

const FIVE = act(start(), place('buy', 'market', 5, { take: 3100, loss: 2900 })); // orders 1, 2 and 3: 5 at 3015

test('a take-profit and a stop-loss cover what you hold', () => {
  assert.deepEqual(exitsOf(FIVE), [['take', 'sell', 'limit', 5, 3100], ['loss', 'sell', 'stop', 5, 2900]]);
  const short = act(start(), place('sell', 'market', 5, { take: 2900, loss: 3100 }));
  assert.deepEqual(exitsOf(short), [['take', 'buy', 'limit', 5, 2900], ['loss', 'buy', 'stop', 5, 3100]]);
});

test('when the take-profit fills in parts, the stop-loss shrinks with it and goes with the last contract', () => {
  // At 3010 the take-profit is the best price to buy at. A buyer of 2 comes, and then one of 3.
  const day = pretend();
  let game = act(start(day), place('buy', 'market', 5, { take: 3010, loss: 2900 }));
  game = meet(game, day, ['buy', 2]);
  assert.deepEqual(exitsOf(game), [['take', 'sell', 'limit', 3, 3010], ['loss', 'sell', 'stop', 3, 2900]]);
  game = meet(game, day, ['buy', 3]);
  assert.deepEqual([game.position, waitingOrders(game), game.exits, whyGone(game, 3)], [0, [], { take: null, loss: null }, 'linked']);
  assert.equal(game.cash, 10000 + 5 * (3010 - 3015) - 10 * 30);
});

test('when the stop-loss goes off, the take-profit is canceled', () => {
  const day = gap(2700);
  const game = go(act(start(day), place('buy', 'market', 3, { take: 3100, loss: 2900 })), day, JUMP);
  assert.deepEqual([game.position, orderOf(game, 2).state, whyGone(game, 2), waitingOrders(game)], [0, 'canceled', 'linked', []]);
});

test('after adding to a position, both exits cover all of it', () => {
  const more = act(withBook(FIVE, QUIET), place('buy', 'market', 4));
  assert.deepEqual(exitsOf(more), [['take', 'sell', 'limit', 9, 3100], ['loss', 'sell', 'stop', 9, 2900]]);
  // If the new contracts bring an exit of their own, that one counts for everything.
  const moved = act(withBook(FIVE, QUIET), place('buy', 'market', 4, { loss: 2950 }));
  assert.deepEqual(exitsOf(moved), [['take', 'sell', 'limit', 9, 3100], ['loss', 'sell', 'stop', 9, 2950]]);
});

test('selling a part by hand shrinks both exits', () => {
  const less = act(FIVE, place('sell', 'market', 2));
  assert.deepEqual([less.position, exitsOf(less)], [3, [['take', 'sell', 'limit', 3, 3100], ['loss', 'sell', 'stop', 3, 2900]]]);
});

test('closing by hand cancels both exits', () => {
  const game = act(FIVE, close); // 5 at 2985
  assert.deepEqual([game.position, game.basis, game.cash], [0, 0, 10000 + 5 * (2985 - 3015) - 10 * 30]);
  assert.deepEqual([waitingOrders(game), game.exits], [[], { take: null, loss: null }]);
});

test('after going from long to short, the old exits are gone and new ones cover what you are short', () => {
  // You own 5 and sell 8: 5 at 2985, and then 3 at 2980 that you didn't have.
  const bare = act(FIVE, place('sell', 'market', 8));
  assert.deepEqual([bare.position, bare.basis, exitsOf(bare)], [-3, -3 * 2980, []]);
  const game = act(FIVE, place('sell', 'market', 8, { take: 2800, loss: 3200 }));
  assert.deepEqual(exitsOf(game), [['take', 'buy', 'limit', 3, 2800], ['loss', 'buy', 'stop', 3, 3200]]);
  assert.equal(game.cash, 10000 + 5 * (2985 - 3015) - 13 * 30);
});

test('a waiting order brings its exits along as it fills', () => {
  // It waits for 5 at 2990. A seller of 2 comes, and then one of 3.
  const day = pretend();
  let game = act(start(day), place('buy', 'limit', 5, { price: 2990, take: 3050, loss: 2950 }));
  assert.deepEqual([exitsOf(game), game.exits], [[], { take: null, loss: null }]);
  game = meet(game, day, ['sell', 2]);
  assert.deepEqual(exitsOf(game), [['take', 'sell', 'limit', 2, 3050], ['loss', 'sell', 'stop', 2, 2950]]);
  game = meet(game, day, ['sell', 3]);
  assert.deepEqual(exitsOf(game), [['take', 'sell', 'limit', 5, 3050], ['loss', 'sell', 'stop', 5, 2950]]);
});

test('an exit you moved by hand stays there when the rest of the order fills', () => {
  // The first 2 contracts brought a stop-loss at 2950, and you moved it to 2970. Then 3 more come.
  const day = pretend();
  let game = act(start(day), place('buy', 'limit', 5, { price: 2990, take: 3050, loss: 2950 }));
  game = act(meet(game, day, ['sell', 2]), exits(3050, 2970));
  game = meet(game, day, ['sell', 3]);
  assert.deepEqual(exitsOf(game), [['take', 'sell', 'limit', 5, 3050], ['loss', 'sell', 'stop', 5, 2970]]);
});

test('an exit you cancel stays away, and the other one stays', () => {
  const game = act(FIVE, { do: 'cancel', id: 2 });
  assert.deepEqual([exitsOf(game), game.exits], [[['loss', 'sell', 'stop', 5, 2900]], { take: null, loss: 2900 }]);
  assert.deepEqual(exitsOf(act(withBook(game, QUIET), place('buy', 'market', 1))), [['loss', 'sell', 'stop', 6, 2900]]);
});

test('a limit order past the price never sets off its own stop-loss', () => {
  // The limit is 3100, the stop-loss 3050 and the price 3000. It buys at 3015, which is 85 better, so
  // the exits move down by 85 too. Dragging a waiting order past the price does the same.
  const day = pretend();
  const placed = act(start(day), place('buy', 'limit', 2, { price: 3100, take: 3200, loss: 3050 }));
  const waits = act(start(day), place('buy', 'limit', 2, { price: 2950, take: 3050, loss: 2900 }));
  for (const game of [placed, act(waits, { do: 'move', id: 1, price: 3100 })]) {
    assert.deepEqual([fillsOf(game), game.exits], [[['buy', 2, 3015]], { take: 3115, loss: 2965 }]);
    assert.deepEqual([advance(game, day, 10).position, advance(game, day, 10).events], [2, []]);
  }
});

// --- Selling short ---

test('you can sell short, and buy back cheaper', () => {
  // 3 sold at 2985 bring 8,955. The price falls to 2700, where the makers sell at 2745: that's 8,235.
  const day = gap(2700);
  let game = act(start(day), place('sell', 'market', 3));
  assert.deepEqual([game.position, game.basis, averageEntry(game), marginUsed(game)], [-3, -8955, 2985, 3000]);
  game = act(go(game, day, JUMP), close);
  assert.deepEqual(fillsOf(game).at(-1), ['buy', 3, 2745]);
  assert.deepEqual([game.position, game.basis, game.cash], [0, 0, 10000 + 8955 - 8235 - 6 * 30]);
});

test('closing in parts loses no cents', () => {
  // 5 at 3015 and 3 at 3020 cost 24,135. Selling 3 takes 3/8 of that, 9,050.625, as whole dollars.
  let game = act(start(), place('buy', 'market', 8));
  game = act(withBook(game, QUIET), place('sell', 'market', 3));
  assert.deepEqual([game.position, game.basis, game.fills.at(-1).profit], [5, 24135 - 9051, 3 * 2985 - 9051]);
  game = act(game, close); // the 2 left at 2985, and 3 at 2980
  assert.deepEqual([game.position, game.basis, game.cash], [0, 0, 10000 - 24135 + 5 * 2985 + 3 * 2980 - 16 * 30]);
});

// --- Margin ---

test('your money is enough for 10 contracts, counting the orders that already wait', () => {
  let game = start();
  assert.deepEqual([roomFor(game, 'buy'), roomFor(game, 'sell')], [10, 10]);
  game = act(game, place('buy', 'limit', 6, { price: 2950 }));
  assert.deepEqual([roomFor(game, 'buy'), roomFor(game, 'sell')], [4, 10]);
  assert.equal(problemWith(game, place('buy', 'market', 5)), 'money');
  game = act(game, place('buy', 'stop', 4, { price: 3100 }));
  assert.equal(problemWith(game, place('buy', 'limit', 1, { price: 2900 })), 'money');
  assert.equal(roomFor(act(game, { do: 'cancel', id: 1 }), 'buy'), 6); // canceling makes room again
});

test('an order for all the room you have is never cut short by its own costs', () => {
  // On an ordinary day that's 10. The first 5 cost 75 for the gap and 150 in fees, so by then the
  // account is below the $10,000 that all of them needed. The last 5 still have to fill.
  for (const side of ['buy', 'sell']) {
    const [day, far] = [pretend(), side === 'buy' ? 4000 : 2000];
    const all = (order) => act(start(day), { ...order, size: roomFor(start(day), side) });
    const atOnce = all(place(side, 'market'));
    const upToALimit = all(place(side, 'limit', 0, { price: far }));
    const inHalves = act(act(start(day), place(side, 'market', 5)), place(side, 'market', 4)); // the costs of 5 leave room for 4
    const waited = advance(all(place(side, 'limit', 0, { price: 3000 })), day, 300); // the best price there is
    assert.deepEqual([atOnce, upToALimit, inHalves, waited].map(({ position }) => Math.abs(position)), [10, 10, 9, 10]);
    for (const game of [atOnce, upToALimit, inHalves, waited]) assert.deepEqual(game.events, []);
  }
  // The same on 100 strange days, also in the minute of a jump, when the gap is at its widest
  for (let seed = 1; seed <= 100; seed++) {
    const day = strange(seed);
    const game = advance(openDesk(day, seed), day, 15 * (seed % 60));
    for (const side of ['buy', 'sell']) {
      const after = act(game, place(side, 'market', roomFor(game, side)));
      assert.deepEqual([Math.abs(after.position), after.events], [roomFor(game, side), game.events], `seed ${seed}`);
    }
  }
});

test('an order that waited is cut short when your account has really shrunk', () => {
  // You own 3 from 3015 and wait for 6 more at 1950. At 2000 the account is worth 10,000 - 45 - 90 -
  // 3 x 1,000 = 6,865. A contract needs 80% of its $1,000 when it fills, so that's enough for 8.
  const day = pretend({ prices: steps([3000, 40], [2000, 1], [1900, 55]) });
  let game = act(start(day), place('buy', 'market', 3));
  game = go(act(game, place('buy', 'limit', 6, { price: 1950 })), day, 615);
  assert.deepEqual([game.position, orderOf(game, 2).left, whyGone(game, 2)], [8, 1, 'money']);
});

test('getting out is always possible, and leaves room for the other side', () => {
  // 5 at 3015 cost 75 for the gap and 150 in fees. $9,775 is enough for 9, and you hold 5 of them.
  assert.deepEqual([roomFor(FIVE, 'buy'), roomFor(FIVE, 'sell')], [4, 14]);
  // At 2000 the account is worth 10,000 - 150 - 5 x 1,015 = 4,775. That's enough for 4, and you hold 5.
  const day = gap(2000);
  const game = go(act(start(day), place('buy', 'market', 5)), day, JUMP);
  assert.deepEqual([accountWorth(game), roomFor(game, 'buy'), roomFor(game, 'sell')], [4775, 0, 9]);
  assert.equal(problemWith(game, close), null);
});

test('an order that only closed when you placed it can not open more than your money allows', () => {
  // You own 9 and offer 18, which is accepted: 9 would close and 9 would be short. Then you close by
  // hand, and $9,150 is left. At 80% of $1,000 that's enough to be short 11, so the other 7 go.
  const day = gap(3100);
  let game = act(start(day), place('buy', 'market', 9));
  game = act(withBook(game, QUIET), place('sell', 'limit', 18, { price: 3050 }));
  game = act(game, close);
  assert.equal(game.cash, 10000 + 5 * (2985 - 3015) + 4 * (2980 - 3020) - 18 * 30);
  game = go(game, day, JUMP);
  assert.deepEqual([game.position, orderOf(game, 2).left, whyGone(game, 2)], [-11, 7, 'money']);
});

const TIGHT = { terms: { margin: 3000 } }; // 3 contracts tie up $9,000 of your $10,000, and half of that is $4,500

test('a long position is closed when the account falls below half its margin', () => {
  // 3 bought at 3015, and the price falls to 1100: 10,000 - 90 - 3 x 1,915 = 4,165. That's below 4,500.
  // The makers buy at 1100 - 45 = 1055, so you're left with 10,000 - 180 - 3 x 1,960 = 3,940.
  const day = gap(1100, TIGHT);
  const game = go(act(start(day), place('buy', 'market', 3, { take: 5000 })), day, JUMP);
  assert.deepEqual(game.events[0], { minute: JUMP, what: 'forced', position: 3, worth: 4165, needed: 4500 });
  assert.deepEqual(fillsOf(game).at(-1), ['sell', 3, 1055]);
  assert.deepEqual([game.position, game.cash, whyGone(game, 2)], [0, 3940, 'forced']);
  // You can go on, with what's left for 1 contract.
  assert.deepEqual([problemWith(game, place('buy', 'market', 1)), problemWith(game, place('buy', 'market', 2))], [null, 'money']);
});

test('a short position is closed when the account falls below half its margin', () => {
  // 3 sold at 2985, and the price rises to 4900: 10,000 - 90 - 3 x 1,915 = 4,165 again.
  // You buy them back at 4945, so you're left with 10,000 - 180 - 3 x 1,960 = 3,940.
  const day = gap(4900, TIGHT);
  const game = go(act(start(day), place('sell', 'market', 3)), day, JUMP);
  assert.deepEqual(fillsOf(game).at(-1), ['buy', 3, 4945]);
  assert.deepEqual([game.position, game.cash, game.fills.at(-1).role], [0, 3940, 'forced']);
});

test('an account with just enough is left alone', () => {
  // At 1215 it's worth 10,000 - 90 - 3 x 1,800 = 4,510.
  const day = gap(1215, TIGHT);
  const game = go(act(start(day), place('buy', 'market', 3)), day, JUMP);
  assert.deepEqual([game.position, accountWorth(game), game.events], [3, 4510, []]);
});

// 300 contracts at $20 of margin each. That's more than the crowd ever wants at once.
const MANY = { terms: { margin: 20, halfGap: 5, fee: 10 } };
const many = (day) => act(withBook(openDesk(day, 1), { buy: [[2995, 5]], sell: [[3005, 300]] }), place('buy', 'market', 300));

test('a forced close in a thin book goes on until everything is sold, and no further', () => {
  // 300 bought at 3005, for 3,000 in fees. At 2990 the account is worth 7,000 - 300 x 15 = 2,500, and
  // half the margin is 3,000. The crowd doesn't want 300 at once, so the rest waits.
  const day = gap(2990, MANY);
  let game = go(many(day), day, JUMP);
  const [forced] = waitingOrders(game);
  assert.deepEqual(game.events, [{ minute: JUMP, what: 'forced', position: 300, worth: 2500, needed: 3000 }]);
  assert.ok(game.position > 0 && game.position < 300);
  assert.deepEqual([forced.role, forced.left], ['forced', game.position]);
  assert.equal(problemWith(game, { do: 'cancel', id: forced.id }), 'gone'); // you can't stop it
  assert.equal(problemWith(game, close), 'nothing'); // it's already on its way
  game = advance(game, day, 10);
  assert.deepEqual([game.position, waitingOrders(game), game.events.length, soldIn(game)], [0, [], 1, 300]);
});

test('everything closes only once, however many orders are at it', () => {
  // The price falls to 2990. That sets off the stop-loss and a forced close, while your own close is
  // still selling.
  const day = gap(2990, MANY);
  let game = act(go(many(day), day, JUMP - 1), close);
  assert.ok(game.position > 0 && game.position < 300);
  assert.equal(problemWith(game, close), 'nothing');
  game = go(act(game, exits(null, 2990)), day, JUMP);
  assert.equal(game.events.filter(({ what }) => what === 'stop').length, 1);
  game = advance(game, day, 10);
  assert.deepEqual([game.position, soldIn(game), waitingOrders(game)], [0, 300, []]);
});

test('what you sell in the meantime leaves less for a close that still waits', () => {
  // The crowd only wants 5, so 295 wait. Then a visitor buys the 4 that you offered before.
  const day = pretend(MANY);
  let game = act(act(many(day), place('sell', 'limit', 4, { price: 3000 })), close);
  assert.deepEqual([game.position, orderOf(game, 3).left], [295, 295]);
  game = meet(game, day, ['buy', 4]);
  assert.deepEqual([orderOf(game, 2).state, orderOf(game, 3).left], ['filled', game.position]);
  game = advance(game, day, 10);
  assert.deepEqual([game.position, soldIn(game)], [0, 300]);
});

test('a jump can leave the account below $0, and then nothing can be opened', () => {
  // 3 bought at 3015, and the price falls to -1000. The makers buy at -1045.
  const day = gap(-1000, TIGHT);
  const game = go(act(start(day), place('buy', 'market', 3)), day, JUMP);
  assert.deepEqual([game.position, game.cash], [0, 10000 - 180 - 3 * (3015 + 1045)]); // -$2,360
  assert.deepEqual([roomFor(game, 'buy'), problemWith(game, place('sell', 'market', 1))], [0, 'money']);
  const end = advance(game, day, 1440);
  assert.deepEqual([end.over, accountWorth(end)], [true, -2360]);
});

// --- Strange prices ---

test('below zero, buying pays you, and everything still adds up', () => {
  const day = pretend({ prices: steps([-500, 40], [-900, 56]), quarters: flat(-900) });
  const open = withBook(openDesk(day, 1), { buy: [[-515, 5]], sell: [[-485, 5]] });
  // 2 bought at -485 bring you 970. At the middle price they owe 1,000, so the gap cost 30, and the fees 60.
  const long = act(open, place('buy', 'market', 2, { take: -400, loss: -600 }));
  assert.deepEqual([long.basis, accountWorth(long)], [-970, 10000 - 30 - 60]);
  // It jumps to -900, and the makers buy at -945.
  assert.equal(go(long, day, JUMP).cash, 10000 + 2 * (-945 + 485) - 120);
  // 2 sold short at -515 cost you 1,030, and at midnight they bring 1,800.
  const short = act(open, place('sell', 'market', 2));
  assert.deepEqual([short.basis, advance(short, day, 1440).cash], [1030, 10000 - 1030 + 1800 - 120]);
});

test('an hour at $5,000 makes one side rich and wipes the other out', () => {
  // Each of its 4 quarters adds (500,000 - 3,000) / 96 = 5,177 to the day's average.
  const day = pretend({ quarters: steps([3000, 40], [500000, 4], [3000, 52]), prices: [...flat(3000, 41), 8177, 13354, 18531, ...flat(23708, 52)] });
  const end = advance(act(start(day), place('buy', 'market', 3)), day, 1440);
  // (92 x 3,000 + 4 x 500,000) / 96 = 23,708
  assert.deepEqual([end.pays, end.cash], [23708, 10000 + 3 * (23708 - 3015) - 180]);
  // Three short contracts are bought back after the first of them, at 8177 + 45, on a step: 8225.
  const short = go(act(start(day), place('sell', 'market', 3)), day, 615);
  assert.deepEqual([short.position, short.cash], [0, 10000 - 3 * (8225 - 2985) - 180]);
});

test('the days when the clocks change also open at 6 AM and end at midnight', () => {
  for (const [count, opens, ends] of [[92, 300, 1380], [96, 360, 1440], [100, 420, 1500]]) {
    const day = gap(3100, { count });
    let game = openDesk(day, 1);
    assert.deepEqual([game.minute, game.minutes, day.clock?.[opens / 60] ?? opens / 60], [opens, ends, 6]);
    game = advance(act(withBook(game, QUIET), place('buy', 'market', 2)), day, ends - opens - 1);
    assert.deepEqual([game.minute, game.over, game.position], [ends - 1, false, 2]);
    game = advance(game, day);
    assert.deepEqual([game.minute, game.over, game.cash], [ends, true, 10000 + 2 * (3100 - 3015) - 120]);
    assert.deepEqual([game.prices.length, game.volumes.length], [ends + 1, ends + 1]);
  }
});

test('when you come in the crowd is calm, even after a surprise at 6 AM', () => {
  // It fell from 3000 to 2700 this very minute. The makers still stand half a gap away, not three.
  const game = openDesk(gap(2700, { at: 24 }), 1);
  assert.deepEqual([game.fair, game.book.buy[0].price, game.book.sell[0].price, priceNow(game)], [2700, 2685, 2715, 2700]);
  assert.deepEqual([game.prices.length, game.volumes.length, game.cash], [361, 361, START]);
});

// --- Midnight ---

test('at midnight open orders are canceled, and every contract pays the average, minus a fee', () => {
  // Half the real prices are 3000 and half 3101. Their average is 3050.5, which rounds to 3051.
  const day = pretend({ quarters: steps([3000, 48], [3101, 48]) });
  let game = act(start(day), place('buy', 'market', 2, { take: 4000, loss: 2000 }));
  game = act(game, place('sell', 'limit', 3, { price: 3500 }));
  game = act(game, place('buy', 'stop', 1, { price: 3600 }));
  const end = advance(game, day, 5000);
  assert.deepEqual([end.minute, end.over, end.pays, end.position, end.fees], [1440, true, 3051, 0, 120]);
  assert.deepEqual([end.cash, accountWorth(end)], Array(2).fill(10000 + 2 * (3051 - 3015) - 120));
  assert.deepEqual([2, 3, 4, 5].map((id) => whyGone(end, id)), Array(4).fill('midnight'));
  assert.deepEqual(end.events.at(-1), { minute: 1440, what: 'settled', position: 2, price: 3051, profit: 72, fee: 60 });
});

test('waiting for midnight costs the same fee as closing just before it', () => {
  const day = pretend();
  const late = advance(act(start(day), place('buy', 'market', 2)), day, 1439 - 360);
  const closed = act(withBook(late, { buy: [[3000, 5]], sell: [[3000, 5]] }), close); // without a gap to pay
  const [waited, left] = [advance(late, day), advance(closed, day)];
  assert.deepEqual([left.cash, left.fees], [waited.cash, waited.fees]);
});

test('nothing can happen after midnight', () => {
  const day = pretend();
  const end = advance(start(day), day, 1440);
  for (const action of [place('buy', 'market', 1), close, exits(3100, null), { do: 'cancel', id: 1 }, { do: 'move', id: 1, price: 3000 }]) {
    assert.equal(problemWith(end, action), 'over');
    assert.throws(() => act(end, action), RangeError);
  }
  assert.deepEqual([advance(end, day, 100), skip(end, day)], [end, end]);
});

// --- Problems, moving, canceling ---

test('problemWith gives a reason for everything that can not happen, and act refuses it', () => {
  const day = pretend();
  const none = start(day);
  const long = act(none, place('buy', 'market', 2, { take: 3100, loss: 2900 })); // orders 1, 2 and 3
  const waits = act(none, place('buy', 'limit', 2, { price: 2950 }));
  const cases = [
    ['over', advance(none, day, 1440), place('buy', 'market', 1)],
    ['nothing', none, close],
    ['nothing', none, exits(3100, 2900)],
    ['gone', none, { do: 'cancel', id: 1 }],
    ['gone', none, { do: 'move', id: 1, price: 2950 }],
    ['gone', long, { do: 'move', id: 1, price: 2950 }], // it has filled
    ['gone', act(waits, { do: 'cancel', id: 1 }), { do: 'cancel', id: 1 }],
    ...[0, -1, 1.5, 1000, NaN, '3', undefined].map((size) => ['size', none, place('buy', 'market', size)]),
    ...[2951, 2950.5, NaN, null, undefined, '2950'].map((price) => ['step', none, place('buy', 'limit', 1, { price })]),
    ['step', none, place('buy', 'market', 1, { take: 3101 })],
    ['step', long, exits(3100, 2901)],
    ['step', waits, { do: 'move', id: 1, price: 2951 }],
    ['step', long, { do: 'move', id: 2, price: null }],
    ['stop', none, place('buy', 'stop', 1, { price: 3000 })], // it would go off at once
    ['stop', none, place('sell', 'stop', 1, { price: 3000 })],
    ['stop', act(none, place('buy', 'stop', 1, { price: 3100 })), { do: 'move', id: 1, price: 2900 }],
    ['money', none, place('buy', 'market', 11)],
    ['money', none, place('sell', 'limit', 11, { price: 3100 })],
    ['take', none, place('buy', 'market', 1, { take: 3000 })],
    ['take', none, place('sell', 'limit', 1, { price: 3100, take: 3100 })],
    ['take', long, exits(2950, null)],
    ['take', long, { do: 'move', id: 2, price: 2950 }],
    ['loss', none, place('sell', 'market', 1, { loss: 2950 })],
    ['loss', none, place('buy', 'stop', 1, { price: 3100, loss: 3100 })],
    ['loss', long, exits(null, 3000)],
    ['loss', long, { do: 'move', id: 3, price: 3050 }],
  ];
  for (const [why, game, action] of cases) {
    assert.equal(problemWith(game, action), why, JSON.stringify(action));
    assert.throws(() => act(game, action), RangeError);
  }
  assert.equal(new Set(cases.map(([why]) => why)).size, 9);
});

test('moving a limit order keeps its size and the distance of its exits', () => {
  let game = act(start(), place('buy', 'limit', 3, { price: 2950, take: 3050, loss: 2900 }));
  game = act(game, { do: 'move', id: 1, price: 2930 });
  const { price, left, take, loss, state } = orderOf(game, 1);
  assert.deepEqual([price, left, take, loss, state, game.orders.length], [2930, 3, 3030, 2880, 'waiting', 1]);
});

test('an order moved to a new price goes to the back of the line, and one put back keeps its place', () => {
  const day = pretend();
  let game = act(start(day), place('buy', 'limit', 2, { price: 2980 }));
  game = act(game, place('buy', 'limit', 2, { price: 2990 }));
  const moved = act(game, { do: 'move', id: 1, price: 2990 });
  assert.deepEqual(meet(moved, day, ['sell', 2]).fills.map(({ order }) => order), [2]);
  const back = act(moved, { do: 'move', id: 2, price: 2990 });
  assert.deepEqual(meet(back, day, ['sell', 2]).fills.map(({ order }) => order), [2]);
});

test('a limit order moved past the price fills at the price it finds', () => {
  const game = act(start(), place('buy', 'limit', 3, { price: 2950 }));
  assert.deepEqual(fillsOf(act(game, { do: 'move', id: 1, price: 3040 })), [['buy', 3, 3015]]);
});

test('moving one exit leaves the other alone', () => {
  const game = act(FIVE, { do: 'move', id: 3, price: 2950 });
  assert.deepEqual(exitsOf(game), [['take', 'sell', 'limit', 5, 3100], ['loss', 'sell', 'stop', 5, 2950]]);
  assert.deepEqual([game.exits, orderOf(game, 2).came], [{ take: 3100, loss: 2950 }, orderOf(FIVE, 2).came]);
});

test('a canceled order stays gone, also when the price reaches it', () => {
  const day = gap(2700);
  const game = act(act(start(day), place('buy', 'limit', 3, { price: 2900 })), { do: 'cancel', id: 1 });
  assert.deepEqual([orderOf(game, 1).state, whyGone(game, 1), ladder(game, 'buy', 9).some(({ yours }) => yours)], ['canceled', 'you', false]);
  assert.deepEqual(advance(game, day, 1440).fills, []);
});

test('a filled order never fills again, however often the price comes back', () => {
  const day = pretend({ prices: steps([3000, 40], [2900, 4], [3000, 4], [2900, 4], [3000, 44]) });
  const game = advance(act(start(day), place('buy', 'limit', 3, { price: 2950 })), day, 1440);
  assert.deepEqual([fillsOf(game), orderOf(game, 1).state], [[['buy', 3, 2950]], 'filled']);
});

// --- Skipping ---

test('skip stops when the price is 5% of the usual one away, and otherwise at midnight', () => {
  // 5% of 3000 is 150. At 10 AM the price is 100 higher, and at 11 AM 150.
  const day = pretend({ prices: steps([3000, 40], [3100, 4], [3150, 52]) });
  const game = skip(start(day), day);
  assert.deepEqual([game.minute, game.fair], [660, 3150]);
  assert.deepEqual([skip(game, day).minute, skip(game, day).over], [1440, true]);
});

test('skip stops when something happens to your orders', () => {
  // The price falls by 100, which isn't a big move. But it fills one order, and sets off the other.
  const day = gap(2900);
  assert.equal(skip(start(day), day).minute, 1440);
  assert.equal(skip(act(start(day), place('buy', 'limit', 2, { price: 2950 })), day).minute, JUMP);
  assert.equal(skip(act(start(day), place('sell', 'stop', 2, { price: 2950 })), day).minute, JUMP);
});

test('skipping gives the same game as waiting that long', () => {
  const day = gap(3300);
  const game = act(start(day), place('buy', 'market', 2, { loss: 2900 }));
  const skipped = skip(game, day);
  assert.equal(skipped.minute, JUMP);
  assert.deepEqual(skipped, advance(game, day, JUMP - 360));
});

// --- The preview, against what really happens ---

test('the preview of an order that trades at once is what it costs', () => {
  // A limit of 3100 still buys 3 at 3015, for 45 in the gap and 90 in fees.
  const game = start(pretend({ terms: { margin: 500 } }));
  for (const [order, cost] of [
    [place('buy', 'market', 15), 290 + 450], [place('sell', 'market', 6), 5 * 15 + 20 + 180], [place('buy', 'market', 1), 45],
    [place('buy', 'limit', 3, { price: 3100 }), 135], [place('sell', 'limit', 6, { price: 2980 }), 5 * 15 + 20 + 180],
  ]) {
    assert.deepEqual(preview(game, order), { cost, risk: null });
    assert.equal(START - accountWorth(act(game, order)), cost);
  }
});

test('the preview of an order that waits is the fee, and half the gap if it is a stop', () => {
  assert.equal(preview(start(), place('buy', 'limit', 4, { price: 2950 })).cost, 4 * 30);
  assert.equal(preview(start(), place('buy', 'stop', 4, { price: 3100 })).cost, 4 * (15 + 30));
});

test('the planned loss is what a stop-loss costs when the price jumps past it as far as usual', () => {
  // 2 bought at 3015 and sold at 2900 - 120 = 2780, with 4 fees: 2 x 235 + 120 = 590
  const order = place('buy', 'market', 2, { loss: 2900 });
  assert.equal(preview(start(), order).risk, 590);
  const stopped = withBook(act(start(), order), { buy: [[2780, 5]], sell: [[2810, 5]] });
  assert.equal(act(stopped, close).cash, 10000 - 590);
  // The same for a limit order: 50 down to its stop, 120 past it and 60 in fees
  assert.equal(preview(start(), place('buy', 'limit', 4, { price: 2950, loss: 2900 })).risk, 4 * (50 + 120 + 60));
});

// --- Saved games ---

test('a saved list of actions brings back the same game', () => {
  const day = gap(2900);
  let game = act(openDesk(day, 5), place('buy', 'market', 3, { take: 3100, loss: 2920 }));
  game = act(advance(game, day, 47), place('sell', 'market', 2));
  game = act(advance(game, day, 13), exits(3090, 2950));
  game = advance(game, day, 300);
  assert.deepEqual([game.log.map(({ minute }) => minute), game.position], [[360, 407, 420], 0]);
  assert.deepEqual(replay(day, 5, JSON.parse(JSON.stringify(game.log)), game.minute), game);
});
