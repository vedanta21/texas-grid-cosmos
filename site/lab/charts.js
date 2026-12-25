// The Lab's three small charts: how a year of games ended, a race between two rules, and the
// 12 winners from the lesson about luck. Money is in cents.

import { formatDay, monthOf } from '../js/data.js';
import { watchSize, whenLeaving } from '../js/leaving.js';
import { formatPrice } from '../js/scale.js';
import { makeSvg as make } from '../js/svg.js';

const EDGE = { top: 14, right: 12, bottom: 28, left: 62 };

// --- How the games ended ---

const STEP = 2000; // cents, how much each column covers
const BARS = 5; // columns on each side, and then one more for everything further out

// How many games ended in each column's range, from the biggest losses to the biggest gains.
// Games that made exactly nothing get the one in the middle, because they're neither.
export function countGames(profits) {
  const counts = new Array(2 * BARS + 3).fill(0);
  for (const profit of profits) {
    const steps = Math.min(BARS + 1, Math.ceil(Math.abs(profit) / STEP));
    counts[BARS + 1 + Math.sign(profit) * steps]++;
  }
  return counts;
}

function nameBar(steps) {
  if (steps === 0) return 'Exactly $0';
  const word = steps > 0 ? 'Made' : 'Lost';
  const [near, far] = [Math.abs(steps) - 1, Math.abs(steps)].map((n) => formatPrice((n * STEP) / 100, true));
  return far === formatPrice(((BARS + 1) * STEP) / 100, true) ? `${word} more than ${near}` : `${word} ${near} to ${far}`;
}

const WIDE = 30; // the units of a column's little drawing
const TALL = 130;

// One list item for each column, so the chart can be read out like any list. Every game is one
// dot. The fullest column decides how many dots go side by side, so that all of them fit.
export function drawEndings(list, profits) {
  const counts = countGames(profits);
  const most = Math.max(...counts);
  let across = 5;
  while (Math.ceil(most / across) * (WIDE / across) > TALL) across++;
  const size = WIDE / across;

  list.replaceChildren(...counts.map((count, i) => {
    const steps = i - BARS - 1;
    const column = document.createElement('li');
    column.className = ['down', '', 'up'][Math.sign(steps) + 1];
    column.innerHTML = '<span class="spoken"></span><b></b>';
    column.firstChild.textContent = `${nameBar(steps)}: `;
    column.lastChild.textContent = count;
    const tall = Math.ceil(count / across) * size;
    const dots = make('svg', { viewBox: `0 ${-tall} ${WIDE} ${tall}`, 'aria-hidden': 'true' });
    for (let dot = 0; dot < count; dot++) {
      const [right, up] = [dot % across, Math.floor(dot / across)];
      dots.append(make('circle', { cx: (right + 0.5) * size, cy: -(up + 0.5) * size, r: size * 0.36 }));
    }
    if (count) column.append(dots);
    return column;
  }));
}

// --- A race ---

const LAP = 1800; // milliseconds for the whole year

const runningTotal = (profits) => {
  let total = 0;
  return profits.map((profit) => (total += profit));
};

