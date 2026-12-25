// The hidden day, once its question is settled: every hour's real price, and what
// Polaris had forecast.

import { clockHour, dayOf, formatClock, loadForecasts, loadMonth, monthOf } from '../js/data.js';
import { watchSize } from '../js/leaving.js';
import { POLARIS } from '../js/polaris.js';
import { formatPrice } from '../js/scale.js';
import { makeSvg as make } from '../js/svg.js';

export async function loadDay({ day, zone, question }) {
  const [prices, bot] = await Promise.all([loadMonth(monthOf(day)), loadForecasts(monthOf(day))]);
  const thatDay = (hours, values) => values.filter((_, i) => dayOf(hours[i]) === day);
  return {
    codes: thatDay(prices.hours, prices.hours),
    real: thatDay(prices.hours, prices.real[zone]),
    forecast: thatDay(bot.hours, bot.zones[zone].forecast),
    asked: askedIn(question),
  };
}

// The price and the hour a question names, read from its own words, so the chart
// can mark them. "Will power cost over $18 at 2 PM?" gives 18 and 14. (\s also finds
// the kind of space that keeps "2 PM" on one line.)
export function askedIn(question) {
  const price = question.match(/(\u2212?)\$([\d,]+(?:\.\d+)?)/);
  const time = question.match(/(\d+)\s(AM|PM)/);
  return {
    price: price ? Number(price[2].replaceAll(',', '')) * (price[1] ? -1 : 1) : null,
    hour: time ? (Number(time[1]) % 12) + (time[2] === 'PM' ? 12 : 0) : null,
  };
}

const EDGE = { top: 20, right: 88, bottom: 26 };
const LABEL = 18; // pixels of height a label needs

export function createDayChart(figure, signal) {
  const find = (selector) => figure.querySelector(selector);
  const holder = find('.hours');
  const explorer = find('input');
  let day = null;
  let drawing = null;

  function show(newDay) {
    day = newDay;
    explorer.max = day.codes.length - 1;
    explorer.value = day.asked.hour ?? day.real.indexOf(Math.max(...day.real));
    draw();
    find('.real').classList.add('fresh'); // the real price draws itself, from midnight on
  }

  function draw() {
    const { codes, real, forecast, asked } = day;
    const { clientWidth: width, clientHeight: height } = holder;
    const known = [...real, ...forecast, asked.price, 0].filter((price) => price !== null);
    const high = Math.max(...known);
    const low = Math.min(...known);
    const y = (price) => EDGE.top + ((high - price) / (high - low)) * (height - EDGE.top - EDGE.bottom);
    const svg = make('svg', { viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' });
    find('.drawing').replaceChildren(svg); // words can't be measured until they're on the page

    // Name the price the question asked about, then $0 and the day's highest. Skip
    // a name that would touch one already there.
    const named = [];
    for (const [price, look] of [[asked.price, 'asked'], [0, 'rule'], [Math.max(...real), '']]) {
      if (price === null || named.some((other) => Math.abs(y(other.price) - y(price)) < LABEL)) continue;
      const name = words(0, y(price) + 5, formatPrice(price, Number.isInteger(price)), 'end');
      svg.append(name);
      named.push({ price, look, name });
    }

    // The lines start right after the longest name.
    const start = Math.max(...named.map(({ name }) => name.getComputedTextLength())) + 8;
    const end = width - EDGE.right;
    const x = (hour) => start + (hour / (codes.length - 1)) * (end - start);
    for (const { price, look, name } of named) {
      name.setAttribute('x', start - 8);
      if (look) svg.append(make('line', { x1: start, x2: end, y1: y(price), y2: y(price), class: look }));
    }
    codes.forEach((code, hour) => {
      if (clockHour(code) % 6 === 0) {
        const name = clockHour(code) === 12 ? 'Noon' : formatClock(clockHour(code));
        svg.append(words(x(hour), height - 4, name, hour ? 'middle' : 'start'));
      }
      if (clockHour(code) === asked.hour) {
        svg.append(make('line', { x1: x(hour), x2: x(hour), y1: EDGE.top - 6, y2: height - EDGE.bottom, class: 'asked' }));
        svg.append(words(x(hour), EDGE.top - 10, formatClock(asked.hour), 'middle'));
      }
    });

    const marker = make('g', { class: 'marker' });
    svg.append(
      make('path', { d: lineThrough(forecast, x, y), class: 'forecast' }),
      make('path', { d: lineThrough(real, x, y), class: 'real', pathLength: 1 }),
      marker,
    );

    // Name each line where it ends. If they end close together, push the names apart.
    const [realEnd, forecastEnd] = [y(real.at(-1)), y(forecast.at(-1))];
    const middle = (realEnd + forecastEnd) / 2;
    const apart = Math.max(LABEL, Math.abs(realEnd - forecastEnd)) / 2;
    const realOnTop = realEnd <= forecastEnd;
    find('.real-name').style.top = `${middle + (realOnTop ? -apart : apart)}px`;
    find('.forecast-name').style.top = `${middle + (realOnTop ? apart : -apart)}px`;

    drawing = { x, y, start, end, height, marker };
    look();
  }

  // Get one hour ready to read.
  function look() {
    const hour = Number(explorer.value);
    const { codes, real, forecast } = day;
    const { x, y, height, marker } = drawing;
    const time = formatClock(clockHour(codes[hour]));
    find('.reading').innerHTML =
      `<strong>${time}: ${formatPrice(real[hour])}</strong> ${POLARIS} forecast ${formatPrice(forecast[hour])}`;
    explorer.setAttribute('aria-valuetext', `${time}: ${formatPrice(real[hour])}. Polaris forecast ${formatPrice(forecast[hour])}.`);
    marker.replaceChildren(
      make('line', { x1: x(hour), x2: x(hour), y1: EDGE.top, y2: height - EDGE.bottom }),
      ...[real, forecast].map((prices) => make('circle', { cx: x(hour), cy: y(prices[hour]), r: 3.5 })),
    );
  }

  const point = (yes) => figure.classList.toggle('pointing', yes);

  function follow(event) {
    const { start, end } = drawing;
    const across = event.clientX - holder.getBoundingClientRect().left - start;
    explorer.value = Math.round((across / (end - start)) * (day.codes.length - 1));
    look();
    point(true);
  }

  const on = (target, event, action) => target.addEventListener(event, action, { signal });
  on(holder, 'pointermove', follow);
  on(holder, 'pointerdown', follow);
  on(holder, 'pointerleave', (event) => event.pointerType === 'mouse' && point(false)); // after a tap, keep it
  on(explorer, 'focus', () => point(true));
  on(explorer, 'input', look);
  on(explorer, 'blur', () => point(false));
  watchSize(holder, () => day && holder.clientWidth && draw(), signal);

  return { show };
}

// Skip over blank hours instead of drawing through them.
function lineThrough(prices, x, y) {
  let pen = 'M';
  return prices
    .map((price, hour) => {
      if (price === null) {
        pen = 'M';
        return '';
      }
      const point = `${pen}${x(hour).toFixed(1)} ${y(price).toFixed(1)}`;
      pen = 'L';
      return point;
    })
    .join('');
}

function words(x, y, text, anchor) {
  const element = make('text', { x, y, 'text-anchor': anchor });
  element.textContent = text;
  return element;
}
