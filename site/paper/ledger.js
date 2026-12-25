// The Paper Trader's arithmetic: what each day made, added up.
//
// The idea it tests is to sell in the auction and buy back in real time, for every hour.
// paper_trader.py has already worked out what that made on each day. This file never loads
// or draws anything. A day is { day, sold, paid, made }: its date, the auction's average
// price, the real-time one, and what the day made, in whole cents. Days are always in
// order. A storm is its first and last day.

import { toCents } from '../market/market.js';
import { sumUp } from '../market/year.js';

export const readDays = ({ days, auction, real, made }) =>
  days.map((day, i) => ({ day, sold: toCents(auction[i]), paid: toCents(real[i]), made: toCents(made[i]) }));

// The running total. It starts at $0, before the first day. So totals[5] is the total after
// 5 days, and there's one more total than there are days.
export function runningTotals(days) {
  const totals = [0];
  for (const { made } of days) totals.push(totals.at(-1) + made);
  return totals;
}

// The worst drop is the most the total ever fell, from a high point to a lower one after it.
// Walk along the line, remember the highest point so far, and measure down from it. high and
// low are the drop's two ends, as places in the list.
export function worstDrop(totals) {
  let high = 0;
  let worst = { size: 0, high: 0, low: 0 }; // a line that never falls keeps this one
  totals.forEach((total, i) => {
    if (total > totals[high]) high = i;
    const size = totals[high] - total;
    if (size > worst.size) worst = { size, high, low: i };
  });
  return worst;
}

// --- Without the storm ---

export const isIn = ({ day }, [first, last]) => first <= day && day <= last;

export const takeOut = (days, storm) => days.filter((one) => !isIn(one, storm));

// For the picture: the same days, but the total stays level through the storm.
export const levelOff = (days, storm) => days.map((one) => (isIn(one, storm) ? { ...one, made: 0 } : one));

// How much of the total the storm made. share is null if there was no profit to share.
export function shareOf(days, storm) {
  const others = takeOut(days, storm);
  const [total, rest] = [days, others].map((some) => runningTotals(some).at(-1));
  const made = total - rest;
  return { days: days.length - others.length, made, rest, total, share: total > 0 ? made / total : null };
}

// --- The numbers to show ---

// luck is how far luck alone could easily move the average. year.js says how it's worked out.
export function summarize(days) {
  const { games, average, luck, best, worst } = sumUp(days.map(({ made }) => made));
  const totals = runningTotals(days);
  const dayThatMade = (cents) => days.find(({ made }) => made === cents);
  return {
    count: games, // one game is one day here
    total: totals.at(-1),
    average,
    luck,
    drop: worstDrop(totals).size,
    best: dayThatMade(best),
    worst: dayThatMade(worst),
  };
}

export const couldBeLuck = ({ average, luck }) => Math.abs(average) <= luck;

// The same days again, one year at a time, and then the 12 months that end on the last day
export function periods(days) {
  const years = [...new Set(days.map(({ day }) => day.slice(0, 4)))];
  const { day: last } = days.at(-1);
  const yearBefore = `${last.slice(0, 4) - 1}${last.slice(4)}`;
  return [
    ...years.map((year) => ({ name: year, days: days.filter(({ day }) => day.startsWith(year)) })),
    { name: 'Last 12 months', days: days.filter(({ day }) => day > yearBefore) },
  ];
}

// How many calendar days between the first and the last aren't there, because a price is missing
export function missingDays(days) {
  const [first, last] = [days[0], days.at(-1)].map(({ day }) => Date.parse(day));
  return (last - first) / 86400_000 + 1 - days.length;
}
