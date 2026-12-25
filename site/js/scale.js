// How a price becomes a height, a color and a brightness.
//
// Prices run from about -$20 to $9,000, but half of all hours are between $18
// and $38. An ordinary scale would flatten those normal hours into nothing. So
// we squeeze prices with asinh, a function that acts like an ordinary scale
// near $0 and like a logarithm (each step multiplies the price) far above it.
// Unlike a logarithm, it also works for zero and for negative prices.

import { keepTogether } from './data.js';

const NEAR_ZERO = 25; // dollars; below this the scale is close to ordinary
const HEIGHT_PER_STEP = 0.64; // tall enough to see, short enough that $9,000 stays on screen
const TOP_PRICE = 9000;

export const squeeze = (price) => Math.asinh(price / NEAR_ZERO);

// The color of the sky. 0 is fully emerald, at the typical price or below. 1 is
// fully crimson, at $500 and above. In between it follows the squeezed scale.
export const TYPICAL_PRICE = 26; // the middle price of all hours since 2024
export const STORM_PRICE = 500;

export function moodAt(price) {
  if (price === null) return 0;
  const share = (squeeze(price) - squeeze(TYPICAL_PRICE)) / (squeeze(STORM_PRICE) - squeeze(TYPICAL_PRICE));
  return Math.min(1, Math.max(0, share));
}

// The plain average of the 8 zones, or null if none has a price.
export function averageOf(prices) {
  const known = prices.filter((price) => price !== null);
  return known.length ? known.reduce((sum, price) => sum + price, 0) / known.length : null;
}

// These take a squeezed price, so stars can glide between two prices evenly.
export const heightAt = (level) => level * HEIGHT_PER_STEP;
export const brightnessAt = (level) =>
  Math.min(1, 0.34 + 0.66 * (Math.max(level, 0) / squeeze(TOP_PRICE)));

// Cool below a typical price, white near it (the middle price is $26), then warmer.
const COLORS = [
  [-20, '#2f4dff'],
  [0, '#4c78ff'],
  [15, '#86b0ff'],
  [26, '#dbe7ff'],
  [40, '#fff0cf'],
  [75, '#ffd176'],
  [150, '#ffa640'],
  [500, '#ff7430'],
  [2000, '#ff4433'],
  [9000, '#ff1c28'],
].map(([price, hex]) => [squeeze(price), hexToRgb(hex)]);

export function hexToRgb(hex) {
  return [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255);
}

export function colorAt(level) {
  let above = COLORS.findIndex(([stop]) => stop >= level);
  if (above === -1) above = COLORS.length - 1;
  if (above === 0) above = 1;
  const [low, lowColor] = COLORS[above - 1];
  const [high, highColor] = COLORS[above];
  const share = Math.min(1, Math.max(0, (level - low) / (high - low)));
  return lowColor.map((value, i) => value + (highColor[i] - value) * share);
}

export function cssColor(price) {
  return `rgb(${colorAt(squeeze(price)).map((value) => Math.round(value * 255)).join(' ')})`;
}

const dollars = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
});

const wholeDollars = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});

export function formatPrice(price, whole = false) {
  if (price === null) return 'No price';
  const text = (whole ? wholeDollars : dollars).format(price);
  return text === '-$0' ? '$0' : text.replace('-', '\u2212');
}

// For sentences: a line never ends inside "8 AM", and never between a minus sign and its amount,
// or −$10 would read like $10. The invisible \u2060 stops a line from ending there.
export const keepWhole = (text) => keepTogether(text).replaceAll('\u2212$', '\u2212\u2060$');

// How a price compares with the same hour one week earlier, in words. Prices are whole
// cents, so compare them as cents: 28.53 - 28.52 isn't exactly 0.01 on a computer.
export function describeGap(price, lastWeek) {
  if (price === null) return '';
  if (lastWeek === null) return 'No price a week earlier';
  const cents = Math.round(price * 100) - Math.round(lastWeek * 100);
  if (cents === 0) return "Same as last week's price";
  return `${formatPrice(Math.abs(cents) / 100)} ${cents > 0 ? 'above' : 'below'} last week's price`;
}

// How brightly the arc between two stars glows, from 0 to 1. Any gap at all shows
// softly. Above $20, each doubling of the gap adds the same amount, up to $200.
const GAP_GROWS = 20;
const GAP_FULL = 200;
const GAP_FAINTEST = 0.65;
export const GAP_AT_REST = 100; // smaller gaps show only while you point at a star

export function gapGlow(priceA, priceB) {
  if (priceA === null || priceB === null || priceA === priceB) return 0;
  const gap = Math.abs(priceA - priceB);
  const growth = Math.log(gap / GAP_GROWS) / Math.log(GAP_FULL / GAP_GROWS); // 0 at $20 and 1 at $200
  return Math.min(1, GAP_FAINTEST + (1 - GAP_FAINTEST) * Math.max(0, growth));
}
