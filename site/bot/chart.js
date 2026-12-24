// The day's chart. A fine line is Polaris's forecast, with its likely range shaded
// around it, and each point is a real price landing on it. The thin line between the
// forecast and the point is the miss. The gap between two zones uses the same chart.

import { formatClock } from '../js/data.js';
import { watchSize } from '../js/leaving.js';
import { formatPrice } from '../js/scale.js';
import { makeSvg as make } from '../js/svg.js';

const EDGE = { top: 34, right: 10, bottom: 30, left: 62 };

// onPick is called with the place in the day of whichever hour you point at. sides says
// what it means to be above and below $0, if the chart needs to. (below is two lines, so
// it stays clear of the points on a small phone.)
export function createDayChart(holder, { onPick, signal, sides }) {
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
    const ticks = roundPrices(...pricesToFit(rows));
    const [low, high] = [ticks[0], ticks.at(-1)];
    const x = (i) => EDGE.left + (i / (rows.length - 1)) * (width - EDGE.left - EDGE.right);
    const y = (price) => EDGE.top + ((high - price) / (high - low)) * (floor - EDGE.top);
    const svg = make('svg', { viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' });

    svg.append(words(0, 14, 'Dollars per megawatt-hour', 'start'));
    for (const tick of ticks) {
      svg.append(make('line', { x1: EDGE.left, x2: width - EDGE.right, y1: y(tick), y2: y(tick), class: tick === 0 ? 'zero' : 'rule' }));
      svg.append(words(EDGE.left - 12, y(tick) + 5, formatPrice(tick, Number.isInteger(tick)), 'end'));
    }
    rows.forEach(({ hour }, i) => {
      if (hour % (width > 700 ? 3 : 6)) return;
      svg.append(words(x(i), height - 5, hour === 12 ? 'Noon' : formatClock(hour), 'middle'));
    });

    if (sides) {
      svg.append(words((EDGE.left + width - EDGE.right) / 2, EDGE.top + 20, sides.above, 'middle'));
      sides.below.forEach((line, i) => svg.append(words(EDGE.left + 4, floor - 28 + i * 18, line, 'start')));
    }

    if (rows.some((row) => row.low !== null)) {
      const range = make('path', { d: rangePath(rows, x, y), class: 'range', mask: 'url(#range-edges)' });
      const edges = fadeOut(
        { x: EDGE.left, y: EDGE.top - 8, width: width - EDGE.left - EDGE.right, height: floor - EDGE.top + 16 },
        rows.some((row) => row.high !== null && y(row.high) < EDGE.top - 8),
        rows.some((row) => row.low !== null && y(row.low) > floor + 8),
      );
      svg.append(...edges, range);
    }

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

// The likely range as a shape: along its high ends, then back along its low ends. It
// starts over after an hour that has no range.
function rangePath(rows, x, y) {
  const stretches = [];
  rows.forEach(({ low }, i) => {
    if (low === null) return;
    if (i === 0 || rows[i - 1].low === null) stretches.push([]);
    stretches.at(-1).push(i);
  });
  const along = (hours, end) => hours.map((i) => `${x(i).toFixed(1)} ${y(rows[i][end]).toFixed(1)}`);
  return stretches.map((hours) => `M${[...along(hours, 'high'), ...along(hours, 'low').reverse()].join('L')}Z`).join('');
}

// A range that's too tall for the chart fades out at that edge, so it doesn't look as if
// it stops there. A mask shows its shape only where the mask is white.
function fadeOut(box, atTop, atBottom) {
  const shades = make('linearGradient', { id: 'range-shades', x2: 0, y2: 1 });
  for (const [offset, hidden] of [[0, atTop], [0.2, false], [0.8, false], [1, atBottom]]) {
    shades.append(make('stop', { offset, 'stop-color': hidden ? 'black' : 'white' }));
  }
  const mask = make('mask', { id: 'range-edges', maskUnits: 'userSpaceOnUse', ...box });
  mask.append(make('rect', { ...box, fill: 'url(#range-shades)' }));
  return [shades, mask];
}

// The lowest and highest price the chart needs room for. The likely range gets at most
// as much extra room as the forecasts and real prices take up, because after a storm it
// can be so wide that they would go flat. It gets none if it only peeks past them, so a
// few cents below $0 don't add a whole step to the chart.
export function pricesToFit(rows) {
  const all = (...names) => rows.flatMap((row) => names.map((name) => row[name])).filter((price) => price !== null);
  const low = Math.min(0, ...all('forecast', 'real'));
  const high = Math.max(0, ...all('forecast', 'real'));
  const room = (dollars) => (dollars > (high - low) / 50 ? dollars : 0);
  const below = room(low - Math.min(low, ...all('low')));
  const above = room(Math.max(high, ...all('high')) - high);
  const share = Math.min(1, (high - low) / (below + above || 1));
  return [low - below * share, high + above * share];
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
