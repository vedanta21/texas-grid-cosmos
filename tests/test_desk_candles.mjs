// Checks the arithmetic behind the Desk's chart: candles, clock times, what it shows, and
// where the words of your trades go. Run with: node --test "tests/*.mjs"

import assert from 'node:assert/strict';
import test from 'node:test';
import { ARROW, candlesOf, clockAt, libraryTime, placeWords, pricesToShow, spanOf, timeLabels, usualView } from '../site/desk/candles.js';
import { seededRandom } from '../site/js/random.js';

const SIZES = [5, 15, 60];
const CLOCKS = {
  1380: [0, 1, ...Array.from({ length: 21 }, (_, i) => i + 3)], // the clocks skip 2 AM
  1440: Array.from({ length: 24 }, (_, i) => i),
  1500: [0, 1, ...Array.from({ length: 23 }, (_, i) => i + 1)], // 1 AM comes twice
};

// A price that wanders, jumps every 15 minutes, spikes to ten times itself and goes below zero
function pretendPrices(seed, minutes = 1440) {
  const random = seededRandom(seed);
  let price = 3000;
  const prices = [price];
  const volumes = [0];
  for (let m = 1; m <= minutes; m++) {
    price += Math.round((random() - 0.5) * (m % 15 ? 10 : 300)) / 2;
    if (m === 700) price *= 10;
    if (m === 760) price = -450;
    prices.push(price);
    volumes.push(Math.floor(random() * 30));
  }
  return { prices, volumes };
}

const sum = (values) => values.reduce((total, value) => total + value, 0);

// --- Candles ---

test('a candle has the first, highest, lowest and last price of its minutes', () => {
  const prices = [100, 102, 99, 101, 105, 104, 110];
  const volumes = [0, 1, 2, 3, 4, 5, 6];
  assert.deepEqual(candlesOf(prices, volumes, 3), [
    { minute: 1, open: 100, high: 102, low: 99, close: 101, volume: 6 },
    { minute: 4, open: 101, high: 110, low: 101, close: 110, volume: 15 },
  ]);
});

test('the newest candle counts only the minutes that are over', () => {
  const candle = candlesOf([100, 102, 99, 101, 95], [0, 1, 2, 3, 4], 3).at(-1);
  assert.deepEqual(candle, { minute: 4, open: 101, high: 101, low: 95, close: 95, volume: 4 });
});

test('before the first minute is over there are no candles', () => {
  assert.deepEqual(candlesOf([100], [0], 15), []);
  assert.deepEqual(candlesOf([], [], 15), []);
});

test('every candle opens where the one before it closed, so there are no false gaps', () => {
  for (const size of SIZES) {
    const { prices, volumes } = pretendPrices(size);
    const candles = candlesOf(prices, volumes, size);
    assert.equal(candles.length, 1440 / size);
    assert.equal(candles[0].open, prices[0]);
    assert.equal(candles.at(-1).close, prices.at(-1));
    candles.forEach(({ minute, open, high, low, close }, i) => {
      assert.equal(minute, i * size + 1);
      if (i) assert.equal(open, candles[i - 1].close);
      const inside = [open, ...prices.slice(minute, minute + size)];
      assert.deepEqual([high, low, close], [Math.max(...inside), Math.min(...inside), prices[minute + size - 1]]);
    });
  }
});

test('all three sizes have the same day in them', () => {
  const { prices, volumes } = pretendPrices(4);
  for (const size of SIZES) {
    const candles = candlesOf(prices, volumes, size);
    assert.equal(sum(candles.map(({ volume }) => volume)), sum(volumes));
    assert.equal(Math.max(...candles.map(({ high }) => high)), Math.max(...prices));
    assert.equal(Math.min(...candles.map(({ low }) => low)), Math.min(...prices));
  }
});

test('a candle that is over never changes, so the chart only has to redraw the newest one', () => {
  const { prices, volumes } = pretendPrices(9);
  for (const size of SIZES) {
    const all = candlesOf(prices, volumes, size);
    for (let minute = 1; minute <= 1440; minute += 7) {
      const sofar = candlesOf(prices.slice(0, minute + 1), volumes.slice(0, minute + 1), size);
      const over = Math.floor(minute / size);
      assert.equal(sofar.length, Math.ceil(minute / size));
      assert.deepEqual(sofar.slice(0, over), all.slice(0, over));
    }
  }
});

