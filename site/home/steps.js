// The three small charts under "How it works". Together they tell one true story with
// real numbers: a day's prices, the forecast for the next day, and what happened.
//
// Each plays once when you scroll to it. After that, point at an hour to read it.

import { clockHour, dayOf, formatClock, formatDay, loadForecasts, loadIndex, loadMonth, monthOf } from '../js/data.js';
import { watchSize, whenLeaving } from '../js/leaving.js';
import { cssColor, formatPrice } from '../js/scale.js';
import { makeSvg as make } from '../js/svg.js';
import { stage } from '../sky/sky.js';

const ZONE = 'LZ_HOUSTON';
const HEIGHT = 190;
const EDGE = { top: 16, right: 8, bottom: 26, left: 8 };
const LASTS = 2.6; // seconds to play a chart

const shortDay = (day) => formatDay(day, { weekday: 'short', month: 'short', day: 'numeric' });
const mean = (list) => list.reduce((sum, value) => sum + value, 0) / list.length;

// The newest day with a forecast and all its real prices, and the day before it.
async function loadStory() {
  const { lastHour } = await loadIndex();
  const day = dayOf(lastHour);
  const [year, month, date] = day.split('-').map(Number);
  const before = new Date(Date.UTC(year, month - 1, date - 1)).toISOString().slice(0, 10);

  const pricesOn = async (wanted) => {
    const file = await loadMonth(monthOf(wanted));
    const hours = file.hours.filter((code) => dayOf(code) === wanted);
    return { hours, prices: hours.map((code) => file.real[ZONE][file.hours.indexOf(code)]) };
  };
  const [earlier, later, bot] = await Promise.all([pricesOn(before), pricesOn(day), loadForecasts(monthOf(day))]);
  const forecast = later.hours.map((code) => bot?.zones[ZONE].forecast[bot.hours.indexOf(code)] ?? null);
  const all = [...earlier.prices, ...later.prices, ...forecast];
  if (all.includes(null) || all.includes(undefined)) throw new Error('This day has gaps.');
  return { before, day, earlier, later, forecast, mode: bot.days[day].mode, low: Math.min(0, ...all), high: Math.max(...all) };
}

export async function showSteps(section, signal) {
  const story = await loadStory();
  if (signal.aborted) return;
  const { before, day, earlier, later, forecast } = story;
  const misses = forecast.map((guess, i) => Math.abs(guess - later.prices[i]));
  const at = (hours, i) => formatClock(clockHour(hours[i]));

  const charts = {
    price: {
      hours: earlier.hours,
      line: earlier.prices,
      title: `Houston, ${shortDay(before)}`,
      rest: `From ${formatPrice(Math.min(...earlier.prices))} to ${formatPrice(Math.max(...earlier.prices))}`,
      read: (i) => `${at(earlier.hours, i)}: ${formatPrice(earlier.prices[i])}`,
    },
    forecast: {
      hours: later.hours,
      line: forecast,
      title: `Forecast for ${shortDay(day)}`,
      rest: `${formatPrice(mean(forecast))} on average`,
      read: (i) => `${at(later.hours, i)}: ${formatPrice(forecast[i])} forecast`,
    },
    landing: {
      hours: later.hours,
      line: forecast,
      dots: later.prices,
      title: `Houston, ${shortDay(day)}`,
      rest: `Missed by ${formatPrice(mean(misses))} on average`,
      read: (i) => `${at(later.hours, i)}: ${formatPrice(later.prices[i])}, missed by ${formatPrice(misses[i])}`,
    },
  };
  for (const figure of section.querySelectorAll('figure')) {
    addChart(figure, figure.dataset.step, charts[figure.dataset.step], story, signal);
  }
  section.querySelector('.origin').textContent =
    story.mode === 'live'
      ? 'Polaris wrote this forecast down before the auction closed. Prices are in dollars per megawatt-hour (MWh).'
      : 'This forecast is a replay: made later, using only what was known by 10 AM the day before. Prices are in dollars per megawatt-hour (MWh).';
}

