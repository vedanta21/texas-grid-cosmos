// The Paper Trader's sentences and amounts. Money comes in as whole cents.

import { formatDay } from '../js/data.js';
import { formatPrice } from '../js/scale.js';
import { couldBeLuck } from './ledger.js';

export const money = (cents) => formatPrice(cents / 100);
const whole = (cents) => formatPrice(cents / 100, true);

// A gain always shows its sign, so nobody has to rely on its color.
export const signed = (cents) => (cents > 0 ? `+${money(cents)}` : money(cents));
export const signedWhole = (cents) => (cents >= 50 ? `+${whole(cents)}` : whole(cents));
export const colorOf = (cents) => (cents > 0 ? 'up' : cents < 0 ? 'down' : '');

export const count = (days) => `${days.toLocaleString('en-US')} days`;
export const nameDay = (day) => formatDay(day, { month: 'long', day: 'numeric', year: 'numeric' });

// "January 23 to 31". Both ends are in the same month.
export const nameStorm = ([first, last]) => `${formatDay(first, { month: 'long', day: 'numeric' })} to ${Number(last.slice(8))}`;

// What share of the profit the storm made. It can be more than all of it, if the other days
// lost money. Then a share says little, so give both totals instead.
export function describeShare({ days, made, rest, total, share }) {
  if (share === null || share > 1) return `Without one storm, the total is ${signedWhole(rest)} instead of ${signedWhole(total)}.`;
  return `One storm made ${Math.round(share * 100)}% of the profit in ${days} days: ${whole(made)} of ${whole(total)}.`;
}

// Whether an average could be luck. The sentence starts with what, like "What's left is".
export function describeLuck(what, { average, luck }) {
  const verdict = couldBeLuck({ average, luck }) ? 'so it could all be luck' : "so it's probably not just luck";
  return `${what} ${money(average)} a day, and luck alone could move that by ${money(luck)}, ${verdict}.`;
}

// How the two markets' averages made one day's result
export const explainDay = ({ day, sold, paid, made }) =>
  `On ${nameDay(day)}, the auction averaged ${money(sold)} a megawatt-hour and real time ${money(paid)}, ` +
  `so the day ${made < 0 ? 'lost' : 'made'} ${whole(Math.abs(made))}.`;

// The picture, for people who can't see it. drop comes from worstDrop.
export function describeLine(days, totals, { size, high, low }) {
  const dayOf = (place) => (place === 0 ? 'the start' : nameDay(days[place - 1].day));
  return (
    `The total after each day, from ${nameDay(days[0].day)} to ${nameDay(days.at(-1).day)}. It ends at ${signedWhole(totals.at(-1))}. ` +
    `The worst drop, ${signedWhole(-size)}, runs from ${dayOf(high)} to ${dayOf(low)}.`
  );
}