// --- Clock times ---

test('minutes become Texas clock times', () => {
  const clock = CLOCKS[1440];
  const times = { 0: '12 AM', 5: '12:05 AM', 360: '6 AM', 375: '6:15 AM', 720: '12 PM', 1435: '11:55 PM', 1440: '12 AM' };
  for (const [minute, text] of Object.entries(times)) assert.equal(clockAt(Number(minute), clock), text);
});

test('one day skips 2 AM, and the other has 1 AM twice', () => {
  const hours = (minutes) => [0, 60, 120, 180, 240].map((minute) => clockAt(minute, CLOCKS[minutes]));
  assert.deepEqual(hours(1380), ['12 AM', '1 AM', '3 AM', '4 AM', '5 AM']);
  assert.deepEqual(hours(1500), ['12 AM', '1 AM', '1 AM', '2 AM', '3 AM']);
  assert.equal(clockAt(1380, CLOCKS[1380]), '12 AM');
  assert.equal(clockAt(1500, CLOCKS[1500]), '12 AM');
});

test('a candle says from when to when it goes', () => {
  assert.equal(spanOf(375, 390, CLOCKS[1440]), '6:15 to 6:30 AM');
  assert.equal(spanOf(705, 720, CLOCKS[1440]), '11:45 AM to 12 PM');
  assert.equal(spanOf(1380, 1440, CLOCKS[1440]), '11 PM to 12 AM');
  assert.equal(spanOf(60, 120, CLOCKS[1380]), '1 to 3 AM');
  assert.equal(spanOf(60, 120, CLOCKS[1500]), '1 to 1 AM again');
  assert.equal(spanOf(120, 180, CLOCKS[1500]), '1 to 2 AM');
});

test("the library's times always go forward, and hold no real date", () => {
  for (const [minutes, clock] of Object.entries(CLOCKS)) {
    const times = Array.from({ length: minutes / 5 + 1 }, (_, i) => libraryTime(i * 5, clock));
    times.forEach((time, i) => i && assert.ok(time > times[i - 1], `minute ${i * 5} of ${minutes}`));
    const days = new Set(times.slice(0, -1).map((time) => new Date(time * 1000).toISOString().slice(0, 10)));
    assert.deepEqual([...days], ['1970-01-02']);
    assert.equal(times.at(-1), 2 * 86400); // midnight, when the made-up day ends
    const later = [5, 15, 60, 90].map((minute) => libraryTime(Number(minutes) + minute, clock) - 2 * 86400);
    assert.deepEqual(later, [300, 900, 3600, 5400]); // the empty places after it go on from there
  }
});

test('the made-up day has the same hours as the clock, so round hours get the labels', () => {
  for (const [minutes, clock] of Object.entries(CLOCKS)) {
    for (let minute = 180; minute < minutes; minute += 60) {
      assert.equal(new Date(libraryTime(minute, clock) * 1000).getUTCHours(), clock[minute / 60]);
    }
  }
});

// --- What to show ---

const ROOM_FOR_TAGS = { wide: 0.4, narrow: 0.45 }; // shares of the width

test('a wide screen shows the whole day, and 5-minute candles the last 6 hours', () => {
  const room = ROOM_FOR_TAGS.wide;
  for (const size of [15, 60]) {
    for (const minutes of [1380, 1440, 1500]) {
      for (const minute of [0, 700, minutes]) assert.deepEqual(usualView({ size, minute, minutes, narrow: false, room }), { from: 0, to: minutes / size });
    }
  }
  const { from, to } = usualView({ size: 5, minute: 720, minutes: 1440, narrow: false, room });
  assert.equal(from * 5, 720 - 6 * 60);
  assert.ok(to * 5 > 720);
});

test('a phone shows the whole day in hours, the last 8 in quarters, and the last 2 and a half in fives', () => {
  const from = (size) => (usualView({ size, minute: 900, minutes: 1440, narrow: true, room: ROOM_FOR_TAGS.narrow }).from * size) / 60;
  assert.deepEqual([60, 15, 5].map(from), [0, 7, 12.5]);
});