// Both running totals through the year. show(days, both) draws them. run() does it as a race,
// from the first day to the last, and calls onFinish then.
export function createRaceChart(holder, signal) {
  let shown = null;
  let nextFrame = 0;

  function draw() {
    const { days, totals } = shown;
    const { clientWidth: width, clientHeight: height } = holder;
    const svg = make('svg', { viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' });
    const scale = drawDollars(svg, width, height, totals.flat());
    const x = (i) => EDGE.left + (i / (days.length - 1)) * (width - EDGE.left - EDGE.right);
    days.forEach(({ day }, i) => {
      if (i === 0 || monthOf(day) === monthOf(days[i - 1].day)) return;
      const month = Number(day.slice(5, 7));
      if (month % (width > 620 ? 2 : 3) !== 1) return;
      svg.append(words(x(i), height - 6, formatDay(day, { month: 'short' }), 'middle'));
    });
    const window = make('rect', { x: 0, y: 0, width, height });
    const clip = make('clipPath', { id: 'lab-race' });
    clip.append(window);
    const lines = make('g', { 'clip-path': 'url(#lab-race)' });
    const stars = totals.map((total, i) => {
      const path = total.map((cents, day) => `${day ? 'L' : 'M'}${x(day).toFixed(1)} ${scale(cents).toFixed(1)}`).join('');
      lines.append(make('path', { d: path, class: i ? 'second' : 'first' }));
      return make('circle', { r: 4, class: i ? 'second' : 'first' });
    });
    svg.append(clip, lines, ...stars);
    holder.replaceChildren(svg);
    // Put both runners a share of the way through the year.
    shown.place = (share) => {
      const at = share * (days.length - 1);
      const [before, part] = [Math.floor(at), at % 1];
      window.setAttribute('width', x(at));
      totals.forEach((total, i) => {
        const cents = total[before] + part * ((total[before + 1] ?? total[before]) - total[before]);
        stars[i].setAttribute('transform', `translate(${x(at)} ${scale(cents)})`);
      });
    };
    shown.place(shown.share);
  }

  function show(days, both, share = 1) {
    cancelAnimationFrame(nextFrame);
    shown = { days, totals: both.map(runningTotal), share };
    draw();
  }

  function run(days, both, onFinish) {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      show(days, both);
      onFinish();
      return;
    }
    show(days, both, 0);
    const start = performance.now();
    const step = (time) => {
      shown.share = Math.min(1, Math.max(0, time - start) / LAP);
      shown.place(shown.share);
      if (shown.share < 1) nextFrame = requestAnimationFrame(step);
      else onFinish();
    };
    nextFrame = requestAnimationFrame(step);
  }

  watchSize(holder, () => shown && holder.clientWidth && draw(), signal);
  whenLeaving(signal, () => cancelAnimationFrame(nextFrame));

  return { show, run };
}

// --- The best of 200, month by month ---

// Each month's winner is a ring at its score in that month, and a star at its score on the
// rest of the year. onPick(i) is called when you point at another month.
export function createWinnersChart(holder, { months, start, onPick, signal }) {
  holder.innerHTML = '<div class="drawing"></div><input class="explorer" type="range" min="0" step="1" aria-label="Month">';
  const explorer = holder.lastChild;
  explorer.max = months.length - 1;
  explorer.value = start;
  let slot = 0;

  function draw() {
    const { clientWidth: width, clientHeight: height } = holder;
    const svg = make('svg', { viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' });
    const scale = drawDollars(svg, width, height, months.flatMap(({ there, rest }) => [there.average, rest.average]));
    slot = (width - EDGE.left - EDGE.right) / months.length;
    months.forEach(({ month, there, rest }, i) => {
      const x = EDGE.left + (i + 0.5) * slot;
      const [from, to] = [scale(there.average), scale(rest.average)];
      const one = make('g', { class: `winner ${rest.average < 0 ? 'down' : 'up'}` });
      const gap = Math.sign(to - from) * Math.min(6, Math.abs(to - from));
      one.append(make('line', { x1: x, x2: x, y1: from + gap, y2: to }));
      one.append(make('circle', { cx: x, cy: from, r: 5, class: 'ring' }), make('circle', { cx: x, cy: to, r: 4 }));
      const name = formatDay(`2025-${month}-01`, { month: 'short' });
      one.append(words(x, height - 6, slot > 34 ? name : name[0], 'middle'));
      svg.append(one);
    });
    holder.firstChild.replaceChildren(svg);
    mark();
  }

  const mark = () =>
    holder.querySelectorAll('.winner').forEach((one, i) => one.classList.toggle('picked', i === Number(explorer.value)));

  function pick(i) {
    explorer.value = i;
    mark();
    explorer.setAttribute('aria-valuetext', onPick(Number(explorer.value)));
  }

  function follow({ clientX }) {
    const i = Math.floor((clientX - holder.getBoundingClientRect().left - EDGE.left) / slot);
    pick(Math.min(months.length - 1, Math.max(0, i)));
  }

  const on = (target, event, action) => target.addEventListener(event, action, { signal });
  on(holder, 'pointermove', follow);
  on(holder, 'pointerdown', follow);
  on(explorer, 'input', () => pick(Number(explorer.value)));
  watchSize(holder, () => holder.clientWidth && draw(), signal);
  pick(start);
}

// --- What the charts share ---

// Draw a level line at a few round amounts, and return what turns cents into a height.
function drawDollars(svg, width, height, amounts) {
  const ticks = roundAmounts(Math.min(0, ...amounts), Math.max(0, ...amounts));
  const [low, high] = [ticks[0], ticks.at(-1)];
  const floor = height - EDGE.bottom;
  const scale = (cents) => EDGE.top + ((high - cents) / (high - low)) * (floor - EDGE.top);
  for (const cents of ticks) {
    const y = scale(cents);
    svg.append(make('line', { x1: EDGE.left, x2: width - EDGE.right, y1: y, y2: y, class: cents === 0 ? 'zero' : 'rule' }));
    const text = formatPrice(cents / 100, true);
    svg.append(words(EDGE.left - 10, y + 5, cents > 0 ? `+${text}` : text, 'end'));
  }
  return scale;
}

// Evenly spaced round amounts, from below the lowest to above the highest. There are 3 to 6.
export function roundAmounts(low, high) {
  const rough = Math.max(high - low, 500) / 4;
  const size = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((times) => times * size).find((one) => one >= rough);
  const first = Math.floor(low / step);
  const last = Math.max(first + 1, Math.ceil(high / step));
  return Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step);
}

function words(x, y, text, anchor) {
  const element = make('text', { x, y, 'text-anchor': anchor });
  element.textContent = text;
  return element;
}
