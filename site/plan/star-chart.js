// A day drawn as stars, one for each hour, with the hours you'd run lit up.
//
// The cheapest hours and the cleanest hours are both drawn with it, so it knows
// nothing about prices or wind. A day to draw is:
//
//   name     which day it is, so the same one isn't drawn twice
//   title    its date, in words
//   codes    its hour codes
//   heights  how high each hour's star is
//   lines    the levels to mark, most important first: { at, look, above, below }
//   rays     what fills each hour, as lists of { look, from, to, flat }
//   start    the hour the keyboard starts at
//   say      puts one hour into words: { title, note, aloud }

import { clockHour, formatClock } from '../js/data.js';
import { watchSize } from '../js/leaving.js';
import { makeSvg as make } from '../js/svg.js';

const FIGURE = /* html */ `
  <figcaption><strong></strong><span></span></figcaption>
  <p class="reading"><strong></strong><span></span></p>
  <div class="star-chart">
    <div class="drawing"></div>
    <input class="explorer" type="range" min="0" aria-label="Hour of the day">
  </div>
`;

const EDGE = { top: 24, bottom: 48, left: 60 };
const LABEL = 18; // pixels of height a label needs
const RAY_GAP = 5; // pixels between fine lines

// key is a sentence that explains the picture.
export function createStarChart(figure, key, signal) {
  figure.innerHTML = FIGURE;
  const find = (selector) => figure.querySelector(selector);
  const holder = find('.star-chart');
  const explorer = find('.explorer');
  find('figcaption span').textContent = key;
  let day = null; // the day on show
  let lit = []; // the hours you'd run
  let drawing = null;

  function show(newDay, hours) {
    if (day?.name !== newDay.name) {
      day = newDay;
      lit = [];
      find('figcaption strong').textContent = day.title;
      explorer.max = day.codes.length - 1;
      explorer.value = day.start;
      point(false);
      draw();
      holder.getBoundingClientRect(); // settle the unlit stars first, so lighting them is a movement
    }
    light(hours);
  }

  function draw() {
    const { codes, heights, lines, rays } = day;
    const { clientWidth: width, clientHeight: height } = holder;
    const slot = (width - EDGE.left) / codes.length; // the width of one hour
    const floor = height - EDGE.bottom;
    const levels = lines.map(({ at }) => at);
    const high = Math.max(...levels);
    const low = Math.min(...levels);
    const x = (hour) => EDGE.left + (hour + 0.5) * slot;
    const y = (level) => EDGE.top + ((high - level) / (high - low)) * (floor - EDGE.top);
    const svg = make('svg', { viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' });

    // If two labels would touch, the one that comes first in the list stays.
    const taken = [];
    for (const { at, look, above, below } of lines) {
      const line = y(at);
      svg.append(make('line', { x1: 0, x2: width, y1: line, y2: line, class: look }));
      const top = above ? line - LABEL : line;
      const bottom = below ? line + LABEL : line;
      if (taken.some((other) => top < other.bottom && bottom > other.top)) continue;
      taken.push({ top, bottom });
      if (above) svg.append(words(0, line - 5, above));
      if (below) svg.append(words(0, line + 15, below));
    }

    // A ruler of hours along the bottom, like the edge of an old star map.
    const ruler = make('g', { class: 'ruler' });
    codes.forEach((code, hour) => {
      const left = EDGE.left + hour * slot;
      ruler.append(make('rect', { x: left, y: floor + 14, width: slot, height: 7 }));
      if (clockHour(code) % 6) return;
      svg.append(make('line', { x1: left, x2: left, y1: EDGE.top, y2: floor + 28, class: 'rule' }));
      const name = clockHour(code) === 12 ? 'Noon' : formatClock(clockHour(code));
      svg.append(words(left, height - 4, name, 'middle'));
    });

    // Fine lines fill each hour. They're drawn from their starting level, so that
    // lighting an hour up can make them grow out of it.
    const fills = make('g', {});
    const fades = new Map();
    rays.forEach((parts, hour) => {
      const column = make('g', {});
      for (const { look, from, to, flat } of parts) {
        const drop = y(to) - y(from);
        const start = make('g', { transform: `translate(0 ${y(from)})` });
        start.append(make('path', { d: (flat ? flatShape : raysShape)(x(hour), slot, drop), class: look }));
        column.append(start);
        if (!flat && !fades.has(look)) fades.set(look, drop > 0 ? fade(look, 0, 1) : fade(look, 1, 0));
      }
      fills.append(column);
    });
    svg.prepend(...fades.values());

    const links = make('g', { class: 'links' });
    const stars = make('g', { class: 'stars' });
    const star = starShape(Math.min(15, Math.max(8, slot * 0.6)));
    heights.forEach((level, hour) => {
      const last = Math.max(0, hour - 1);
      links.append(make('line', { x1: x(last), y1: y(heights[last]), x2: x(hour), y2: y(level) }));
      const spot = make('g', { transform: `translate(${x(hour)} ${y(level)})` });
      spot.append(make('circle', { r: 2.2 }), make('path', { d: star }));
      stars.append(spot);
    });
    const marker = make('g', { class: 'marker' });
    svg.append(marker, ruler, fills, links, stars);
    find('.drawing').replaceChildren(svg);

    drawing = { x, y, width, slot, floor, marker, layers: [ruler, fills, links, stars] };
    light(lit);
    read();
  }

  function light(hours) {
    lit = hours;
    for (const layer of drawing.layers) {
      [...layer.children].forEach((part, hour) => part.classList.toggle('run', hours.includes(hour)));
    }
  }

  // Get one hour ready to read, right above its star.
  function read() {
    const hour = Number(explorer.value);
    const { title, note, aloud } = day.say(hour);
    const { x, y, width, floor, marker } = drawing;
    explorer.setAttribute('aria-valuetext', aloud);
    find('.reading strong').textContent = title;
    find('.reading span').textContent = note;

    // At the left edge the words start at the star, and at the right edge they
    // end at it, so they never run off the chart.
    const across = x(hour) / width;
    find('.reading').style.transform = `translateX(${x(hour)}px) translateX(${-100 * across}%)`;
    marker.replaceChildren(
      make('line', { x1: x(hour), x2: x(hour), y1: 0, y2: floor + 14 }),
      make('circle', { cx: x(hour), cy: y(day.heights[hour]), r: 12 }),
    );
  }

  const point = (yes) => figure.classList.toggle('pointing', yes);

  function follow(event) {
    const across = event.clientX - holder.getBoundingClientRect().left - EDGE.left;
    explorer.value = Math.floor(across / drawing.slot); // the slider keeps this within the day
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
  watchSize(holder, () => day && holder.clientWidth && draw(), signal);

  return { show };
}

// An engraver's star: 4 long points with 4 short ones between them.
function starShape(long) {
  const reach = [long, 2, long * 0.45, 2];
  const corners = Array.from({ length: 16 }, (_, i) => {
    const angle = (i * Math.PI) / 8;
    return `${(Math.sin(angle) * reach[i % 4]).toFixed(2)} ${(-Math.cos(angle) * reach[i % 4]).toFixed(2)}`;
  });
  return `M${corners.join('L')}Z`;
}

// Fine upright lines filling one hour's width, from their starting level to its star.
function raysShape(middle, slot, drop) {
  const count = Math.max(3, Math.round(slot / RAY_GAP));
  return Array.from({ length: count }, (_, i) => {
    const x = middle + slot * ((i + 0.5) / count - 0.5);
    return `M${(x - 0.5).toFixed(2)} 0h1v${drop.toFixed(2)}h-1z`;
  }).join('');
}

// Fine level lines instead. They line up with the next hour's, so they read as one.
function flatShape(middle, slot, drop) {
  const left = (middle - slot / 2).toFixed(2);
  return Array.from({ length: Math.floor(Math.abs(drop) / RAY_GAP) }, (_, i) => {
    return `M${left} ${Math.sign(drop) * RAY_GAP * (i + 1)}h${slot.toFixed(2)}v1h${-slot.toFixed(2)}z`;
  }).join('');
}

// Rays are brightest at the star and fade toward the level they start from.
function fade(look, from, to) {
  const blend = make('linearGradient', { id: `plan-${look}`, x1: 0, x2: 0, y1: from, y2: to });
  blend.append(make('stop', { offset: 0, 'stop-opacity': 0.12 }), make('stop', { offset: 1, 'stop-opacity': 0.95 }));
  return blend;
}

function words(x, y, text, anchor = 'start') {
  const element = make('text', { x, y, 'text-anchor': anchor });
  element.textContent = text;
  return element;
}
