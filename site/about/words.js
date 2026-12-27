// The About tab's sentences that are built from numbers. Python works the numbers out.

import { formatDay } from '../js/data.js';
import { formatPrice } from '../js/scale.js';

const date = (day) => formatDay(day, { month: 'long', day: 'numeric', year: 'numeric' });

// The best match and the worst one among the lines between the stars on Home.
export function describeMatches(zones, { within, last, lines }) {
  const name = (id) => zones.find((zone) => zone.id === id).name;
  const pair = (line) => line.zones.map(name).join(' and ');
  const share = (line) => `${Math.round(line.share * 100)}%`;
  const [best, worst] = [lines[0], lines.at(-1)];
  return (
    `The brightest joins ${pair(best)}: in the year up to ${date(last)}, their prices were within ` +
    `${formatPrice(within, true)} of each other in ${share(best)} of hours. The faintest joins ${pair(worst)}, at ${share(worst)}.`
  );
}

// Polaris's average miss when prices jumped, next to every other day of the test.
export function describeExtremes({ calm, extreme, spike }) {
  return (
    `Polaris misses most when it matters most. In the 12-month test it was off by ${formatPrice(extreme.bot)} on average when some hour of ` +
    `a zone's day cost more than ${formatPrice(spike.mark, true)}, against ${formatPrice(calm.bot)} on all other days.`
  );
}

// How far the auction's prices and Polaris's forecasts were from the real-time ones.
export function describeRealTime({ first, last, misses, widest }) {
  return (
    `Nobody sees all of it coming. On ${date(widest.day)}, the auction's prices averaged ${formatPrice(widest.auction, true)}, ` +
    `and real time came in at ${formatPrice(widest.real, true)}. From ${date(first)} to ${date(last)}, the auction was off by ` +
    `${formatPrice(misses.auction)} on average, and Polaris, which finishes before it, by ${formatPrice(misses.bot)}.`
  );
}
