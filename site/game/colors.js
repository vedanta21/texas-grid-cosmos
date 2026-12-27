// The color of a price in the game: green when power is cheap, red when it's expensive. In between
// it passes through white, because green mixed straight into red turns brown.

import { hexToRgb } from '../js/scale.js';

// Dollars for each megawatt-hour. Half of all prices are between about $15 and $40.
export const STOPS = [[15, '#3be3a4'], [45, '#f4efe6'], [130, '#ff4d5e']];

export function priceColor(cents) {
  const price = cents / 100;
  const at = STOPS.findIndex(([stop]) => stop >= price);
  if (at === 0) return hexToRgb(STOPS[0][1]);
  if (at === -1) return hexToRgb(STOPS.at(-1)[1]);
  const [[low, from], [high, to]] = [STOPS[at - 1], STOPS[at]];
  const [a, b] = [hexToRgb(from), hexToRgb(to)];
  return a.map((value, i) => value + (b[i] - value) * ((price - low) / (high - low)));
}

export const priceCss = (cents) => `rgb(${priceColor(cents).map((value) => Math.round(value * 255)).join(' ')})`;
