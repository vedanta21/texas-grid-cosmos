// The home page's sentences that hold numbers.

import { clockHour, dayOf, formatClock, formatDay } from '../js/data.js';
import { formatPrice, moodAt } from '../js/scale.js';

// Where the row of numbers comes from.
export function describeScore({ first, last }) {
  const date = (day) => formatDay(day, { month: 'short', day: 'numeric', year: 'numeric' });
  return `In dollars per megawatt-hour, for ${date(first)} to ${date(last)}. The bot was replayed for those days. The simple guess is last week's price.`;
}

// What the picture behind the words means, at the newest hour that has begun. It comes
// from loadNow, and current is false if that hour is already over.
export function describeSky({ code, average, current }) {
  const mood = moodAt(average);
  const price = current
    ? `Right now power costs ${formatPrice(average)} on average`
    : `At ${formatClock(clockHour(code))} on ${formatDay(dayOf(code), { month: 'long', day: 'numeric' })}, power cost ${formatPrice(average)} on average`;
  const sky =
    mood < 0.2
      ? "so the sky is emerald. It turns crimson as prices climb."
      : mood < 0.8
        ? 'so crimson is spreading through the sky.'
        : "so the sky burns crimson. It's emerald when power is cheap.";
  return `The 8 stars are the zones of the Texas market, and lines join the ones whose prices match most often. ${price}, ${sky}`;
}
