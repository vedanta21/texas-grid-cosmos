// The panel for the star you picked: its price, Polaris's forecast, last week's price,
// and a chart of the whole day.

import { clockHour, dayOf, formatClock, formatDay, formatHour, loadBot, monthOf } from '../js/data.js';
import { watchSize } from '../js/leaving.js';
import { STAR } from '../js/polaris.js';
import { cssColor, formatPrice } from '../js/scale.js';
import { makeSvg as make } from '../js/svg.js';

// Each line on the chart. Polaris's part of a month file is added when it arrives.
const SERIES = [
  { key: 'real', name: 'Real price' },
  { key: 'forecast', name: "Polaris's forecast", star: STAR },
  { key: 'guess', name: "Last week's price" },
];
const LAST_WEEK_NOTE = "Last week's price is from the same hour, 7 days earlier.";

const HEIGHT = 190;
const EDGE = { top: 12, right: 10, bottom: 24, left: 62 };

export function createPanel(panel, { onClose, onPickHour, loadForecasts, weatherFor, signal }) {
  const find = (selector) => panel.querySelector(selector);
  const chart = find('.chart');
  const tip = find('.chart-tip');
  let now = null; // what's on show: { zone, month, at }
  let bot = null; // Polaris's file for this month, or null if it has none
  let missed = []; // the days of the live record that never got a forecast
  let day = null; // the day the chart was drawn for
  let drawing = null;

  find('.close').addEventListener('click', onClose, { signal });
  watchSize(chart, () => now && draw(), signal);

  const readings = SERIES.map((series) => {
    const row = document.createElement('div');
    row.className = series.key;
    const name = document.createElement('dt');
    name.innerHTML = `${series.star ?? ''}${series.name}`;
    const value = document.createElement('dd');
    row.append(name, value);
    find('.readings').append(row);
    return value;
  });

  // The month's prices for one zone, with Polaris's forecast lined up hour by hour.
  // Its file starts on the first day of its test, so match hours by their codes.
  function pricesOf(series, { zone, month }) {
    if (series.key !== 'forecast') return month[series.key][zone.id];
    if (!bot) return null;
    const places = new Map(bot.hours.map((code, i) => [code, i]));
    return month.hours.map((code) => bot.zones[zone.id].forecast[places.get(code)] ?? null);
  }

  function show(zone, month, at, quick = false) {
    const code = month.hours[at];
    const sameMonth = now?.month === month;
    const sameChart = now && now.zone === zone && day === dayOf(code);
    now = { zone, month, at };
    panel.hidden = false;

    find('#zone').textContent = zone.name;
    find('.stands-for').textContent =
      zone.name === zone.city
        ? `The star sits at the city, but its price is for the whole ${zone.name} zone.`
        : `The star sits at ${zone.city}, but its price is for the whole ${zone.name} zone.`;

    if (sameChart) markHour();
    else draw(!quick);
    if (!sameMonth) addForecasts(month);
  }

  async function addForecasts(month) {
    bot = null;
    const loading = Promise.all([loadForecasts(monthOf(month.hours[0])), loadBot()]);
    const [file, about] = await loading.catch(() => []); // the real prices still show
    if (signal.aborted || now?.month !== month || !about) return;
    [bot, missed] = [file, about.live.missed];
    if (bot) draw();
    else describe();
  }

  // What this hour's numbers are, and where the forecast came from.
  function describe() {
    const { zone, month, at } = now;
    const code = month.hours[at];
    SERIES.forEach((series, i) => {
      const price = pricesOf(series, now)?.[at] ?? null;
      readings[i].textContent = price === null ? 'None' : formatPrice(price);
      readings[i].parentElement.hidden = series.key === 'forecast' && price === null;
    });
    const made = bot?.days[dayOf(code)];
    let origin = '';
    if (missed.includes(dayOf(code))) origin = ' Polaris missed this day: no forecast was published before 10 AM the day before.';
    else if (made?.mode === 'live') origin = ' Polaris wrote this forecast down before the auction closed.';
    else if (made) origin = " Polaris's forecast is a replay: made later, using only what was known by 10 AM the day before.";
    const lastWeek = month.guess[zone.id][at] === null ? "There's no price from the same hour, 7 days earlier." : LAST_WEEK_NOTE;
    find('.weather span').textContent = weatherFor(zone, code);
    find('.note').textContent = `Prices are in $/MWh. ${lastWeek}${origin}`;
  }

  // With fresh, the lines draw themselves from midnight onward.
  function draw(fresh = false) {
    const { month, at } = now;
    day = dayOf(month.hours[at]);
    const first = month.hours.findIndex((code) => dayOf(code) === day);
    const hours = month.hours.filter((code) => dayOf(code) === day);
    const lines = SERIES.map((series) => ({ ...series, prices: pricesOf(series, now)?.slice(first, first + hours.length) }))
      .filter(({ prices }) => prices?.some((price) => price !== null));

    const width = chart.clientWidth || 300;
    const known = lines.flatMap((line) => line.prices).filter((price) => price !== null);
    const low = Math.min(0, ...known);
    const ticks = niceTicks(low, Math.max(...known));
    const x = (i) => EDGE.left + (i / (hours.length - 1)) * (width - EDGE.left - EDGE.right);
    const high = ticks.at(-1);
    const y = (price) => EDGE.top + ((high - price) / (high - low)) * (HEIGHT - EDGE.top - EDGE.bottom);

    const svg = make('svg', { viewBox: `0 0 ${width} ${HEIGHT}`, height: HEIGHT, 'aria-hidden': 'true' });
    svg.append(priceColors(low, high, y));
    for (const tick of ticks) {
      svg.append(make('line', { x1: EDGE.left, x2: width - EDGE.right, y1: y(tick), y2: y(tick), class: tick === 0 ? 'zero' : 'grid' }));
      svg.append(words(EDGE.left - 8, y(tick) + 4, `${tick < 0 ? '\u2212' : ''}$${Math.abs(tick).toLocaleString('en-US')}`, 'end'));
    }
    hours.forEach((code, i) => {
      const hour = clockHour(code);
      if (hour % 6 === 0) svg.append(words(x(i), HEIGHT - 6, hour === 12 ? 'Noon' : formatClock(hour), i ? 'middle' : 'start'));
    });

    const marker = make('line', { y1: EDGE.top, y2: HEIGHT - EDGE.bottom, class: 'marker' });
    svg.append(marker);
    const drawn = make('svg', { viewBox: `0 0 ${width} ${HEIGHT}`, height: HEIGHT, 'aria-hidden': 'true', class: fresh ? 'lines fresh' : 'lines' });
    // Draw the real price last so it's on top.
    const dots = [...lines].reverse().map((line) => {
      drawn.append(make('path', { d: path(line.prices, x, y), class: `line ${line.key}` }));
      const dot = make('circle', { r: 4.5, class: `dot ${line.key}` });
      return { line, dot };
    });
    const top = make('svg', { viewBox: `0 0 ${width} ${HEIGHT}`, height: HEIGHT, 'aria-hidden': 'true', class: 'lines' });
    top.append(...dots.map(({ dot }) => dot));
    chart.replaceChildren(svg, drawn, top);

    drawing = { hours, first, lines, marker, dots, x, y, width };
    find('.chart-title').textContent = `${formatDay(day)}, hour by hour`;
    markHour();
    fillTable();
  }

  function markHour() {
    describe();
    pointAt(now.at - drawing.first);
  }

  function pointAt(i) {
    const { marker, dots, x, y } = drawing;
    marker.setAttribute('x1', x(i));
    marker.setAttribute('x2', x(i));
    for (const { line, dot } of dots) {
      const price = line.prices[i];
      dot.setAttribute('visibility', price === null ? 'hidden' : 'visible');
      if (price === null) continue;
      dot.setAttribute('cx', x(i));
      dot.setAttribute('cy', y(price));
      if (line.key === 'real') dot.style.fill = cssColor(price);
    }
  }

  function hourUnder(event) {
    const { hours, width } = drawing;
    const across = event.clientX - chart.getBoundingClientRect().left - EDGE.left;
    const i = Math.round((across / (width - EDGE.left - EDGE.right)) * (hours.length - 1));
    return Math.min(hours.length - 1, Math.max(0, i));
  }

  chart.addEventListener('pointermove', showTip, { signal });
  function showTip(event) {
    const { hours, lines, x, width } = drawing;
    const i = hourUnder(event);
    pointAt(i);
    const title = document.createElement('p');
    title.textContent = formatHour(hours[i]);
    tip.replaceChildren(
      title,
      ...lines.map((line) => {
        const row = document.createElement('p');
        row.className = line.key;
        const price = document.createElement('strong');
        price.textContent = line.prices[i] === null ? 'None' : formatPrice(line.prices[i]);
        row.append(price, ` ${line.key === 'forecast' ? 'Polaris' : line.name.toLowerCase()}`);
        return row;
      }),
    );
    tip.hidden = false;
    const left = x(i) + 12;
    tip.style.left = `${left + tip.offsetWidth > width ? x(i) - 12 - tip.offsetWidth : left}px`;
  }

  chart.addEventListener('pointerleave', hideTip, { signal });
  function hideTip() {
    tip.hidden = true;
    if (now) markHour(); // closing the panel also counts as leaving the chart
  }

  chart.addEventListener('click', (event) => onPickHour(drawing.first + hourUnder(event)), { signal });

  function fillTable() {
    const { hours, lines } = drawing;
    const head = document.createElement('tr');
    head.append(...['Hour', ...lines.map((line) => line.name)].map((text) => cell('th', text)));
    const rows = hours.map((code, i) => {
      const row = document.createElement('tr');
      row.append(cell('td', formatHour(code)));
      row.append(...lines.map((line) => cell('td', line.prices[i] === null ? 'None' : formatPrice(line.prices[i]))));
      return row;
    });
    find('.numbers').replaceChildren(head, ...rows);
  }

  return {
    show,
    hide() {
      panel.hidden = true;
      now = null;
    },
  };
}

