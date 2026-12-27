// Pretend days for the Desk's tests, in the same shape as the real files in site/data/desk/. They
// need no downloads, and they can be as strange as a test wants.
//
// On an ordinary one a contract is worth 3000 cents all day. Half the gap is 15 cents, so the crowd
// buys at 2985 and sells at 3015, and the fee is twice that, 30. A contract ties up $1,000, so the
// $10,000 you start with is enough for 10 of them. A stop usually trades 120 past its price.

import { seededRandom } from '../site/js/random.js';

export const flat = (value, count = 96) => Array(count).fill(value);

// steps([3000, 40], [2700, 56]) is 3000 for 40 quarters, and then 2700 for 56
export const steps = (...parts) => parts.flatMap(([value, count]) => flat(value, count));

// On a day the clocks change, an hour is missing or comes twice.
const CLOCKS = {
  92: { clock: [0, 1, ...Array.from({ length: 21 }, (_, i) => i + 3)] },
  96: {},
  100: { clock: [0, 1, ...Array.from({ length: 23 }, (_, i) => i + 1)] },
};

// quarters are the real prices, which decide what a contract pays. prices are the fair price at
// the start of each quarter, which the crowd trades around. A test can change either one.
export function pretend({ terms, ...changes } = {}) {
  const count = (changes.prices ?? changes.quarters ?? flat(0)).length;
  const hourly = (value) => flat(value, count / 4);
  const facts = () => ({ temperature: hourly(70), sun: hourly(300), wind: hourly(15) });
  const grid = () => ({ demand: hourly(50000), wind: hourly(12000), solar: hourly(9000) });
  return {
    schema_version: 12, day: '2025-04-03', zone: 'LZ_WEST', ...CLOCKS[count],
    terms: { usual: 3000, halfGap: 15, fee: 30, slip: 120, margin: 1000, ...terms },
    auction: hourly(3000), quarters: flat(3000, count), prices: flat(3000, count),
    weather: facts(), grid: grid(), expected: grid(), usual: { weather: facts(), grid: grid() }, setups: [], ...changes,
  };
}

// The price jumps once, at the start of a quarter, and stays there. A contract pays the new price.
export const gap = (to, { at = 40, count = 96, ...changes } = {}) =>
  pretend({ prices: steps([3000, at], [to, count - at]), quarters: flat(to, count), ...changes });

const OPENS = { 92: 20, 96: 24, 100: 28 }; // the quarter that begins at 6 AM

// A whole day of surprises from a seed. The fair price is the average of the real prices so far
// and the auction's prices for the rest. About 1 day in 5 has a spike of $5,000 for a few quarters,
// and about 1 in 5 stays below zero for a while. The setups match for an hour, like on a real day.
export function strange(seed, count = 96) {
  const random = seededRandom(seed);
  const around = (middle, reach) => Math.round(middle + (random() * 2 - 1) * reach);
  const some = (list) => list[Math.floor(random() * list.length)];
  const middle = around(3500, 2900);
  const auction = Array.from({ length: count / 4 }, () => around(middle, middle / 2));
  const shift = around(0, middle / 2);
  const quarters = Array.from({ length: count }, (_, i) => auction[Math.floor(i / 4)] + around(shift, middle));
  const from = OPENS[count] + Math.floor(random() * 60);
  const kind = random();
  if (kind < 0.2) quarters.fill(500000, from, from + some([1, 2, 4]));
  else if (kind < 0.4) quarters.fill(-1500, from - 10, from + 12);

  let known = 0;
  let toCome = auction.reduce((sum, price) => sum + price * 4, 0);
  const prices = quarters.map((price, i) => {
    const fair = Math.round((known + toCome) / count);
    known += price;
    toCome -= auction[Math.floor(i / 4)];
    return fair;
  });

  // The same rules as in desk_days.py
  const usual = Math.max(Math.round(auction.reduce((sum, price) => sum + price, 0) / auction.length), 1000);
  const halfGap = Math.max(Math.round(0.003 * usual), 5);
  const terms = { usual, halfGap, fee: 2 * halfGap, slip: Math.round(0.033 * usual), margin: Math.max(50 * Math.round((0.25 * usual) / 50), 250) };
  const hourly = (value, reach) => Array.from({ length: count / 4 }, () => around(value, reach));
  const setups = Array.from({ length: 3 }, (_, i) => ({ name: `setup ${i}`, from: 15 * Math.floor(random() * count) }));
  return pretend({
    auction, quarters, prices, terms, setups,
    weather: { temperature: hourly(70, 30), sun: hourly(400, 400), wind: hourly(15, 10) },
    grid: { demand: hourly(50000, 9000), wind: hourly(12000, 9000), solar: hourly(9000, 9000) },
    expected: { demand: hourly(50000, 9000), wind: hourly(12000, 9000), solar: hourly(9000, 9000) },
  });
}

// The same day until a minute, with wild numbers for everything that isn't out yet by then. If
// anything a player can see at that minute changes, it knew too much.
export function ruinAfter(day, minute, seed = 1) {
  const random = seededRandom(seed);
  const wild = () => Math.round((random() - 0.5) * 2e6);
  const from = (list, first) => list.map((value, i) => (i < first ? value : wild()));
  const quarter = Math.floor(minute / 15);
  return {
    ...day, day: '1999-12-31',
    quarters: from(day.quarters, quarter), // a real price is out when its 15 minutes are over
    prices: from(day.prices, quarter + 1), // the fair price belongs to the start of its quarter
    grid: Object.fromEntries(Object.entries(day.grid).map(([name, hourly]) => [name, from(hourly, Math.floor(minute / 60))])),
    setups: [...day.setups.filter(({ from: start }) => start <= minute), { name: 'a secret', from: minute + 1 }],
  };
}
