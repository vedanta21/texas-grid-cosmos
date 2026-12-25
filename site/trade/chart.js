// Draws a hidden day at any moment, from midnight to midnight.
//
// Two pictures share one clock. On top, each hour's price: the auction's as a faint line,
// and the real ones as stars, once they're out. Below, the day's average, which is what a
// contract pays. A point of light marks what the market expects it to be now, and a beam
// ahead of it shows where it will likely land at midnight. Everyone's prices are around it.
//
// Time is the only thing that moves. Playing a turn lets it run for 3 hours, and a replay
// lets it run through the whole day. The chart is only ever given what's known, so it
// couldn't draw a later price if it wanted to.

import { clockOf, expected } from '../market/day.js';
import { YOU } from '../market/year.js';
import { whenLeaving, watchSize } from '../js/leaving.js';
import { cssColor, formatPrice, squeeze } from '../js/scale.js';
import { drawSign } from './signs.js';

const TOP = 26; // pixels above each picture, for its name
const BOTTOM = 26; // below the lower one, for the hours
const BETWEEN = 34; // between the two pictures
const UPPER = 0.3; // the upper picture's share of the height
const REACH = 1.6; // how far the light goes, where 1 is the edge of the likely range
const LAND = 0.88; // a turn's last price lands a little before the turn ends, and settles
const RISE = 0.14; // of a turn, for a star or a trade to settle

export const LABELS = { hours: 'Each hour', auction: 'auction', average: 'Likely average' };

const unsqueeze = (level) => Math.sinh(level) * 25; // the other way round from squeeze()
const settle = (share) => 1 - (1 - Math.min(1, Math.max(0, share))) ** 3; // start fast, then ease

