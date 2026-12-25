// What to say when the day is over: how it went, the one decision that mattered most, and one
// lesson. All of it is measured from the game itself.

import { START } from './engine.js';
import { contracts, dollars, price, signed, timeAt } from './words.js';

const SIGN = { buy: 1, sell: -1 };

// Each order's share of the day's profit: its price against what midnight paid. A new contract
// pays the fee twice, once now and once when it ends, whichever way that is. So closing one early
// costs no extra fee. The shares add up to the whole profit exactly, and nothing counts twice.
export function decisions({ fills, pays, terms }) {
  const byOrder = new Map();
  let position = 0;
  for (const { order, minute, side, size, price: at, role } of fills) {
    const closing = Math.sign(position) === -SIGN[side];
    const opened = closing ? Math.max(0, size - Math.abs(position)) : size;
    const share = SIGN[side] * size * (pays - at) - 2 * terms.fee * opened;
    const before = byOrder.get(order) ?? { order, minute, side, role, closing, size: 0, money: 0, share: 0 };
    byOrder.set(order, { ...before, size: before.size + size, money: before.money + size * at, share: before.share + share });
    position += SIGN[side] * size;
  }
  return [...byOrder.values()].map(({ money, ...decision }) => ({ ...decision, price: money / decision.size }));
}

export const profitOf = ({ cash }) => cash - START;

// What the fees and the gap between buyers and sellers took. An order that waited got its own
// price, so it paid no gap, however far the price went past it.
export function costsOf({ fees, fills, prices }) {
  return fills.reduce((sum, { minute, side, size, price: at, waited }) => sum + (waited ? 0 : Math.max(0, SIGN[side] * (at - prices[minute])) * size), fees);
}

export function headline(game) {
  const profit = profitOf(game);
  if (!game.fills.length) return `The day paid ${price(game.pays)}. You sat this one out.`;
  if (!profit) return `The day paid ${price(game.pays)}. You broke even.`;
  return `The day paid ${price(game.pays)}. You ${profit > 0 ? 'made' : 'lost'} ${dollars(Math.abs(profit))}.`;
}

const HOW = { take: 'Your take-profit', loss: 'Your stop-loss', forced: 'The forced close', close: 'Closing' };

export function whatMattered(game, clock) {
  const all = decisions(game);
  const most = all.sort((a, b) => Math.abs(b.share) - Math.abs(a.share))[0];
  if (!most) return null;
  const { side, size, price: at, minute, role, closing, share } = most;
  const when = `${contracts(size)} at ${price(at)} at ${timeAt(minute, clock)}`;
  if (!closing) {
    const result = `${share < 0 ? 'lost' : 'made'} ${dollars(Math.abs(share))}`;
    const held = !all.some((other) => other.closing); // so it really was held to midnight
    return `What mattered most: ${side === 'buy' ? 'buying' : 'selling'} ${when}. ${held ? `That alone ${result}` : `Held to midnight, that alone would have ${result}`}.`;
  }
  const what = HOW[role] ? `${HOW[role]}${role === 'close' ? '' : ' closed'}` : side === 'buy' ? 'Buying back' : 'Selling';
  return `What mattered most: ${what[0].toLowerCase()}${what.slice(1)} ${when}. That was ${dollars(Math.abs(share))} ${share > 0 ? 'better' : 'worse'} than holding on to midnight.`;
}

// The first of these that fits the game. usualMove is how far a typical day ends from its 6 AM price.
export function lessonOf(game, { opened, usualMove }) {
  const { fills, events, orders, prices, terms } = game;
  const profit = profitOf(game);
  const costs = costsOf(game);

  if (START + profit < 0) {
    return `You lost more than the ${dollars(START)} you started with. The price jumped too fast for the forced close to save the rest. So margin isn't the most you can lose, and only fewer contracts make it less.`;
  }
  const forced = events.find(({ what }) => what === 'forced');
  if (forced) {
    return `You held ${contracts(Math.abs(forced.position))}, so each dollar of price moved your account by ${dollars(Math.abs(forced.position) * 100)}. Half of all days end more than ${price(usualMove)} from their 6 AM price. Fewer contracts leave room for that.`;
  }
  const slipped = fills.filter(({ role }) => role === 'loss').map((fill) => ({ ...fill, line: orders.find(({ id }) => id === fill.order).price }))
    .find(({ side, price: at, line }) => SIGN[side] * (at - line) > 3 * terms.halfGap);
  if (slipped) {
    return `Your stop-loss waited at ${price(slipped.line)} but closed at ${price(slipped.price)}, because the price jumped past it. A stop-loss picks the moment, not the price.`;
  }
  const capped = fills.find(({ role, side, minute, price: at }) => role === 'take' && SIGN[side] * (at - prices[minute]) > 3 * terms.halfGap);
  if (capped) {
    return `Your take-profit closed at ${price(capped.price)}, but the price had jumped on to ${price(prices[capped.minute])}. It fills at its own price, so it caps a win. A stop-loss can't cap a loss like that.`;
  }
  if (!fills.length) {
    const move = game.pays - opened;
    return `One contract bought at 6 AM would have ended ${signed(move)} before costs, and one sold ${signed(-move)}. Nobody could know which, and waiting is a decision too.`;
  }
  if (costs > Math.abs(profit + costs) && fills.length > 2) {
    return `Trading cost you ${dollars(costs)} in fees and gaps. Without that you'd have ${profit + costs >= 0 ? 'made' : 'lost'} ${dollars(Math.abs(profit + costs))}. Every trade has to earn its cost back first.`;
  }
  const lowest = Math.min(...prices.slice(-1080));
  const highest = Math.max(...prices.slice(-1080));
  if (profit < 0 && !orders.some(({ role, loss }) => role === 'loss' || loss !== null)) {
    return `You traded without a stop-loss, on a day that moved between ${price(lowest)} and ${price(highest)}. A stop-loss decides how much you can lose before you're in the middle of it.`;
  }
  return `Half of all days end more than ${price(usualMove)} from their 6 AM price, up or down. So one day says more about luck than skill. A habit has to be judged over many days, with its worst one.`;
}
