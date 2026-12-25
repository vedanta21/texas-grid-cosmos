// The running total, drawn as one line through every day, with the worst drop and the storm
// marked on it.
//
// There are two totals: one with the storm's days, and one without them. "out" says how much
// of the storm is taken out, from 0 to 1, and the line is drawn that share of the way from the
// first total to the second. So when out changes a little at a time, the line glides.
//
// A place on the line is how many days are over: 0 is the start, and 5 is the end of day 5.

import { whenLeaving, watchSize } from '../js/leaving.js';
import { formatPrice } from '../js/scale.js';
import { makeSvg as make } from '../js/svg.js';
import { isIn, levelOff, runningTotals, worstDrop } from './ledger.js';
import { colorOf, describeLine, nameDay, nameStorm, signedWhole } from './words.js';

const FIGURE = /* html */ `
  <figcaption>Running total</figcaption>
  <p class="reading"><strong></strong><span><b></b><i></i></span></p>
  <div class="line-chart">
    <div class="drawing"></div>
    <input class="explorer" type="range" min="1" aria-label="Day">
  </div>
`;

const EDGE = { top: 10, right: 6, bottom: 38, left: 62 };
const GLIDE = 1000; // milliseconds
const RAY_GAP = 5; // pixels between the fine lines that show what the storm made