test('the tags have their room after the newest price all day long, and the view always has that price in it', () => {
  for (const [narrow, room] of [[true, ROOM_FOR_TAGS.narrow], [false, ROOM_FOR_TAGS.wide]]) {
    for (const size of SIZES) {
      if (!narrow && size > 5) continue; // the whole day, which ends at midnight
      for (const minutes of [1380, 1440, 1500]) {
        for (let minute = 0; minute <= minutes; minute += 7) {
          const { from, to } = usualView({ size, minute, minutes, narrow, room });
          assert.ok(from >= 0 && from <= minute / size);
          assert.ok((to - minute / size) / (to - from) >= room - 1e-9, `${size} at ${minute}`);
        }
      }
    }
  }
});

test('a view that follows the price never changes its width', () => {
  for (const [size, narrow] of [[5, true], [15, true], [5, false]]) {
    const wide = Array.from({ length: 1441 }, (_, minute) => usualView({ size, minute, minutes: 1440, narrow, room: 0.45 })).map(({ from, to }) => (to - from).toFixed(6));
    assert.equal(new Set(wide).size, 1);
  }
});

test('the axis fits the candles, and the lines that are near them', () => {
  const candles = { low: 3000, high: 3200 };
  const { low, high } = pricesToShow(null, candles, [2900, 3290]);
  assert.ok(low < 2900 && high > 3290);
  const far = pricesToShow(null, candles, [2000, 9000]);
  assert.ok(far.low > 2900 && far.high < 3300); // two far lines don't squash the candles
  assert.deepEqual(pricesToShow(null, candles, [2000, 9000]), pricesToShow(null, candles));
});

test('entry, take-profit and stop-loss are on the axis, even on a quiet night', () => {
  const usual = 3026;
  const [entry, take, loss, limit] = [3010, 3010 + 0.12 * usual, 3010 - 0.06 * usual, 3010 - 0.4 * usual];
  const night = { low: 3000, high: 3040 };
  const { low, high } = pricesToShow(null, night, [entry, take, loss, limit], usual);
  assert.ok(low < loss && high > take);
  assert.ok(low > limit); // that one is too far, so its tag gets an arrow
  assert.ok(pricesToShow(null, night, [take]).high < take); // without a usual price only the candles decide
});

test('one line near the candles never pulls in another that is far from them', () => {
  const { high } = pricesToShow(null, { low: 3000, high: 3040 }, [3440, 3840], 3000);
  assert.ok(high > 3440 && high < 3840);
});

test("the axis doesn't move while everything still fits", () => {
  const before = pricesToShow(null, { low: 3000, high: 3200 });
  assert.equal(pricesToShow(before, { low: 2995, high: 3210 }), before);
  assert.equal(pricesToShow(before, { low: 3040, high: 3200 }), before);
  assert.notEqual(pricesToShow(before, { low: 3000, high: 3300 }), before);
});

test('over a whole day the axis moves only now and then, and every price is on it', () => {
  const { prices } = pretendPrices(12);
  let shown = null;
  let moves = 0;
  for (let minute = 1; minute <= 1440; minute++) {
    const some = prices.slice(Math.max(0, minute - 360), minute + 1);
    const needed = { low: Math.min(...some), high: Math.max(...some) };
    const next = pricesToShow(shown, needed);
    if (next !== shown) moves++;
    shown = next;
    assert.ok(shown.low < needed.low && shown.high > needed.high);
  }
  assert.ok(moves < 60, `${moves} moves in 1440 steps`);
});

test('a spike that has left the picture makes room again, and a quiet night stays quiet', () => {
  const spike = pricesToShow(null, { low: 3000, high: 30000 });
  const after = pricesToShow(spike, { low: 3000, high: 3300 });
  assert.ok(after.high < 3400);
  const quiet = pricesToShow(null, { low: 3100, high: 3101 });
  assert.ok(quiet.high - quiet.low >= 50);
});

// --- The times under the chart ---

const wideOf = (text) => text.length * 7.7;
const minutesWide = (from, perMinute) => (minute) => (minute - from) * perMinute;