function addChart(figure, kind, { hours, line, dots, title, rest, read }, { low, high }, signal) {
  const caption = document.createElement('figcaption');
  const name = document.createElement('span');
  const reading = document.createElement('strong');
  name.textContent = title;
  caption.append(name, reading);
  const holder = document.createElement('div');
  holder.className = 'chart';
  holder.setAttribute('role', 'img');
  holder.setAttribute('aria-label', `${title}. ${rest}, in dollars per megawatt-hour.`);
  figure.replaceChildren(caption, holder);

  let parts;
  let played = 0; // from 0 to 1: how much of the day has been drawn
  let pointed = null; // the hour under the pointer

  function draw() {
    const width = holder.clientWidth;
    const x = (i) => EDGE.left + (i / (hours.length - 1)) * (width - EDGE.left - EDGE.right);
    const y = (price) => EDGE.top + ((high - price) / (high - low)) * (HEIGHT - EDGE.top - EDGE.bottom);
    const svg = make('svg', { viewBox: `0 0 ${width} ${HEIGHT}`, height: HEIGHT, 'aria-hidden': 'true' });
    svg.append(make('line', { x1: 0, x2: width, y1: y(0), y2: y(0), class: 'zero' }));
    hours.forEach((code, i) => {
      const hour = clockHour(code);
      if (![0, 6, 12, 18].includes(hour)) return;
      const text = make('text', { x: x(i), y: HEIGHT - 6, 'text-anchor': i ? 'middle' : 'start' });
      text.textContent = hour === 12 ? 'Noon' : formatClock(hour);
      svg.append(text);
    });
    const path = make('path', { class: `line ${kind}` });
    const gaps = dots?.map((price, i) => make('line', { x1: x(i), x2: x(i), y1: y(line[i]), y2: y(price), class: 'gap' }));
    const points = dots?.map((price, i) => make('circle', { cx: x(i), cy: y(price), r: 3, fill: cssColor(price) }));
    const star = make('path', { d: 'M0-13 1.2-1.2 13 0 1.2 1.2 0 13-1.2 1.2-13 0-1.2-1.2Z', class: 'pen' });
    svg.append(path, ...(gaps ?? []), ...(points ?? []), star);
    holder.replaceChildren(svg);
    parts = { x, y, path, gaps, points, star, width };
    show();
  }

  // The line up to some moment of the day, which may fall between two hours.
  function lineUntil(moment) {
    const { x, y } = parts;
    const whole = Math.floor(moment);
    const spots = line.slice(0, whole + 1).map((price, i) => [x(i), y(price)]);
    if (moment > whole) spots.push([x(moment), y(line[whole] + (line[whole + 1] - line[whole]) * (moment - whole))]);
    return spots;
  }

  function show() {
    const moment = pointed ?? played * (hours.length - 1);
    const { path, gaps, points, star } = parts;
    const spots = lineUntil(kind === 'landing' || pointed !== null ? hours.length - 1 : moment);
    path.setAttribute('d', `M${spots.map((spot) => spot.map((n) => n.toFixed(1)).join(' ')).join('L')}`);
    points?.forEach((point, i) => {
      const landed = i <= moment || pointed !== null;
      point.classList.toggle('landed', landed && played > 0);
      gaps[i].classList.toggle('landed', landed && played > 0);
    });
    // The star is the price itself in the first chart, and Polaris's pen in the second.
    const [sx, sy] = lineUntil(moment).at(-1);
    star.setAttribute('transform', `translate(${sx.toFixed(1)} ${sy.toFixed(1)})`);
    star.setAttribute('visibility', kind === 'landing' && pointed === null ? 'hidden' : 'visible');
    if (kind === 'price') star.style.fill = cssColor(line[Math.round(moment)]);
    reading.textContent = pointed !== null || played < 1 ? read(Math.round(moment)) : rest;
  }

  function play() {
    const start = performance.now();
    let request = requestAnimationFrame(function next(now) {
      played = Math.min(1, (now - start) / 1000 / LASTS);
      show();
      if (played < 1) request = requestAnimationFrame(next);
    });
    whenLeaving(signal, () => cancelAnimationFrame(request));
  }

  if (stage.motion.reduced) played = 1;
  else {
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      play();
    }, { threshold: 0.7 });
    observer.observe(holder);
    whenLeaving(signal, () => observer.disconnect());
  }

  const on = (event, action) => holder.addEventListener(event, action, { signal });
  function follow(event) {
    if (played < 1) return; // let it finish first
    const across = (event.clientX - holder.getBoundingClientRect().left - EDGE.left) / (parts.width - EDGE.left - EDGE.right);
    pointed = Math.min(hours.length - 1, Math.max(0, Math.round(across * (hours.length - 1))));
    show();
  }
  on('pointermove', follow);
  on('pointerdown', follow);
  on('pointerleave', () => {
    pointed = null;
    show();
  });
  watchSize(holder, draw, signal);
  draw();
}