export function createChart(figure, days, storm, signal) {
  figure.innerHTML = FIGURE;
  const find = (selector) => figure.querySelector(selector);
  const holder = find('.line-chart');
  const explorer = find('.explorer');

  const lines = [days, levelOff(days, storm)].map(runningTotals); // with the storm, and without it
  const drops = lines.map(worstDrop);
  const [lowest, highest] = [Math.min(...lines.flat()), Math.max(...lines.flat())];
  const before = days.findIndex((one) => isIn(one, storm)); // the places on both sides of the storm
  const after = days.findLastIndex((one) => isIn(one, storm)) + 1;

  let isOut = false; // whether the storm is taken out
  let out = 0; // how much of it is, so far
  let totals = lines[0]; // the total at every place, for that much of it
  let frame = 0;
  let [right, floor] = [0, 0]; // the edges of the drawing
  let parts = null; // the pieces of it that move with the line

  explorer.max = days.length;
  explorer.value = before + 1; // the keyboard starts at the storm

  const x = (place) => EDGE.left + (place / days.length) * (right - EDGE.left);
  const y = (total) => EDGE.top + ((highest - total) / (highest - lowest)) * (floor - EDGE.top);
  const along = (list, from, to) =>
    `M${list.slice(from, to + 1).map((total, i) => `${x(from + i).toFixed(1)} ${y(total).toFixed(1)}`).join('L')}`;

  function draw() {
    const { clientWidth: width, clientHeight: height } = holder;
    [right, floor] = [width - EDGE.right, height - EDGE.bottom];
    const svg = make('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img' });

    for (const tick of roundAmounts(lowest, highest)) {
      svg.append(make('path', { d: `M${EDGE.left} ${y(tick)}H${right}`, class: tick === 0 ? 'zero' : 'rule' }));
      svg.append(words(EDGE.left - 8, y(tick) + 5, formatPrice(tick / 100, true), 'end'));
    }

    // A ruler of months along the bottom, with a line up through the chart where a year begins.
    // A month is the first 7 letters of a date, like 2026-01, and a year is the first 4. One
    // begins wherever those letters change.
    const startsOf = (letters) =>
      days.flatMap(({ day }, i) => (i > 0 && day.slice(0, letters) === days[i - 1].day.slice(0, letters) ? [] : [i]));
    const months = [...startsOf(7), days.length].map((place) => `M${x(place)} ${floor + 8}v6`);
    svg.append(make('path', { d: `M${EDGE.left} ${floor + 8}H${right}M${EDGE.left} ${floor + 14}H${right}${months.join('')}`, class: 'ruler' }));
    const years = [...startsOf(4), days.length];
    years.slice(0, -1).forEach((place, i) => {
      if (i > 0) svg.append(make('path', { d: `M${x(place)} ${EDGE.top}V${floor + 14}`, class: 'rule' }));
      const [start, end] = [x(place), x(years[i + 1])];
      if (end - start < 40) return; // a year that has only just begun has no room for its name
      svg.append(words((start + end) / 2, height - 4, days[place].day.slice(0, 4), 'middle'));
    });

    svg.append(make('rect', { x: x(before), width: x(after) - x(before), y: EDGE.top, height: floor + 14 - EDGE.top, class: 'storm' }));
    svg.append(words(x(before) - 8, EDGE.top + 16, nameStorm(storm), 'end'));

    parts = {};
    for (const name of ['rays', 'ghost', 'line', 'fall', 'depth', 'crosshair']) parts[name] = make('path', { class: name });
    for (const [name, r] of [['high', 3], ['low', 3], ['end', 3.5], ['ring', 9]]) parts[name] = make('circle', { class: name, r });
    parts.total = words(0, 0, '', 'end', 'ending');
    parts.gain = words(0, 0, signedWhole(lines[0].at(-1) - lines[1].at(-1)), 'middle', 'gain');
    parts.dropName = words(0, 0, 'Worst drop', 'middle');
    parts.dropSize = words(0, 0, '', 'middle', 'down');
    svg.append(...Object.values(parts));
    find('.drawing').replaceChildren(svg);
    arrange();
  }

  // Put everything that moves where it belongs.
  function arrange() {
    totals = lines[0].map((total, i) => total + (lines[1][i] - total) * out);
    parts.line.setAttribute('d', along(totals, 0, days.length));
    move(parts.end, days.length);
    move(parts.total, days.length, y(totals.at(-1)) - 14);
    parts.total.textContent = signedWhole(lines[Number(isOut)].at(-1));

    // What the storm made is the space between the two lines.
    parts.ghost.setAttribute('d', along(lines[0], before, days.length));
    const rays = [];
    for (let across = x(after) + RAY_GAP; across < right; across += RAY_GAP) {
      const i = placeAt(across);
      rays.push(`M${across} ${y(lines[0][i])}V${y(totals[i])}`);
    }
    parts.rays.setAttribute('d', rays.join(''));
    const middle = Math.round((after + days.length) / 2);
    move(parts.gain, middle, (y(lines[0][middle]) + y(totals[middle])) / 2 + 5);
    parts.gain.style.opacity = out;

    // The worst drop: level from its high point, and then down to its low point
    const drop = drops[Number(isOut)];
    parts.fall.setAttribute('d', along(totals, drop.high, drop.low));
    parts.depth.setAttribute('d', `M${x(drop.high)} ${y(totals[drop.high])}H${x(drop.low)}V${y(totals[drop.low])}`);
    move(parts.high, drop.high);
    move(parts.low, drop.low);
    const label = y(totals[drop.high]) - 28;
    move(parts.dropName, (drop.high + drop.low) / 2, label);
    move(parts.dropSize, (drop.high + drop.low) / 2, label + 18);
    parts.dropSize.textContent = signedWhole(-drop.size);
    find('svg').setAttribute('aria-label', describeLine(days, lines[Number(isOut)], drop));
    read();
  }

  // Move a circle or a word to a place on the line, or to a height above or below it.
  function move(part, place, height = y(totals[place])) {
    const [across, down] = part.tagName === 'circle' ? ['cx', 'cy'] : ['x', 'y'];
    part.setAttribute(across, x(place));
    part.setAttribute(down, height);
  }

  // Get one day ready to read, right above its place on the line.
  function read() {
    const place = Number(explorer.value);
    const { day, made } = days[place - 1];
    const isGone = isOut && isIn({ day }, storm);
    const total = `, ${signedWhole(totals[place])} so far`;
    find('.reading strong').textContent = nameDay(day);
    find('.reading b').textContent = `${signedWhole(made)} ${isGone ? 'taken out' : 'that day'}`;
    find('.reading b').className = colorOf(made);
    find('.reading i').textContent = total;
    explorer.setAttribute('aria-valuetext', `${nameDay(day)}: ${find('.reading span').textContent}`);

    // At the left edge the words start at the day, and at the right edge they end at it, so
    // they never run off the chart.
    const share = (100 * x(place)) / holder.clientWidth;
    find('.reading').style.transform = `translateX(${x(place)}px) translateX(${-share}%)`;
    parts.crosshair.setAttribute('d', `M${x(place)} 0V${floor}`);
    move(parts.ring, place);
  }

  // Take the storm out, or put it back. The line starts fast and then settles.
  function show(without, glides) {
    isOut = without;
    cancelAnimationFrame(frame);
    const [from, to, start] = [out, Number(without), performance.now()];
    const step = (now) => {
      // The share of the time that's gone. A frame's own clock can be a moment behind the press.
      const gone = glides ? Math.min(1, Math.max(0, (now - start) / GLIDE)) : 1;
      out = from + (to - from) * (1 - (1 - gone) ** 3);
      if (parts) arrange();
      if (gone < 1) frame = requestAnimationFrame(step);
    };
    step(start);
  }

  const placeAt = (across) => Math.round(((across - EDGE.left) / (right - EDGE.left)) * days.length);
  const point = (yes) => figure.classList.toggle('pointing', yes);

  function follow(event) {
    explorer.value = placeAt(event.clientX - holder.getBoundingClientRect().left); // the slider keeps this in range
    read();
    point(true);
  }

  const on = (target, event, action) => target.addEventListener(event, action, { signal });
  on(holder, 'pointermove', follow);
  on(holder, 'pointerdown', follow);
  on(holder, 'pointerleave', (event) => event.pointerType === 'mouse' && point(false)); // after a tap, keep it
  on(explorer, 'focus', () => point(true));
  on(explorer, 'input', () => {
    read();
    point(true);
  });
  on(explorer, 'blur', () => point(false));
  watchSize(holder, () => holder.clientWidth && draw(), signal);
  whenLeaving(signal, () => cancelAnimationFrame(frame));

  return { show };
}

// Evenly spaced round amounts, in cents, from the lowest total to the highest
function roundAmounts(low, high) {
  const rough = (high - low) / 5;
  const size = 10 ** Math.floor(Math.log10(rough));
  const gap = [1, 2, 5, 10].map((times) => times * size).find((step) => step >= rough);
  const first = Math.ceil(low / gap);
  return Array.from({ length: Math.floor(high / gap) - first + 1 }, (_, i) => (first + i) * gap);
}

function words(x, y, text, anchor, look = '') {
  const element = make('text', { x, y, 'text-anchor': anchor, class: look });
  element.textContent = text;
  return element;
}
