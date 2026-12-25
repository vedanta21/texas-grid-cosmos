// The arithmetic behind the Desk's chart: candles, clock times, and what to show. Nothing
// here draws, so the tests can check all of it.
//
// A candle sums up what the price did in 5, 15 or 60 minutes. Its open is where the price
// started, its close is where it ended, and its high and low are how far it got in between.
//
// prices[m] is the price at the end of minute m, and prices[0] is midnight itself. So with
// 15-minute candles, the first one covers minutes 1 to 15 and the next one 16 to 30.

import { formatClock } from '../js/data.js';

// --- Candles ---

export function candlesOf(prices, volumes, size) {
  return Array.from({ length: countOf(prices, size) }, (_, i) => candleAt(i, prices, volumes, size));
}

// Only the last one, which is all that changes while time runs. Null before the first minute.
export function newestCandle(prices, volumes, size) {
  const count = countOf(prices, size);
  return count > 0 ? candleAt(count - 1, prices, volumes, size) : null;
}

// Candles that have begun. The newest one is usually not finished yet.
export const countOf = (prices, size) => Math.max(0, Math.ceil((prices.length - 1) / size));

// Candle number i. It opens where the one before it closed, so there's never a false gap.
export function candleAt(i, prices, volumes, size) {
  const start = i * size;
  const end = Math.min(start + size, prices.length - 1);
  const open = prices[start];
  const candle = { minute: start + 1, open, high: open, low: open, close: prices[end], volume: 0 };
  for (let m = start + 1; m <= end; m++) {
    candle.high = Math.max(candle.high, prices[m]);
    candle.low = Math.min(candle.low, prices[m]);
    candle.volume += volumes[m] ?? 0;
  }
  return candle;
}

// --- Clock times ---
//
// clock lists the day's hours. It's 0 to 23, except on the two days when the clocks change:
// one skips 2 AM, and the other has 1 AM twice.

const hourAt = (minute) => Math.floor(minute / 60);

// Such as "6 AM" or "6:15 AM". After the day's last hour it's midnight again.
export function clockAt(minute, clock) {
  const hour = formatClock(clock[hourAt(minute)] ?? 0);
  const past = minute % 60;
  return past ? hour.replace(' ', `:${String(past).padStart(2, '0')} `) : hour;
}

// From one time to another, such as "6:15 to 6:30 AM"
export function spanOf(from, to, clock) {
  const [start, end] = [clockAt(from, clock), clockAt(to, clock)];
  const sameHalf = start.slice(-2) === end.slice(-2);
  const again = clock[hourAt(to)] !== undefined && clock[hourAt(to)] === clock[hourAt(to) - 1] ? ' again' : ''; // the second 1 AM
  return `${sameHalf ? start.slice(0, -3) : start} to ${end}${again}`;
}

// The library needs a date for every candle. It gets the second day of 1970, so the page never
// holds the real one. The hours are the clock's own, because the library labels round hours first.
const MADE_UP_DAY = 86400; // seconds
const HOUR = 3600;

export function libraryTime(minute, clock) {
  const i = hourAt(minute);
  if (clock[i] === undefined) return MADE_UP_DAY + 24 * HOUR + (minute - clock.length * 60) * 60; // midnight, or later
  const hour = MADE_UP_DAY + clock[i] * HOUR;
  const past = (minute % 60) * 60;
  // No time may come twice. So when there are two 1 AMs, each one gets half of the hour.
  if (clock[i] === clock[i + 1]) return hour + past / 2;
  if (clock[i] === clock[i - 1]) return hour + (HOUR + past) / 2;
  return hour + past;
}

// --- What to show ---

// How many hours of candles to show. A size that isn't here shows the whole day.
const WIDE = { 5: 6 };
const NARROW = { 5: 2.5, 15: 8 };

// The first and last place to show, before you move the chart yourself. Place 0 is the day's
// first candle, and the place at midnight has no candle.
//
// room is the share of the width that the tags need after the newest price. A view that follows
// the price keeps it free all day, so in the evening it goes on past midnight. So does a phone's
// view of the whole day. On a wide screen the whole day ends at midnight.
export function usualView({ size, minute, minutes, narrow, room }) {
  const midnight = minutes / size;
  const now = minute / size;
  const hours = (narrow ? NARROW : WIDE)[size];
  if (!hours) return { from: 0, to: narrow ? Math.max(midnight, now / (1 - room)) : midnight };
  const back = (hours * 60) / size;
  const from = Math.max(0, now - back);
  return { from, to: from + back / (1 - room) };
}

const SMALLEST = 50; // cents from the lowest to the highest price, so a quiet night looks quiet
const NEAR = 0.15; // a line this close to the candles is always in view. It's a share of the usual price.
const TALLER = 2; // any other line may make the picture this many times as tall as the candles need
const SPARE = 0.12; // extra on both sides, so the axis doesn't have to move often
const EMPTY = 0.55; // it moves in again once less than this share is used

// The prices to show: the candles in view, and the order lines that are near them. If the prices
// shown now still fit, they stay, so the axis doesn't move with every step. usual is the day's
// usual price.
export function pricesToShow(now, { low, high }, lines = [], usual = 0) {
  const tall = Math.max(high - low, SMALLEST);
  let bottom = (low + high - tall) / 2;
  let top = bottom + tall;
  const away = (price) => Math.max(low - price, price - high, 0);
  for (const price of [...lines].sort((a, b) => away(a) - away(b))) {
    const [lower, higher] = [Math.min(bottom, price), Math.max(top, price)];
    if (away(price) <= NEAR * usual || higher - lower <= TALLER * tall) [bottom, top] = [lower, higher];
  }
  const fits = now && now.low <= bottom && now.high >= top && top - bottom >= EMPTY * (now.high - now.low);
  if (fits) return now;
  const spare = SPARE * (top - bottom);
  return { low: bottom - spare, high: top + spare };
}

