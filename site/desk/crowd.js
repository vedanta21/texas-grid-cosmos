// The simulated traders you deal with on the Desk. They aren't real, and neither is their volume.
//
// Two kinds share the book. Market makers keep orders waiting on both sides of the fair price.
// Visitors come at random, buy or sell a few contracts, and leave. Both only know what
// whatIsKnown() says, so they're as surprised by the next real price as you are.
//
// A seed decides every visitor, so the same day and seed always bring the same crowd.

import { seededRandom } from '../js/random.js';

export const TICK = 5; // cents. Every order sits on a step of this size.

const SIZES = [5, 7, 9, 12, 15, 18, 22, 26, 30, 35]; // contracts waiting at each step, best price first
const VISITORS = 1.5; // in a calm minute, on average
const MORE_VISITORS = 2; // for each step of stir
const PUSH = 0.12; // how far one contract pushes the makers' middle, in halves of the gap
const FURTHEST_PUSH = 0.6;
const BIG = 0.03; // a jump this large, as a share of the usual price, stirs the crowd by 1
const MOST_STIR = 2;

export const CALM = { push: 0, stir: 0 };

const within = (value, most) => Math.min(Math.max(value, -most), most);

// Buying pushes the makers' prices up a little and selling pushes them down, and it fades
// within minutes. A surprise makes them widen the gap, and brings more visitors.
export const moodAfter = ({ push, stir }, { net, jump, terms }) => ({
  push: within(push * 0.9 + net * PUSH * terms.halfGap, FURTHEST_PUSH * terms.halfGap),
  stir: Math.min(stir * 0.8 + Math.abs(jump) / (BIG * terms.usual), MOST_STIR),
});

// Where the makers want their orders now: [{ price, size }], best price first
export function makersWant(side, { fair, quarter, terms }, mood, seed) {
  const middle = fair + mood.push;
  const reach = terms.halfGap * (1 + mood.stir);
  const best = side === 'buy' ? Math.floor((middle - reach) / TICK) * TICK : Math.ceil((middle + reach) / TICK) * TICK;
  return SIZES.map((usual, step) => {
    const price = best + (side === 'buy' ? -step : step) * TICK;
    const luck = seededRandom(seed ^ Math.imul(price + 1e6, 73856093) ^ Math.imul(quarter * 2 + (side === 'buy' ? 0 : 1), 19349663))();
    return { price, size: Math.max(1, Math.round(usual * (0.6 + 0.8 * luck))) };
  });
}

// Who comes in this minute. Each will trade up to some distance from the fair price, but never
// further than the fee. So waiting for them on both sides can't earn anyone money for nothing.
export function visitorsAt(minute, { fair, terms }, mood, seed) {
  const random = seededRandom(Math.imul(seed, 1000003) + minute);
  // How many come follows a Poisson distribution, the usual one for people who arrive by chance.
  let count = 0;
  const stop = Math.exp(-(VISITORS + MORE_VISITORS * mood.stir));
  for (let left = random(); left > stop; left *= random()) count += 1;
  return Array.from({ length: count }, () => {
    const side = random() < 0.5 ? 'buy' : 'sell';
    const size = 1 + Math.floor(random() ** 2 * 4);
    const reach = random() * terms.fee;
    return { side, size, limit: side === 'buy' ? fair + reach : fair - reach };
  });
}