// Skip over blank hours instead of drawing through them.
function path(prices, x, y) {
  let pen = 'M';
  let shape = '';
  prices.forEach((price, i) => {
    if (price === null) {
      pen = 'M';
      return;
    }
    shape += `${pen}${x(i).toFixed(1)} ${y(price).toFixed(1)}`;
    pen = 'L';
  });
  return shape;
}

// Color the real price's line like its star: the same price, the same color.
function priceColors(low, high, y) {
  const blend = make('linearGradient', { id: 'price-colors', gradientUnits: 'userSpaceOnUse', x1: 0, x2: 0, y1: y(high), y2: y(low) });
  for (let i = 0; i <= 24; i++) {
    // Bunch the color stops near the bottom, where the scale changes fastest.
    const offset = 1 - (i / 24) ** 3; // 0 is the top of the chart, 1 the bottom
    blend.prepend(make('stop', { offset, 'stop-color': cssColor(high - (high - low) * offset) }));
  }
  return blend;
}

// Round numbers for the chart's side, about four of them.
function niceTicks(low, high) {
  const rough = Math.max(high - low, 1) / 3;
  const size = 10 ** Math.floor(Math.log10(rough));
  const gap = [1, 2, 5, 10].map((times) => times * size).find((step) => step >= rough);
  const ticks = [];
  for (let tick = Math.ceil(low / gap) * gap; ; tick += gap) {
    ticks.push(Number(tick.toFixed(6)));
    if (tick >= high) return ticks;
  }
}

function words(x, y, text, anchor) {
  const element = make('text', { x, y, 'text-anchor': anchor });
  element.textContent = text;
  return element;
}

function cell(kind, text) {
  const element = document.createElement(kind);
  if (kind === 'th') element.scope = 'col';
  element.textContent = text;
  return element;
}