// --- The times under the chart ---

const EVERY = [15, 30, 60, 120, 180, 360, 720]; // minutes from one time to the next
const APART = 16; // pixels between two of them. It decides how many there are.
const CLOSEST = 8; // pixels. At the edges of the chart, two of them may be this near.

// Round times, as many as there's room for. One that would be cut off at the edge is left out.
// xOf turns a minute into pixels, and wideOf says how wide some words are.
export function timeLabels({ clock, width, xOf, wideOf }) {
  const midnight = clock.length * 60;
  const onTheClock = (minute) => clock[hourAt(minute)] * 60 + (minute % 60);
  let labels = [];
  for (const every of EVERY) {
    if (xOf(every) - xOf(0) < wideOf(every < 60 ? '10:15 AM' : '10 AM') + APART) continue;
    const between = Array.from({ length: midnight / 15 - 1 }, (_, i) => (i + 1) * 15).filter((minute) => onTheClock(minute) % every === 0);
    labels = [];
    let crowded = false;
    // The day's two ends go first. They're right at the edge, so they may move in a little.
    for (const minute of [0, midnight, ...between]) {
      const text = clockAt(minute, clock).replace(/^12 PM$/, 'Noon');
      const wide = wideOf(text);
      const [first, last] = [wide / 2, width - wide / 2];
      let x = xOf(minute);
      if (x < -1 || x > width + 1) continue;
      if (minute === 0 || minute === midnight) x = Math.max(first, Math.min(last, x));
      if (x < first || x > last) continue;
      if (labels.some((other) => Math.abs(other.x - x) < (other.wide + wide) / 2 + CLOSEST)) crowded = true;
      else labels.push({ text, x, wide });
    }
    if (!crowded) break;
  }
  return labels;
}

// --- The words of your trades ---

export const ARROW = { wide: 12, tall: 9, away: 2 }; // pixels. It's this far from its price.
const LINE = 16; // pixels, the height of a line of words
const CLEAR = 3; // pixels between the words and what they step around
const FAR = 0.45; // a share of the height. Further away, nobody could tell which arrow they belong to.

const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

// From start, slide a line of words down (or up) until nothing's in its way. away is how far it went.
function slide({ left, right, start, down }, others) {
  let edge = start;
  for (;;) {
    const box = { left, right, top: down ? edge : edge - LINE, bottom: down ? edge + LINE : edge, away: Math.abs(edge - start) };
    const hit = others.find((other) => overlap(box, other));
    if (!hit) return box;
    edge = down ? hit.bottom + CLEAR : hit.top - CLEAR;
  }
}

// Where the words of your trades go. Every arrow is at its price: a buy points up from below it,
// and a sell points down from above. The words go under the candles for a buy and over them for a
// sell, and a thin line ties them to the arrow. If the nearest free spot is too far, they go right
// next to the arrow, on top of the candles. A trade whose words fit nowhere gets null, and keeps
// its arrow.
//
// Each trade is { x, y, buy, wide } in pixels, and wide is how much room its words need. room is
// { width, top, bottom, candles }, and each candle is a box: { left, right, top, bottom }.
export function placeWords(trades, room) {
  // Words can be centered on their arrow, or reach out to its left or right. Whichever of these
  // you prefer can block the next trade, so try all three and keep the one with the most words.
  let best = { score: -1 };
  for (const sides of [[0, -1, 1], [-1, 0, 1], [1, 0, -1]]) {
    const places = placeInOrder(trades, room, sides);
    const score = places.reduce((sum, place) => sum + (place ? (place.free ? 2 : 1) : 0), 0);
    if (score > best.score) best = { places, score };
    if (score === 2 * trades.length) break; // it can't get any better
  }
  return best.places;
}

function placeInOrder(trades, { width, top, bottom, candles = [] }, sides) {
  const reach = ARROW.away + ARROW.tall;
  const arrows = trades.map(({ x, y, buy }) => ({ left: x - ARROW.wide / 2, right: x + ARROW.wide / 2, top: buy ? y : y - reach, bottom: buy ? y + reach : y }));
  const [words, lines] = [[], []]; // the ones that have their place already

  return trades.map(({ x, y, buy, wide }) => {
    const start = buy ? y + reach : y - reach;
    const lineTo = ({ away }) => ({ left: x - 1, right: x + 1, top: buy ? start : start - away, bottom: buy ? start + away : start });
    // Nothing in `others` may be under the words, and nothing in `solid` under their line.
    const nearest = (others, solid, far) => sides
      .map((side) => x + (side * (wide - ARROW.wide)) / 2)
      .map((middle) => slide({ left: middle - wide / 2, right: middle + wide / 2, start, down: buy }, others))
      .filter((box) => box.left >= 0 && box.right <= width && box.top >= top && box.bottom <= bottom && box.away <= far)
      .filter((box) => !solid.some((other) => overlap(lineTo(box), other)))
      .sort((a, b) => a.away - b.away)[0];

    const drawn = [...arrows, ...words, ...lines];
    const far = FAR * (bottom - top);
    // If it has to be, the line passes behind another arrow. It never goes through words.
    const free = nearest([...drawn, ...candles], drawn, far) ?? nearest([...drawn, ...candles], words, far);
    const box = free ?? nearest(drawn, words, 0);
    if (!box) return null;
    words.push(box);
    lines.push(lineTo(box));
    return { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2, away: box.away, free: Boolean(free) };
  });
}