test('a whole day has evenly spaced times, with midnight at both ends', () => {
  const labels = timeLabels({ clock: CLOCKS[1440], width: 574, xOf: minutesWide(-7, 574 / 1454), wideOf });
  const texts = [...labels].sort((a, b) => a.x - b.x).map(({ text }) => text);
  assert.deepEqual(texts, ['12 AM', '3 AM', '6 AM', '9 AM', 'Noon', '3 PM', '6 PM', '9 PM', '12 AM']);
});

test('the times of a whole day are evenly spaced on every width', () => {
  for (let width = 220; width <= 1600; width += 7) {
    const labels = timeLabels({ clock: CLOCKS[1440], width, xOf: minutesWide(-7, width / 1454), wideOf }).sort((a, b) => a.x - b.x);
    const inside = labels.slice(1, -1).map(({ x }) => x);
    const steps = new Set(inside.slice(1).map((x, i) => Math.round(x - inside[i])));
    assert.ok(steps.size <= 2 && Math.max(...steps, 0) - Math.min(...steps, Infinity) <= 1, `${width}: ${labels.map(({ text }) => text)}`);
    assert.deepEqual([labels[0].text, labels.at(-1).text], ['12 AM', '12 AM']);
  }
});

test('no time is cut off at the edge, and no two touch, wherever the chart is', () => {
  for (const clock of Object.values(CLOCKS)) {
    for (let seed = 1; seed <= 300; seed++) {
      const random = seededRandom(seed);
      const width = 200 + random() * 900;
      const across = 60 + random() * 1700; // minutes in view
      const from = random() * 1400 - 100;
      const labels = timeLabels({ clock, width, xOf: minutesWide(from, width / across), wideOf });
      const boxes = labels.map(({ text, x }) => [x - wideOf(text) / 2, x + wideOf(text) / 2]).sort((a, b) => a[0] - b[0]);
      boxes.forEach(([left, right], i) => {
        assert.ok(left >= -1e-9 && right <= width + 1e-9);
        if (i) assert.ok(left - boxes[i - 1][1] >= 5);
      });
    }
  }
});

test('every time stands under its own minute, and only on a round hour or quarter', () => {
  const xOf = minutesWide(600, 4);
  const labels = timeLabels({ clock: CLOCKS[1440], width: 600, xOf, wideOf });
  assert.deepEqual(labels.map(({ text }) => text), ['10:30 AM', '11 AM', '11:30 AM', 'Noon']);
  assert.deepEqual(labels.map(({ x }) => x), [630, 660, 690, 720].map(xOf));
});

test('nothing is written after midnight', () => {
  const labels = timeLabels({ clock: CLOCKS[1440], width: 300, xOf: minutesWide(1200, 0.7), wideOf });
  assert.deepEqual(labels.map(({ text }) => text).sort(), ['10 PM', '12 AM']);
});

test('the day without a 2 AM and the day with two 1 AMs have the right times', () => {
  const texts = (minutes) => timeLabels({ clock: CLOCKS[minutes], width: 400, xOf: minutesWide(-20, 1), wideOf }).sort((a, b) => a.x - b.x).map(({ text }) => text);
  assert.deepEqual(texts(1380), ['12 AM', '1 AM', '3 AM', '4 AM', '5 AM', '6 AM', '7 AM']);
  assert.deepEqual(texts(1500), ['12 AM', '1 AM', '1 AM', '2 AM', '3 AM', '4 AM', '5 AM']);
});

// --- The words of your trades ---

const ROOM = { width: 575, top: 24, bottom: 300 };
const boxesOf = (trades, candles) => placeWords(trades, { ...ROOM, candles }).map((place, i) => place && {
  left: place.x - trades[i].wide / 2, right: place.x + trades[i].wide / 2, top: place.y - 8, bottom: place.y + 8,
});
const arrowOf = ({ x, y, buy }) => {
  const far = y + (buy ? 1 : -1) * (ARROW.away + ARROW.tall);
  return { left: x - ARROW.wide / 2, right: x + ARROW.wide / 2, top: Math.min(y, far), bottom: Math.max(y, far) };
};
const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

