// The day as three strips on one clock: the price so far, what's left over for other power plants,
// and your battery. The faint shape is the forecast of what's left over. It was out the day before,
// so it's there from the start. Everything else stops at the present.

import { FULL } from './battery.js';
import { STOPS } from './colors.js';
import { formatClock } from '../js/data.js';
import { watchSize } from '../js/leaving.js';
import { makeSvg } from '../js/svg.js';

const GUTTER = 44; // pixels on the left, for the numbers
const TITLE = 34; // pixels above each strip, for its name
const HOURS = 22; // pixels under the last strip, for the clock
const SHARES = { price: 0.5, left: 0.33, battery: 0.17 };
const ONLY_LEFT = { price: 0, left: 1, battery: 0 }; // before the day starts, on a small screen
const SETTLES = 7; // how fast the price scale makes room for a spike

// A line that stays level through each turn or hour, and steps between them.
const steps = (values, x, y) => values.map((value, i) => `${i ? 'L' : 'M'}${x(i)} ${y(value)}L${x(i + 1)} ${y(value)}`).join('');
const filled = (line, start, end, floor) => (line ? `${line}L${end} ${floor}L${start} ${floor}Z` : '');

// Round numbers for the scale: 2 or 3 of them, from 0 up.
export function ticks(top) {
  const size = 10 ** Math.floor(Math.log10(top));
  const step = [0.2, 0.5, 1, 2, 5].map((share) => share * size).find((one) => top / one <= 3.6);
  return Array.from({ length: Math.floor(top / step) }, (_, i) => (i + 1) * step);
}

