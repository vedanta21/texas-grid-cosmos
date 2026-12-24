// The day's chart. A fine line is Polaris's forecast, and each point is a real
// price landing on it. The thin line between the two is the miss.

import { clockHour, formatClock } from '../js/data.js';
import { watchSize } from '../js/leaving.js';
import { formatPrice } from '../js/scale.js';
import { makeSvg as make } from '../js/svg.js';

const EDGE = { top: 34, right: 10, bottom: 30, left: 62 };

// onPick is called with the place in the day of whichever hour you point at.
export function createDayChart(holder, { onPick, signal }) {
  const find = (selector) => holder.querySelector(selector);
  const explorer = find('.explorer');
  let rows = null; // the day on show, one row for each hour
  let picked = 0;
  let drawing = null;

  // wait is how many milliseconds pass before the first point lands.
  function show(newRows, wait) {
    rows = newRows;
    picked = 0;
    explorer.max = rows.length - 1;
    draw();
    drawing.svg.classList.add('landing');
    drawing.svg.style.setProperty('--wait', `${wait}ms`);
  }

  function draw() {
    const { clientWidth: width, clientHeight: height } = holder;
    const floor = height - EDGE.bottom;
    const prices = rows.flatMap(({ forecast, real }) => [forecast, real]).filter((price) => price !== null);
    const ticks = roundPrices(Math.min(0, ...prices), Math.max(0, ...prices));
    const [low, high] = [ticks[0], ticks.at(-1)];
    const x = (i) => EDGE.left + (i / (rows.length - 1)) * (width - EDGE.left - EDGE.right);
    const y = (price) => EDGE.top + ((high - price) / (high - low)) * (floor - EDGE.top);
    const svg = make('svg', { viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' });

    svg.append(words(0, 14, 'Dollars per megawatt-hour', 'start'));
    for (const tick of ticks) {
      svg.append(make('line', { x1: EDGE.left, x2: width - EDGE.right, y1: y(tick), y2: y(tick), class: tick === 0 ? 'zero' : 'rule' }));
      svg.append(words(EDGE.left - 12, y(tick) + 5, formatPrice(tick, Number.isInteger(tick)), 'end'));
    }
    rows.forEach(({ code }, i) => {
      const hour = clockHour(code);
      if (hour % (width > 700 ? 3 : 6)) return;
      svg.append(words(x(i), height - 5, hour === 12 ? 'Noon' : formatClock(hour), 'middle'));
    });

    const crosshair = make('line', { y1: EDGE.top, y2: floor, class: 'crosshair' });
    const misses = make('g', { class: 'misses' });
    const points = make('g', { class: 'points' });
    rows.forEach(({ forecast, real }, i) => {
      if (real === null) return;
      const point = make('circle', { cx: x(i), cy: y(real), r: width > 700 ? 5 : 4, style: `--at: ${i}` });
      points.append(point);
      if (forecast === null) return;
      misses.append(make('line', { x1: x(i), x2: x(i), y1: y(forecast), y2: y(real), style: `--at: ${i}` }));
    });
    const ring = make('circle', { r: 11, class: 'ring' });
    svg.append(crosshair, misses, make('path', { d: linePath(rows, x, y), class: 'forecast' }), points, ring);
    find('.drawing').replaceChildren(svg);

    drawing = { svg, width, height, x, y, crosshair, ring };
    markHour();
  }

  function pick(i, spoken) {
    picked = i;
    explorer.value = i;
    explorer.setAttribute('aria-valuetext', spoken);
    markHour();
  }

  // Polaris's star sits on its line at the hour you picked, and a ring marks the
  // real price.
  function markHour() {
    const { x, y, crosshair, ring } = drawing;
    const { forecast, real } = rows[picked];
    const star = find('.here');
    crosshair.setAttribute('x1', x(picked));
    crosshair.setAttribute('x2', x(picked));
    star.hidden = forecast === null;
    if (forecast !== null) star.style.transform = `translate(${x(picked)}px, ${y(forecast)}px)`;
    ring.setAttribute('visibility', real === null ? 'hidden' : 'visible');
    if (real === null) return;
    ring.setAttribute('cx', x(picked));
    ring.setAttribute('cy', y(real));
  }

  function follow(event) {
    const across = event.clientX - holder.getBoundingClientRect().left - EDGE.left;
    const i = Math.round((across / (drawing.width - EDGE.left - EDGE.right)) * (rows.length - 1));
    const nearest = Math.min(rows.length - 1, Math.max(0, i));
    if (nearest !== picked) onPick(nearest);
  }

  const on = (target, event, action) => target.addEventListener(event, action, { signal });
  on(holder, 'pointermove', follow);
  on(holder, 'pointerdown', follow);
  on(explorer, 'input', () => onPick(Number(explorer.value)));
  watchSize(
    holder,
    () => {
      const resized = holder.clientWidth !== drawing?.width || holder.clientHeight !== drawing?.height;
      if (rows && holder.clientWidth && resized) draw(); // a redraw has no landing, so nothing falls twice
    },
    signal,
  );

  return { show, pick };
}

// Lift the pen at a blank hour instead of drawing through it. The "h0" makes an
// hour that stands alone show up as a dot.
function linePath(rows, x, y) {
  let penDown = false;
  return rows
    .map(({ forecast }, i) => {
      const start = penDown ? 'L' : 'M';
      penDown = forecast !== null;
      return penDown ? `${start}${x(i).toFixed(1)} ${y(forecast).toFixed(1)}h0` : '';
    })
    .join('');
}

// Evenly spaced round prices for the side of the chart, from below the lowest price
// to above the highest. There are 3 to 7 of them.
function roundPrices(low, high) {
  const rough = Math.max(high - low, 1) / 5;
  const size = 10 ** Math.floor(Math.log10(rough));
  const gap = [1, 2, 5, 10].map((times) => times * size).find((step) => step >= rough);
  const first = Math.floor(low / gap);
  const last = Math.ceil(high / gap);
  return Array.from({ length: last - first + 1 }, (_, i) => (first + i) * gap);
}

function words(x, y, text, anchor) {
  const element = make('text', { x, y, 'text-anchor': anchor });
  element.textContent = text;
  return element;
}
