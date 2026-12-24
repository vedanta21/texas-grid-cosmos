// Checks the planner's arithmetic and wording. Run with: node --test "tests/*.mjs"

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { seededRandom } from '../site/js/random.js';
import { averagePrice, nameHours, planHours } from '../site/plan/hours.js';

const ANY = false;
const BACK_TO_BACK = true;

const sum = (numbers) => numbers.reduce((total, number) => total + number, 0);
const hoursOf = (...plan) => planHours(...plan).hours;

test('it runs in the cheapest hours and compares them with the average', () => {
  // The average is (30 + 10 + 20 + 40) / 4 = $25.
  // 2 MW for 2 hours costs 2 * (10 + 20) = $60, or 2 * 2 * 25 = $100 on average.
  assert.deepEqual(planHours([30, 10, 20, 40], 2, 2, ANY), {
    hours: [1, 2],
    cost: 60,
    averageCost: 100,
    saving: 40,
  });
  assert.equal(averagePrice([30, 10, 20, 40]), 25);
});

test('back-to-back hours can cost more than picking any hours', () => {
  const prices = [10, 50, 12, 14, 60];
  assert.deepEqual(hoursOf(prices, 1, 2, ANY), [0, 2]); // 10 + 12 = 22
  assert.deepEqual(hoursOf(prices, 1, 2, BACK_TO_BACK), [2, 3]); // 12 + 14 = 26
});

test('part of a megawatt works', () => {
  const { cost, averageCost, saving } = planHours([10, 30], 0.5, 1, ANY);
  assert.deepEqual([cost, averageCost, saving], [5, 10, 5]);
});

test('ties go to the earliest hours', () => {
  assert.deepEqual(hoursOf([5, 5, 5, 5], 1, 2, ANY), [0, 1]);
  assert.deepEqual(hoursOf([5, 5, 5, 5], 1, 2, BACK_TO_BACK), [0, 1]);
  assert.deepEqual(hoursOf([9, 3, 7, 3, 3], 1, 2, ANY), [1, 3]);
  assert.deepEqual(hoursOf([9, 2, 6, 9, 6, 2], 1, 2, BACK_TO_BACK), [1, 2]); // 8 both times
});

test('a tie is a tie, even where computers round oddly', () => {
  // On a computer 0.1 + 0.2 + 0.3 comes out a hair above 0.3 + 0.2 + 0.1.
  assert.ok(0.1 + 0.2 + 0.3 > 0.3 + 0.2 + 0.1);
  assert.deepEqual(hoursOf([0.1, 0.2, 0.3, 5, 0.3, 0.2, 0.1], 1, 3, BACK_TO_BACK), [0, 1, 2]);
});

test('below $0, you get paid to use power', () => {
  // The average is (-5 + 10 - 3 + 20) / 4 = $5.50.
  assert.deepEqual(planHours([-5, 10, -3, 20], 1, 2, ANY), {
    hours: [0, 2],
    cost: -8,
    averageCost: 11,
    saving: 19,
  });
});

test('a long back-to-back run can cost more than the average', () => {
  // The cheap hours are at the ends, so any 3 in a row include both $10 hours.
  // They cost 10 + 10 + 1 = $21. The average is $5.50, so 3 hours of it is $16.50.
  const plan = planHours([1, 10, 10, 1], 1, 3, BACK_TO_BACK);
  assert.deepEqual(plan, { hours: [0, 1, 2], cost: 21, averageCost: 16.5, saving: -4.5 });
});

test('using every hour saves exactly $0', () => {
  const random = seededRandom(3);
  for (let day = 0; day < 300; day++) {
    const prices = randomDay(random, 23 + (day % 3));
    const megawatts = 0.1 + random() * 500;
    for (const backToBack of [ANY, BACK_TO_BACK]) {
      assert.equal(planHours(prices, megawatts, prices.length, backToBack).saving, 0);
    }
  }
});

test('clock-change days have 23 or 25 hours', () => {
  for (const length of [23, 25]) {
    const prices = Array(length).fill(10);
    prices[length - 1] = 4; // the last hour is the cheapest
    assert.deepEqual(hoursOf(prices, 1, 1, ANY), [length - 1]);
    assert.deepEqual(hoursOf(prices, 1, 2, BACK_TO_BACK), [length - 2, length - 1]);
    assert.equal(hoursOf(prices, 1, length, BACK_TO_BACK).length, length);
    assert.throws(() => planHours(prices, 1, length + 1, ANY), RangeError);
  }
});

