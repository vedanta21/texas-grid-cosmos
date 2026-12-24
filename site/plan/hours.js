// Finds the cheapest hours of a day to run something, and says what that saves.
//
// Nothing here loads or draws anything. It only works with the prices it's
// given, so the tests can check every answer by hand.
//
// A chosen hour is a place in the day's list: 0 is the first hour of the day.
// When the clocks change, that isn't the same as the time on the clock.

import { clockHour, formatClock, formatHour } from '../js/data.js';
import { formatPrice } from '../js/scale.js';

// --- The arithmetic ---

const sum = (numbers) => numbers.reduce((total, number) => total + number, 0);

// Prices are whole cents. Adding them up as cents keeps ties exact, because on a
// computer 0.1 + 0.2 isn't quite 0.3, but 10 + 20 is always 30.
const toCents = (prices) => prices.map((price) => Math.round(price * 100));

export const averagePrice = (prices) => sum(toCents(prices)) / prices.length / 100;

// prices are in dollars per megawatt-hour, one for each hour of the day.
export function planHours(prices, megawatts, hoursNeeded, backToBack) {
  rejectNonsense(prices, megawatts, hoursNeeded);
  const cents = toCents(prices);
  const hours = lowestHours(cents, hoursNeeded, backToBack);

  // One megawatt for one hour is one megawatt-hour, so each hour costs
  // megawatts times its price.
  const cost = (megawatts * sum(hours.map((hour) => cents[hour]))) / 100;

  // The same energy at the day's average price. Multiplying before dividing
  // means that using every hour comes to exactly the same cost, with no crumbs.
  const averageCost = (megawatts * ((sum(cents) * hoursNeeded) / cents.length)) / 100;

  return { hours, cost, averageCost, saving: averageCost - cost };
}

// The hours that add up to the least, from one number for each hour of the day.
export const lowestHours = (numbers, count, backToBack) =>
  backToBack ? cheapestBlock(numbers, count) : cheapestHours(numbers, count);

// Any hours will do: sort them from cheapest to priciest and take the first few.
function cheapestHours(cents, count) {
  const cheapestFirst = cents
    .map((_, hour) => hour)
    .sort((a, b) => cents[a] - cents[b] || a - b); // if two hours tie, the earlier one wins
  return cheapestFirst.slice(0, count).sort((a, b) => a - b); // back into time order
}

// Back-to-back: try a block at every possible start and keep the cheapest one.
function cheapestBlock(cents, count) {
  let best = { cost: Infinity };
  for (let start = 0; start + count <= cents.length; start++) {
    const cost = sum(cents.slice(start, start + count));
    if (cost < best.cost) best = { start, cost }; // "<" lets the earlier block win a tie
  }
  return Array.from({ length: count }, (_, i) => best.start + i);
}

function rejectNonsense(prices, megawatts, hoursNeeded) {
  for (const price of prices) {
    if (!Number.isFinite(price)) throw new RangeError("Some of this day's prices are missing.");
  }
  if (!Number.isFinite(megawatts) || megawatts <= 0) {
    throw new RangeError('The power has to be more than 0 megawatts.');
  }
  if (!Number.isInteger(hoursNeeded) || hoursNeeded < 1 || hoursNeeded > prices.length) {
    throw new RangeError(`The hours have to be a whole number from 1 to ${prices.length}.`);
  }
}

// --- The words ---
//
// codes are the day's hour codes, from the price files. A day has 24 of them,
// or 23 or 25 when the clocks change.

// Put chosen hours into words, like "1 AM to 5 AM and 11 PM to midnight".
export function nameHours(codes, hours) {
  if (hours.length === codes.length) return 'all day';

  // Join neighbors, so hours 1, 2, 3 and 7 become two runs: 1 to 3, and 7.
  const runs = [];
  for (const hour of hours) {
    const run = runs.at(-1);
    if (run && hour === run.last + 1) run.last = hour;
    else runs.push({ first: hour, last: hour });
  }

  // An hour ends when the next one starts.
  const clocksChange = codes.length !== 24;
  const names = runs.map(
    ({ first, last }) => `${nameTime(codes[first], clocksChange)} to ${nameTime(codes[last + 1], clocksChange)}`,
  );
  return new Intl.ListFormat('en-GB').format(names); // "a, b and c"
}

// Midnight and noon get names, since 12 AM and 12 PM are easy to mix up. On the
// fall day when 1 AM happens twice, CDT and CST tell the two apart.
function nameTime(code, clocksChange) {
  if (code === undefined || clockHour(code) === 0) return 'midnight'; // no next hour: the day is over
  if (clockHour(code) === 12) return 'noon';
  return clocksChange ? formatHour(code) : formatClock(clockHour(code));
}

// Everything to say about a plan. color is "up" for money saved, "down" for
// money lost, or nothing. notes explain whatever might look odd.
export function describePlan(codes, plan) {
  // Round both costs to whole cents first, so the numbers on the screen add up.
  const cost = roundToCent(plan.cost);
  const averageCost = roundToCent(plan.averageCost);
  const saving = averageCost - cost;
  const count = plan.hours.length;

  const notes = [];
  if (saving < 0) {
    notes.push(`Any ${count} hours in a row cost more than the day's average. Splitting them up would cost less.`);
  }
  if (count === codes.length) notes.push("Using every hour always costs the same as the day's average.");
  if (cost < 0) notes.push('A cost below $0 means you get paid to use power.');
  if (codes.length === 23) notes.push('The clocks jump ahead at 2 AM, so this day has 23 hours.');
  if (codes.length === 25) notes.push('The clocks go back at 2 AM, so 1 AM happens twice and this day has 25 hours.');

  return {
    headline: `Run ${nameHours(codes, plan.hours)}`,
    ...describeSaving(saving),
    cost: formatPrice(cost),
    averageCost: formatPrice(averageCost),
    notes: notes.join(' '),
  };
}

function describeSaving(saving) {
  if (saving > 0) return { saving: `Save ${formatPrice(saving)}`, color: 'up' };
  if (saving < 0) return { saving: `Pay ${formatPrice(-saving)} extra`, color: 'down' };
  return { saving: 'Nothing to save', color: '' };
}

// Adding half a cent and dropping the rest rounds to the nearest cent. The extra
// 0.000001 is for half cents that a computer stores a hair too low.
const roundToCent = (dollars) => Math.floor(dollars * 100 + 0.500001) / 100;
