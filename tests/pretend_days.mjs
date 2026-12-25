// Pretend hidden days for the tests, in the same shape as the real ones in play.json. They
// need no downloads, and they can be as strange as a test wants.

import { seededRandom } from '../site/js/random.js';

export const flat = (price, hours = 24) => Array(hours).fill(price);

// The auction says $20 for every hour, unless a test says otherwise.
export const pretend = (changes = {}) => ({
  day: '2025-04-03', zone: 'LZ_WEST', auction: flat(20), real: flat(30), polaris: flat(24), yesterday: flat(12),
  low: [10, 11, 12, 13, 14, 15, 16, 17], high: [30, 29, 28, 27, 26, 25, 24, 23], ...changes,
});

// On a day the clocks change, an hour is missing or comes twice.
const CLOCKS = {
  23: { clock: [0, 1, ...Array.from({ length: 21 }, (_, i) => i + 3)] },
  24: {},
  25: { clock: [0, 1, ...Array.from({ length: 23 }, (_, i) => i + 1)] },
};

// A day full of noise, for tests that try many
export function noisy(seed, hours = 24) {
  const random = seededRandom(seed);
  const near = (middle, reach) => Array.from({ length: hours }, () => Math.round((middle + (random() - 0.5) * reach) * 100) / 100);
  const middle = random() < 0.1 ? 150 : random() * 60 - 5;
  const wide = 2 + random() * 40;
  const ends = Array.from({ length: 8 }, (_, turn) => wide * (1 - turn / 9));
  return {
    day: '2025-04-03', zone: 'LZ_WEST', ...CLOCKS[hours],
    auction: near(middle, 40), real: near(middle, 120), polaris: near(middle, 60), yesterday: near(middle, 90),
    low: ends.map((end) => middle - end), high: ends.map((end) => middle + end),
  };
}

// Many days in a row. The auction is off by some amount, and the four ways of guessing disagree.
export function pretendDays(count, seed = 1) {
  const random = seededRandom(seed);
  return Array.from({ length: count }, (_, i) => {
    const middle = 20 + random() * 40;
    const near = (shift, reach) => Array.from({ length: 24 }, () => middle + shift + (random() - 0.5) * reach);
    const wide = 5 + random() * 10;
    return {
      day: new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10), zone: 'LZ_WEST',
      auction: near(0, 20), real: near((random() - 0.5) * 16, 30), polaris: near(5, 20), yesterday: near(-9, 30),
      low: Array.from({ length: 8 }, (_, turn) => middle - wide * (1 - turn / 9)),
      high: Array.from({ length: 8 }, (_, turn) => middle + wide * (1 - turn / 9)),
    };
  });
}