// Try every possible set of hours, with no shortcuts. Going through the sets in
// order of their earliest hours means the first cheapest one also wins ties.
function tryEverything(prices, count, backToBack) {
  let best = null;
  const grow = (hours, next) => {
    if (hours.length === count) {
      const cost = sum(hours.map((hour) => Math.round(prices[hour] * 100)));
      if (!best || cost < best.cost) best = { hours, cost };
      return;
    }
    for (let hour = next; hour < prices.length; hour++) {
      const joins = hours.length === 0 || hour === hours.at(-1) + 1;
      if (joins || !backToBack) grow([...hours, hour], hour + 1);
    }
  };
  grow([], 0);
  return best.hours;
}

// Prices from -$20 to $60. About a third of the days have only 4 different
// prices, so they're full of ties.
function randomDay(random, length) {
  const coarse = random() < 1 / 3;
  return Array.from({ length }, () =>
    coarse ? Math.floor(random() * 4) * 5 : Math.round(random() * 8000 - 2000) / 100,
  );
}

test('back-to-back matches trying everything, on 400 random days', () => {
  const random = seededRandom(1);
  for (let day = 0; day < 400; day++) {
    const prices = randomDay(random, 23 + (day % 3));
    const count = 1 + Math.floor(random() * prices.length);
    assert.deepEqual(hoursOf(prices, 1, count, BACK_TO_BACK), tryEverything(prices, count, BACK_TO_BACK));
  }
});

test('picking any hours matches trying everything, on 200 short random days', () => {
  const random = seededRandom(2);
  for (let day = 0; day < 200; day++) {
    const prices = randomDay(random, 9);
    const count = 1 + Math.floor(random() * prices.length);
    assert.deepEqual(hoursOf(prices, 1, count, ANY), tryEverything(prices, count, ANY));
  }
});

test('nonsense is turned away with a reason', () => {
  const prices = [30, 10, 20];
  for (const megawatts of [0, -5, NaN, Infinity, '10', undefined]) {
    assert.throws(() => planHours(prices, megawatts, 1, ANY), /more than 0 megawatts/);
  }
  for (const hours of [0, -1, 1.5, 4, NaN, '2', undefined]) {
    assert.throws(() => planHours(prices, 1, hours, ANY), /whole number from 1 to 3/);
  }
  for (const missing of [null, undefined, NaN]) {
    assert.throws(() => planHours([30, missing, 20], 1, 1, ANY), /prices are missing/);
  }
});

// A day's hour codes, like the ones in the price files. offsets says how far
// behind UTC each clock hour is.
const code = (day, hour, offset) => `${day}T${String(hour).padStart(2, '0')}-0${offset}`;
const ordinaryDay = Array.from({ length: 24 }, (_, hour) => code('2026-01-26', hour, 6));

test('neighboring hours are joined into one stretch', () => {
  assert.equal(nameHours(ordinaryDay, [1, 2, 3, 4]), '1 AM to 5 AM');
  assert.equal(nameHours(ordinaryDay, [3]), '3 AM to 4 AM');
  assert.equal(nameHours(ordinaryDay, [1, 2, 14]), '1 AM to 3 AM and 2 PM to 3 PM');
  assert.equal(nameHours(ordinaryDay, [1, 5, 6, 20]), '1 AM to 2 AM, 5 AM to 7 AM and 8 PM to 9 PM');
});

test('midnight and noon are named', () => {
  assert.equal(nameHours(ordinaryDay, [0, 1]), 'midnight to 2 AM');
  assert.equal(nameHours(ordinaryDay, [22, 23]), '10 PM to midnight');
  assert.equal(nameHours(ordinaryDay, [11]), '11 AM to noon');
  assert.equal(nameHours(ordinaryDay, [12]), 'noon to 1 PM');
  assert.equal(nameHours(ordinaryDay, ordinaryDay.map((_, hour) => hour)), 'all day');
});

test('in spring, the clock skips from 2 AM to 3 AM', () => {
  const clock = [0, 1, ...Array.from({ length: 21 }, (_, i) => i + 3)];
  const springDay = clock.map((hour) => code('2024-03-10', hour, hour < 2 ? 6 : 5));
  assert.equal(springDay.length, 23);
  assert.equal(nameHours(springDay, [1]), '1 AM CST to 3 AM CDT');
  assert.equal(nameHours(springDay, [2, 3]), '3 AM CDT to 5 AM CDT');
  assert.equal(nameHours(springDay, [22]), '11 PM CDT to midnight');
});

test('in fall, the two 1 AMs are told apart', () => {
  const clock = [0, 1, 1, ...Array.from({ length: 22 }, (_, i) => i + 2)];
  const fallDay = clock.map((hour, i) => code('2024-11-03', hour, i < 2 ? 5 : 6));
  assert.equal(fallDay.length, 25);
  assert.equal(nameHours(fallDay, [1]), '1 AM CDT to 1 AM CST');
  assert.equal(nameHours(fallDay, [2]), '1 AM CST to 2 AM CST');
  assert.equal(nameHours(fallDay, [1, 2]), '1 AM CDT to 2 AM CST');
});