// side says how many pixels to leave free on the right.
// rivals names each trader after you, to draw their signs above their prices.
export function createChart(holder, { day, turns, side, rivals = [], signal }) {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  holder.prepend(canvas);
  const pen = canvas.getContext('2d');
  const color = readColors(holder);
  const clock = clockOf(day);

  // When each hour is over, counted in turns, and where its star belongs
  const perTurn = 24 / turns;
  const hours = clock.map((hour, i) => {
    const turn = Math.floor(hour / perTurn);
    const inTurn = clock.map((_, j) => j).filter((j) => Math.floor(clock[j] / perTurn) === turn);
    const place = inTurn.indexOf(i);
    return { middle: turn + (place + 0.5) / inTurn.length, over: turn + (place + 1) / inTurn.length, lands: turn + ((place + 1) / inTurn.length) * LAND };
  });

  let shown = { knowns: [], market: null, yours: null, watched: null, mark: null, lines: false };
  let time = 0;
  let size = { width: 0, height: 0 };
  let view = null; // the lowest and highest price in each picture, squeezed
  let whenDrawn = () => {};
  let running = null; // { from, to, start, length, done }
  let nextFrame = 0;
  let lastFrame = 0;

  // --- Where things go ---

  // Room for the widest price label. It's the same every day, because room that only grew on
  // some days would give away that a big price is coming.
  const left = () => (size.width < 560 ? 52 : 58);
  const right = () => size.width - side(size.width);
  const x = (at) => left() + (at / turns) * (right() - left());
  const upper = () => ({ top: TOP, bottom: TOP + (size.height - TOP - BETWEEN - BOTTOM) * UPPER });
  const lower = () => ({ top: upper().bottom + BETWEEN, bottom: size.height - BOTTOM });
  const height = (box, [low, high], price) => box.bottom - ((squeeze(price) - low) / (high - low)) * (box.bottom - box.top);
  const yHour = (price) => height(upper(), view.hours, price);
  const y = (price) => height(lower(), view.average, price);
  function priceAt(down) {
    const { top, bottom } = lower();
    const [low, high] = view.average;
    return unsqueeze(low + ((bottom - down) / (bottom - top)) * (high - low));
  }

  // The range of prices each picture has to fit, from what's known so far
  function wanted() {
    const { knowns, market, yours } = shown;
    const now = knowns.at(-1);
    const all = [...knowns[0].auction, ...now.finished];
    const width = knowns[0].high - knowns[0].low;
    const lowest = Math.min(...knowns.map(({ low }) => low));
    const highest = Math.max(...knowns.map(({ high }) => high));
    // A price typed far away doesn't get to squash everything else.
    const near = (price) => Math.min(highest + width, Math.max(lowest - width, price));
    const posted = [...(market?.prices.flat() ?? []), ...(yours ? [yours] : [])].flatMap(({ buy, sell }) => [near(buy / 100), near(sell / 100)]);
    const fit = (prices, room) => {
      const [low, high] = [squeeze(Math.min(...prices)), squeeze(Math.max(...prices))];
      const extra = Math.max((high - low) * room, 0.04);
      return [low - extra, high + extra];
    };
    return { hours: fit(all, 0.08), average: fit([lowest, highest, ...posted], 0.16) };
  }

  // --- Drawing ---

  function draw(seconds) {
    const target = wanted();
    if (!view || calm()) view = target;
    let moving = false;
    for (const name of ['hours', 'average']) {
      view[name] = view[name].map((edge, i) => {
        const left = target[name][i] - edge;
        if (Math.abs(left) < 0.0015) return target[name][i];
        moving = true;
        return edge + left * (1 - Math.exp(-seconds * 9));
      });
    }
    const { width, height: tall } = size;
    const sharp = Math.min(2.5, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(width * sharp) || canvas.height !== Math.round(tall * sharp)) {
      canvas.width = Math.round(width * sharp);
      canvas.height = Math.round(tall * sharp);
    }
    pen.setTransform(sharp, 0, 0, sharp, 0, 0);
    pen.clearRect(0, 0, width, tall);
    drawClock();
    drawHours();
    drawAverage();
    whenDrawn();
    return moving;
  }

  function line(points, stroke, thick = 1, dash = []) {
    pen.beginPath();
    points.forEach(([across, down], i) => (i ? pen.lineTo(across, down) : pen.moveTo(across, down)));
    pen.strokeStyle = stroke;
    pen.lineWidth = thick;
    pen.lineJoin = 'round';
    pen.setLineDash(dash);
    pen.stroke();
    pen.setLineDash([]);
  }

  function words(text, across, down, { align = 'left', fill = color.muted, weight = 400 } = {}) {
    pen.font = `${weight} 14px ${color.font}`;
    pen.textAlign = align;
    pen.lineJoin = 'round';
    pen.lineWidth = 5;
    pen.strokeStyle = color.void;
    pen.strokeText(text, across, down); // darkness behind the letters
    pen.fillStyle = fill;
    pen.fillText(text, across, down);
  }

  function dot(across, down, radius, fill) {
    pen.beginPath();
    pen.arc(across, down, radius, 0, Math.PI * 2);
    pen.fillStyle = fill;
    pen.fill();
  }

  function drawClock() {
    const floor = lower().bottom;
    const every = right() - left() < 330 ? 12 : 6;
    for (let hour = 0; hour <= 24; hour += every) {
      const across = x((hour / 24) * turns);
      const room = hour === 0 ? 66 : 48; // the first one starts at its line, so it reaches further
      if (Math.abs(across - x(time)) > room || time === 0 || time === turns) {
        words(nameOf(hour), across, size.height - 6, { align: hour === 0 ? 'left' : 'center' });
      }
    }
    if (time > 0 && time < turns) {
      const across = x(time);
      line([[across, upper().top - 6], [across, floor]], color.at(0.35));
      words(nameOf(Math.floor(time * perTurn)), across, size.height - 6, { align: 'center', fill: color.starlight, weight: 600 });
    }
  }

  function drawPrices(box, [low, high], put) {
    const edge = (high - low) * (4 / (box.bottom - box.top)); // a label right at an edge would be cut off
    for (const price of roundPrices([low + edge, high - edge], put, 30)) {
      const down = Math.round(put(price)) + 0.5;
      line([[left(), down], [right(), down]], color.at(price === 0 ? 0.3 : 0.08));
      words(formatPrice(price, true), left() - 8, down + 5, { align: 'right' });
    }
  }

  function drawHours() {
    const { knowns } = shown;
    const { auction } = knowns[0];
    const { finished } = knowns.at(-1);
    drawPrices(upper(), view.hours, yHour);
    line(hours.map(({ middle }, i) => [x(middle), yHour(auction[i])]), color.at(0.42), 1.25);
    finished.forEach((price, i) => {
      const age = (time - hours[i].lands) / RISE;
      if (age < 0) return;
      const [across, down, arrived] = [x(hours[i].middle), yHour(price), settle(age)];
      pen.globalAlpha = arrived;
      line([[across, yHour(auction[i])], [across, down]], color.at(0.3)); // how far off the auction was
      const big = 2.4 + Math.min(3, Math.max(0, squeeze(price)) * 0.7);
      drawStar(across, down, big * (2 - arrived), price);
      pen.globalAlpha = 1;
    });
    words(LABELS.hours, left(), TOP - 10);
    words(LABELS.auction, right() + 8, yHour(auction.at(-1)) + 5);
  }

  // A small star with four rays, in the color its price has on the map
  function drawStar(across, down, radius, price) {
    const fill = cssColor(price);
    dot(across, down, radius * 2.1, fill.replace(')', ' / 0.13)'));
    const ray = Math.min(radius * 2.9, (x(1) - x(0)) / (perTurn * 1.9)); // so neighbors never touch
    line([[across - ray, down], [across + ray, down]], fill.replace(')', ' / 0.5)'), 0.8);
    line([[across, down - ray], [across, down + ray]], fill.replace(')', ' / 0.5)'), 0.8);
    dot(across, down, radius, fill);
  }

  // The likely range at a moment inside a turn lies between the ones at its two ends.
  function glowAt(at) {
    const { knowns } = shown;
    const turn = Math.min(Math.floor(at), knowns.length - 1);
    const [one, two] = [knowns[turn], knowns[Math.min(turn + 1, knowns.length - 1)]];
    const share = settle(at - turn);
    const between = (part) => part(one) + (part(two) - part(one)) * share;
    return { low: between(({ low }) => low), high: between(({ high }) => high), middle: between(expected) };
  }

  function drawAverage() {
    const { market, yours, watched, lines, mark } = shown;
    const box = lower();
    pen.save();
    pen.beginPath();
    pen.rect(0, box.top - 2, size.width, box.bottom - box.top + 4);
    pen.clip();
    drawPrices(box, view.average, y);

    const now = { ...glowAt(time), across: x(time) };
    if (time < turns) drawBeam(now);
    line(expectedLine(), color.at(0.8), 1.5);

    market?.prices.forEach((prices, turn) => {
      if (turn > time) return;
      prices.forEach((pair, trader) => (trader === YOU ? drawYours(pair, turn) : drawRival(pair, trader, turn, watched, prices.length)));
    });
    market?.visits.forEach((visit, i) => visit.trader === YOU && drawTrade(visit, i));
    if (yours && lines) {
      for (const [name, price] of Object.entries(yours)) line([[x(time), y(price / 100)], [size.width, y(price / 100)]], color[name], 1.5);
    }
    dot(now.across, y(now.middle), 7, color.at(0.16));
    dot(now.across, y(now.middle), 3.2, color.starlight);
    if (mark && time >= mark.at) {
      const ring = settle((time - mark.at) / 0.3);
      pen.globalAlpha = ring;
      pen.beginPath();
      pen.arc(x(mark.at), y(mark.price), 22 - 10 * ring, 0, Math.PI * 2);
      pen.strokeStyle = color.starlight;
      pen.lineWidth = 1.5;
      pen.stroke();
      pen.globalAlpha = 1;
    }
    pen.restore();
    words(LABELS.average, left(), box.top - 10);
  }

  // From what the average is worth now to where it can end. The light is strongest in the
  // middle and has no edge, because 2 days in 10 land outside the likely range. The bar at
  // midnight marks that range.
  function drawBeam({ across, low, middle, high }) {
    const end = x(turns);
    const from = y(middle);
    beam ??= paintBeam();
    for (const [price, way] of [[high, 1], [low, -1]]) {
      const far = Math.abs(from - y(price)) * REACH;
      pen.save();
      pen.translate(across, from);
      pen.scale(1, way); // the lower half is the upper one upside down
      pen.drawImage(beam, 0, -far, end - across, far);
      pen.restore();
    }
    line([[end, y(high)], [end, y(low)]], color.at(0.55), 1.5);
    for (const price of [low, high]) line([[end - 5, y(price)], [end + 5, y(price)]], color.at(0.55), 1.5);
  }

  // What a contract is worth, hour by hour: finished hours at their real price, the rest at
  // the auction's
  function expectedLine() {
    const { knowns } = shown;
    const known = knowns.at(-1);
    const { auction } = knowns[0];
    let total = auction.reduce((sum, price) => sum + price, 0);
    const points = [[x(0), y(total / auction.length)]];
    known.finished.forEach((price, i) => {
      if (hours[i].over > time + 1e-9) return;
      total += price - auction[i];
      points.push([x(hours[i].over), y(total / auction.length)]);
    });
    return points;
  }

  function drawYours({ buy, sell }, turn) {
    const [from, to] = [x(turn), x(turn + 1)];
    line([[from, y(sell / 100)], [to, y(sell / 100)]], color.sell, 2);
    line([[from, y(buy / 100)], [to, y(buy / 100)]], color.buy, 2);
  }

  const acrossFor = (trader, turn, count) => x(turn + trader / count);

  function drawRival({ buy, sell }, trader, turn, watched, count) {
    const across = acrossFor(trader, turn, count);
    const newest = turn === shown.market.prices.length - 1;
    const strength = watched === null ? (newest ? 0.5 : 0.2) : watched === trader ? 1 : 0.08;
    const [high, low] = [y(sell / 100), y(buy / 100)];
    line([[across - 3.5, high], [across + 3.5, high]], color.at(strength), 1.25);
    line([[across, high], [across, low]], color.at(strength * 0.55));
    line([[across - 3.5, low], [across + 3.5, low]], color.at(strength), 1.25);
    if ((newest || watched === trader) && x(1) - x(0) > 70) drawSign(pen, rivals[trader - 1], across, high - 13, color.starlight, Math.min(1, strength * 1.6));

    // Each customer it won, as a dot outside the price they took
    const { market } = shown;
    const each = market.visits.length / market.prices.length;
    const won = { 1: 0, [-1]: 0 };
    for (let i = turn * each; i < (turn + 1) * each; i++) {
      const visit = market.visits[i];
      if (visit.trader !== trader || arrivalOf(i, each) > time) continue;
      won[visit.side]++;
      dot(across, visit.side === 1 ? low + 1 + won[1] * 4 : high - 1 - won[-1] * 4, 1.4, color.at(Math.min(1, strength * 1.8)));
    }
  }

  const arrivalOf = (i, each) => Math.floor(i / each) + (((i % each) + 0.5) / each) * LAND;

  // One of your trades: an arrow up for a contract you bought, and down for one you sold
  function drawTrade({ side, price }, i) {
    const each = shown.market.visits.length / shown.market.prices.length;
    const age = (time - arrivalOf(i, each)) / RISE;
    if (age < 0) return;
    const [across, arrived] = [x(Math.floor(i / each) + ((i % each) + 0.5) / each), settle(age)];
    const down = y(price / 100) + side * (9 + 14 * (1 - arrived));
    const half = 4.5;
    pen.globalAlpha = arrived;
    pen.beginPath();
    pen.moveTo(across, down - side * half);
    pen.lineTo(across + half, down + side * half);
    pen.lineTo(across - half, down + side * half);
    pen.fillStyle = side === 1 ? color.buy : color.sell;
    pen.fill();
    pen.globalAlpha = 1;
  }

  // --- Moving ---

  const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function frame(now) {
    nextFrame = 0;
    const seconds = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;
    let finished = null;
    if (running) {
      const share = calm() ? 1 : Math.min(1, Math.max(0, now - running.start) / running.length);
      time = running.from + (running.to - running.from) * share;
      if (share === 1) [finished, running] = [running.done, null];
    }
    const moving = draw(seconds);
    if (running || moving) wake();
    finished?.();
  }

  function wake() {
    if (nextFrame || size.width === 0 || shown.knowns.length === 0) return;
    if (lastFrame < performance.now() - 100) lastFrame = performance.now() - 16;
    nextFrame = requestAnimationFrame(frame);
  }
  whenLeaving(signal, () => cancelAnimationFrame(nextFrame));

  watchSize(holder, () => {
    const { clientWidth: width, clientHeight: tall } = holder;
    if (width === 0 || (width === size.width && tall === size.height)) return;
    size = { width, height: tall };
    wake();
  }, signal);
  document.fonts?.ready.then(wake); // the lettering may arrive after the first drawing

  return {
    // knowns: what was known at the start of each turn so far. market: the prices and trades.
    show(changes) {
      shown = { ...shown, ...changes };
      wake();
    },
    // Let the day run to a turn's end. length is in milliseconds.
    run(to, length, done = () => {}) {
      running = { from: time, to, start: performance.now(), length, done };
      wake();
    },
    jump(to) {
      [time, running] = [to, null];
      wake();
    },
    // Finish what's running at once.
    hurry() {
      if (running) running.start = -Infinity;
    },
    isRunning: () => running !== null,
    now: () => time,
    y,
    x,
    priceAt,
    lower,
    ready: () => view !== null && size.width > 0,
    onDrawn(callback) {
      whenDrawn = callback;
    },
  };
}