export function makeTimeline(box, { signal }) {
  box.innerHTML = /* html */ `
    <svg aria-hidden="true"><defs><linearGradient gradientUnits="userSpaceOnUse" x1="0" x2="0"></linearGradient></defs>
      <g class="grid"></g>
      <path class="expected area"></path><path class="expected"></path><path class="left"></path>
      <path class="money area"></path><path class="paid"></path><text class="paid-name" text-anchor="end"></text><path class="money"></path>
      <path class="auction"></path><path class="forecast"></path>
      <g class="levels"></g><path class="rival"></path>
      <path class="now"></path>
    </svg>
    ${['price', 'left', 'battery'].map((strip) => `<p class="name" data-strip="${strip}"><b></b> <strong></strong> <span></span></p>`).join('')}`;
  const svg = box.querySelector('svg');
  const part = (name) => svg.querySelector(`.${name.replace(' ', '.')}`);
  const only = (name) => svg.querySelector(`.${name}:not(.area)`);
  const gradient = svg.querySelector('linearGradient');
  gradient.id = 'price-colors';
  const names = Object.fromEntries(['price', 'left', 'battery'].map((name) => [name, box.querySelector(`[data-strip="${name}"]`)]));

  let size = { width: 0, height: 0 };
  let view = null; // what to draw: { known, levels, moves, cost, hidden, waiting }
  let range = null; // the lowest and highest price on the scale now
  let goal = null;
  let minute = 0;

  watchSize(box, () => {
    size = { width: box.clientWidth, height: box.clientHeight };
    svg.setAttribute('viewBox', `0 0 ${size.width} ${size.height}`);
    if (view) drawAll();
  }, signal);

  const x = (share) => GUTTER + share * Math.max(size.width - GUTTER - 1, 1);

  // Where each strip begins and ends, from the top of the box.
  function strips() {
    const shares = view.waiting && size.height < 320 ? ONLY_LEFT : SHARES;
    const title = (share) => (share ? TITLE : 0);
    const room = Math.max(size.height - HOURS - Object.values(shares).reduce((sum, share) => sum + title(share), 0), 60);
    let top = 0;
    return Object.fromEntries(Object.entries(shares).map(([name, share]) => {
      const strip = { top: top + title(share), floor: top + title(share) + share * room, shown: share > 0 };
      top = strip.floor;
      return [name, strip];
    }));
  }

  function draw(next) {
    view = next;
    const { prices } = view.known;
    const shown = view.hidden ? [...prices, ...view.hidden.auction, ...view.hidden.polaris] : prices;
    // Only prices that are out may move the scale. Room for a spike before it comes would give it away.
    goal = [Math.min(0, ...shown) * 1.1, Math.max(6000, ...shown.map((price) => price * 1.08))];
    range ??= goal;
    drawAll();
  }

  function drawAll() {
    if (!size.width || !size.height) return;
    const { known, levels, moves, hidden } = view;
    const hours = known.turns / 4;
    const at = strips();
    const byTurn = (i) => x(i / known.turns);
    const byHour = (i) => x(i / hours);
    for (const [name, element] of Object.entries(names)) {
      element.style.top = `${at[name].top - TITLE}px`;
      element.hidden = !at[name].shown;
    }

    // What's left over. Its scale starts at 0, so half as high means half as much.
    const most = Math.max(...known.expected, ...known.left) * 1.06;
    const leftY = (value) => at.left.floor - (Math.max(value, 0) / most) * (at.left.floor - at.left.top);
    const expected = steps(known.expected, byHour, leftY);
    only('expected').setAttribute('d', expected);
    part('expected area').setAttribute('d', filled(expected, x(0), x(1), at.left.floor));
    only('left').setAttribute('d', steps(known.left, byHour, leftY));

    // The battery, one bar for each turn. Its color says what it was doing.
    const height = at.battery.floor - at.battery.top;
    part('levels').replaceChildren(...levels.map((level, i) => makeSvg('rect', {
      class: { C: 'charge', S: 'sell' }[level === (levels[i - 1] ?? 0) ? 'H' : moves[i]] ?? 'hold',
      x: byTurn(i), width: byTurn(i + 1) - byTurn(i) + 0.3, // they overlap a hair, or the gaps show as lines
      y: at.battery.floor - Math.max((level / FULL) * height, 1), height: Math.max((level / FULL) * height, 1),
    })));
    part('rival').setAttribute('d', hidden ? steps(hidden.levels, byTurn, (level) => at.battery.floor - (level / FULL) * height) : '');

    // The lines behind it all, and the clock
    const every = size.width < 560 ? 6 : 3;
    const words = [];
    const line = (y) => makeSvg('line', { x1: x(0), x2: x(1), y1: y, y2: y });
    const label = (text, px, py, anchor) => {
      const element = makeSvg('text', { x: px, y: py, 'text-anchor': anchor });
      element.textContent = text;
      words.push(element);
    };
    for (let hour = 0; hour <= hours; hour += every) {
      const anchor = hour === 0 ? 'start' : hour >= hours ? 'end' : 'middle';
      label(formatClock(known.clock[hour] ?? 0), byHour(Math.min(hour, hours)), size.height - 5, anchor);
    }
    label('Expected. A forecast, so it can be wrong', x(1) - 8, at.left.floor - 8, 'end');
    const lines = Object.values(at).map(({ floor }) => line(floor));
    for (const tick of ticks(most / 1000)) {
      lines.push(line(leftY(tick * 1000)));
      label(`${tick}`, GUTTER - 8, leftY(tick * 1000) + 4, 'end');
    }
    part('grid').replaceChildren(...lines, ...words, makeSvg('g', { class: 'prices' }));

    // The present, as one line in each strip, so it never runs through their names
    part('now').setAttribute('d', Object.values(at).map(({ top, floor }) => `M0 ${top}V${floor}`).join(''));
    drawPrices();
    setMinute(minute);
  }

  // The prices again whenever their scale moves
  function drawPrices() {
    const { known, cost, hidden } = view;
    const { top, floor, shown } = strips().price;
    svg.classList.toggle('no-prices', !shown);
    const [low, high] = range;
    const y = (price) => floor - ((price - low) / (high - low)) * (floor - top);
    const byTurn = (i) => x(i / known.turns);
    const line = steps(known.prices, byTurn, y);
    only('money').setAttribute('d', line);
    part('money area').setAttribute('d', filled(line, x(0), byTurn(known.prices.length), y(0)));
    const byHour = (i) => x((i * 4) / known.turns);
    drawCost(cost === null || cost > high ? null : y(cost));
    part('auction').setAttribute('d', hidden ? steps(hidden.auction, byHour, y) : '');
    part('forecast').setAttribute('d', hidden ? steps(hidden.polaris, byHour, y) : '');

    gradient.setAttribute('y1', y(0));
    gradient.setAttribute('y2', y(20000));
    gradient.replaceChildren(...STOPS.map(([price, color]) => makeSvg('stop', { offset: price / 200, 'stop-color': color })));

    const marks = ticks(high / 100).flatMap((tick) => {
      const height = y(tick * 100);
      const text = makeSvg('text', { x: GUTTER - 8, y: height + 4, 'text-anchor': 'end' });
      text.textContent = `$${tick.toLocaleString('en-US')}`;
      return [makeSvg('line', { x1: x(0), x2: x(1), y1: height, y2: height }), text];
    });
    if (low < 0) marks.push(makeSvg('line', { class: 'zero', x1: x(0), x2: x(1), y1: y(0), y2: y(0) }));
    part('prices').replaceChildren(...marks);
  }

  // The price your power cost you. Selling above this line makes money. Its words sit in the part of
  // the day that's still empty, and go once there's no room left.
  function drawCost(height) {
    part('paid').setAttribute('d', height === null ? '' : `M${x(0)} ${height}H${x(1)}`);
    const words = part('paid-name');
    const room = (1 - view.known.turn / view.known.turns) * (size.width - GUTTER);
    words.textContent = height === null || room < 190 ? '' : 'What your power cost you';
    words.setAttribute('x', x(1) - 8);
    words.setAttribute('y', (height ?? 0) - 7);
  }

  function setMinute(next) {
    minute = next;
    if (view) part('now').style.transform = `translateX(${x(minute / (view.known.turns * 15))}px)`;
  }

  // Call this before every drawing. The scale glides to its new place, or goes straight there.
  function update(seconds, still) {
    if (!view || (range[0] === goal[0] && range[1] === goal[1])) return;
    const share = still ? 1 : 1 - Math.exp(-seconds * SETTLES);
    range = range.map((value, i) => (Math.abs(goal[i] - value) < 5 ? goal[i] : value + (goal[i] - value) * share));
    drawPrices();
  }

  const restart = () => { range = null; };

  // The words above a strip: its name, the newest value and what that means
  function name(strip, title, value, about, color = '') {
    const [first, second, third] = names[strip].children;
    first.textContent = title;
    second.textContent = value;
    second.style.color = color;
    third.innerHTML = about;
  }
  return { draw, setMinute, update, restart, name };
}