test('words go under a buy and over a sell', () => {
  const trades = [{ x: 100, y: 150, buy: true, wide: 60 }, { x: 300, y: 150, buy: false, wide: 60 }];
  const [buy, sell] = placeWords(trades, ROOM);
  assert.equal(buy.x, 100);
  assert.ok(buy.y > 150 + ARROW.tall);
  assert.equal(sell.x, 300);
  assert.ok(sell.y < 150 - ARROW.tall);
});

test('words step around the candles, and stay as near to their arrow as they can', () => {
  // A candle hangs down below the buy, and there's nothing to the left of it.
  const candles = [{ left: 94, right: 106, top: 100, bottom: 200 }, { left: 106, right: 160, top: 100, bottom: 260 }];
  const [place] = placeWords([{ x: 100, y: 150, buy: true, wide: 60 }], { ...ROOM, candles });
  assert.ok(place.free && place.x < 100); // to the left
  assert.ok(place.y - 8 >= 200 && place.y - 8 < 205); // right under the first candle
});

test('words with candles all around them go right next to the arrow, and say so', () => {
  const candles = [{ left: 0, right: 575, top: 24, bottom: 300 }];
  const [place] = placeWords([{ x: 100, y: 150, buy: true, wide: 60 }], { ...ROOM, candles });
  assert.deepEqual([place.free, place.away], [false, 0]);
});

test('a buy right above a sell: both keep their words, on the far sides of both arrows', () => {
  const trades = [{ x: 200, y: 140, buy: true, wide: 60 }, { x: 201, y: 165, buy: false, wide: 50 }];
  const [buy, sell] = placeWords(trades, ROOM);
  assert.ok(buy.y > 165 && sell.y < 140);
});

test('words make way for the next trade when there is a choice', () => {
  const trades = [{ x: 159, y: 100, buy: false, wide: 51 }, { x: 168, y: 123, buy: true, wide: 69 }, { x: 171, y: 118, buy: false, wide: 52 }];
  assert.ok(placeWords(trades, ROOM).every((place) => place?.free)); // centered, the first words would block the third arrow
});

test('two trades close together both keep their words, and nothing covers anything', () => {
  const trades = [{ x: 144, y: 150, buy: true, wide: 62 }, { x: 167, y: 154, buy: false, wide: 52 }, { x: 180, y: 151, buy: true, wide: 62 }];
  const boxes = boxesOf(trades);
  assert.ok(boxes.every(Boolean));
  assert.ok(!overlap(boxes[0], boxes[1]) && !overlap(boxes[0], boxes[2]) && !overlap(boxes[1], boxes[2]));
});

test('with many trades some words are left out, but no two ever cover each other, an arrow or a tie', () => {
  let named = 0;
  let total = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const random = seededRandom(seed);
    const count = 2 + Math.floor(random() * 30);
    const candles = Array.from({ length: 96 }, (_, i) => ({ left: i * 6, right: i * 6 + 6, top: 60 + random() * 80, bottom: 150 + random() * 80 }));
    const trades = Array.from({ length: count }, () => ({ x: 20 + random() * 500, y: 60 + random() * 160, buy: random() < 0.5, wide: 50 + random() * 30 }));
    const places = placeWords(trades, { ...ROOM, candles });
    const boxes = boxesOf(trades, candles);
    const shown = boxes.filter(Boolean);
    named += shown.length;
    total += count;
    for (const box of shown) {
      assert.ok(box.left >= 0 && box.right <= ROOM.width && box.top >= ROOM.top - 0.001 && box.bottom <= ROOM.bottom + 0.001);
      assert.ok(shown.every((other) => other === box || !overlap(box, other)));
      assert.ok(trades.every((trade) => !overlap(box, arrowOf(trade))));
    }
    trades.forEach(({ x, y, buy }, i) => {
      if (!places[i]) return;
      assert.ok(buy ? boxes[i].top > y : boxes[i].bottom < y);
      if (places[i].free) assert.ok(candles.every((candle) => !overlap(boxes[i], candle)));
      const { top, bottom } = arrowOf(trades[i]);
      const tie = { left: x - 0.5, right: x + 0.5, top: buy ? bottom : boxes[i].bottom, bottom: buy ? boxes[i].top : top };
      assert.ok(shown.every((other) => other === boxes[i] || !overlap(tie, other)));
    });
  }
  assert.ok(named / total > 0.5, `${named} of ${total} have their words`);
});