const nameOf = (hour) => (hour % 24 === 0 ? '12 AM' : hour === 12 ? 'Noon' : `${hour % 12} ${hour < 12 ? 'AM' : 'PM'}`);

// The upper half of the beam, painted once and then only stretched. It starts from a point at
// the bottom left and spreads to the right. The light falls off from the middle like a bell
// curve, and a little noise keeps the darkest part from showing stripes.
let beam = null;
function paintBeam() {
  const [wide, tall] = [512, 256];
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [wide, tall];
  const pen = canvas.getContext('2d');
  const picture = pen.createImageData(wide, tall);
  for (let row = 0; row < tall; row++) {
    for (let column = 0; column < wide; column++) {
      const along = (column + 0.5) / wide;
      const share = ((tall - row - 0.5) / tall / along) * REACH; // 1 is the edge of the likely range
      const light = share > REACH ? 0 : (0.62 - 0.3 * along) * (Math.exp(-((share / 0.78) ** 2)) - Math.exp(-((REACH / 0.78) ** 2)));
      const at = (row * wide + column) * 4;
      picture.data.set([244, 239, 230, light * 255 + Math.random() - 0.5], at);
    }
  }
  pen.putImageData(picture, 0, 0);
  return canvas;
}

// Prices to label, at least so many pixels apart. The roundest get in first: $100 before $50,
// and $50 before $20. A price like $39 only gets in when nothing rounder fits.
export function roundPrices([low, high], put, apart) {
  const [bottom, top] = [unsqueeze(low), unsqueeze(high)];
  const chosen = bottom <= 0 && top >= 0 ? [0] : [];
  for (const anyNumber of [false, true]) {
    for (const step of [5000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1]) {
      if (chosen.length >= (anyNumber ? 2 : 4) || (top - bottom) / step > 1000) break;
      for (let price = Math.ceil(bottom / step) * step; price <= top; price += step) {
        const isRound = Math.abs(price) <= 10 * step;
        if ((isRound || anyNumber) && chosen.every((other) => Math.abs(put(other) - put(price)) >= apart)) chosen.push(price);
      }
    }
  }
  return chosen;
}

function readColors(element) {
  const style = getComputedStyle(element);
  const read = (name) => style.getPropertyValue(name).trim();
  return {
    starlight: read('--starlight'), muted: read('--muted'), void: read('--void'), buy: read('--up'), sell: read('--down'),
    font: read('--words'), at: (strength) => `rgb(244 239 230 / ${strength})`,
  };
}
