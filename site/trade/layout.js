// Works out where things go on the price scale. It's only arithmetic, so it can
// be tested without a page. Prices are in whole cents and places are in pixels.
//
// The scale is squeezed like the map's: roomy around $25, and tighter the higher
// it goes. So an ordinary day leaves room to aim, and a storm day still fits.
//
// A view is the part of the scale on show: its low and high ends, squeezed.

import { squeeze } from '../js/scale.js';

const NARROWEST = 1; // around $25, a view this wide runs from about $9 to $45
const MARGIN = 0.12; // keep prices this far from both ends, as a share of the view

const levelOf = (price) => squeeze(price / 100);
const priceOf = (level) => (Math.sinh(level) / Math.sinh(squeeze(1))) * 100; // the way back

export const acrossView = (view, price) => (levelOf(price) - view.low) / (view.high - view.low);
export const priceAt = (view, across) => priceOf(view.low + across * (view.high - view.low));

// Pick a view that holds every clue and both of your prices. Those are already on
// the page, so the scale can't give the answer away. A clue's words stand to the
// right of its line, and words is the share of the view that they need.
export function fitView(clues, yours, words, view = null) {
  const levels = [...clues, ...yours].map(levelOf);
  const low = Math.min(...levels);
  const high = Math.max(...levels);
  const lastClue = Math.max(...clues.map(levelOf));

  // Center the prices, or move them left if that gives the last clue its room.
  const width = Math.max(NARROWEST, (high - low) / (1 - 2 * MARGIN));
  const centered = (width - (high - low)) / 2;
  const before = Math.max(width * MARGIN, Math.min(centered, width * (1 - words) - (lastClue - low)));
  const fresh = { low: low - before, high: low - before + width };
  if (!view) return fresh;

  // Hold still while the last view still does the job as well as a fresh one.
  const spare = ((view.high - view.low) * MARGIN) / 2;
  const squashed = (one) => Math.max(0, lastClue - (one.high - words * (one.high - one.low)));
  const holds = low >= view.low + spare && high <= view.high - spare && squashed(view) <= squashed(fresh) + 0.001;
  return holds ? view : fresh;
}

// The ruler's marks. Take round prices from the roundest down, and keep each one
// that has room. It gets a number too when its neighbors on both sides would fit
// one, which keeps the numbers regular. Where the scale is squeezed too tight for
// that, $10, $20, $50, $100, $200 and so on are the ones that stay evenly spaced.
const STEPS = [1000, 500, 100, 50, 10, 5, 1, 0.25].map((dollars) => dollars * 100);
const NUMBER = 50; // pixels of room for one number
const isOneTwoFive = (price) => /^[125]0+$/.test(Math.abs(price) / 100);

export function markRuler(view, width) {
  const marks = [];
  const place = (price) => acrossView(view, price) * width;
  const hasRoom = (x, list, room) => list.every((mark) => Math.abs(mark.x - x) >= room);
  const canHoldNumber = (x) => x > 24 && x < width - 24 && hasRoom(x, marks.filter(({ size }) => size === 'named'), NUMBER);
  for (const step of STEPS) {
    for (let price = Math.ceil(priceAt(view, 0) / step) * step; price <= priceAt(view, 1); price += step) {
      const x = place(price);
      const spacing = Math.min(place(price + step) - x, x - place(price - step));
      if (spacing < 5 || !hasRoom(x, marks, 4)) continue;
      const named = (spacing >= NUMBER || isOneTwoFive(price)) && canHoldNumber(x);
      marks.push({ price, x, size: named ? 'named' : spacing >= 20 ? 'middle' : 'fine' });
    }
  }
  return marks;
}

// Find each label a row above the ruler, where row 0 is the lowest. Its line runs
// down to the ruler, and its words stand to the right of the line.
//
// Going from right to left, each label sits just above every line its words pass
// over. That makes a staircase where no line ever cuts through words. A label
// with no room on the right stands on the left of its line instead, and then a
// crossing can't always be avoided, so it takes the row with the fewest.
export function placeLabels(labels, width) {
  const spots = labels.map(({ x, wide }) => {
    const fits = x + 6 + wide <= width || x - 6 - wide < 0;
    const left = fits ? x + 6 : x - 6 - wide;
    return { x, left, right: left + wide, wide, flipped: !fits, row: 0 };
  });
  const inOrder = [
    ...spots.filter(({ flipped }) => !flipped).sort((a, b) => b.x - a.x),
    ...spots.filter(({ flipped }) => flipped).sort((a, b) => a.x - b.x),
  ];
  inOrder.forEach((spot, i) => {
    const placed = inOrder.slice(0, i);
    const costs = labels.map((_, row) => row + sum(placed.map((other) => costOf({ ...spot, row }, other))));
    spot.row = costs.indexOf(Math.min(...costs));
  });
  return spots.map(({ row, left, wide }) => ({ row, left: Math.max(0, Math.min(left, width - wide)) }));
}

function costOf(spot, other) {
  const covers = ({ left, right }, x) => x > left - 4 && x < right + 4;
  if (spot.row === other.row) return spot.left < other.right + 10 && spot.right > other.left - 10 ? 1000 : 0;
  const [higher, lower] = spot.row > other.row ? [spot, other] : [other, spot];
  return covers(lower, higher.x) ? 50 : 0; // the higher one's line would cut through the lower one's words
}

const sum = (numbers) => numbers.reduce((total, number) => total + number, 0);
