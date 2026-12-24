// The Planner section: describe a job, and see the cheapest hours to run it.
//
// It only uses prices ERCOT has already posted. If a day isn't posted, it says
// so instead of guessing.

import { clockHour, dayOf, formatClock, formatDay, loadIndex, loadMonth, monthOf } from '../js/data.js';
import { watchSize } from '../js/leaving.js';
import { formatPrice } from '../js/scale.js';
import { makeSvg as make } from '../js/svg.js';
import { averagePrice, describePlan, nameHours, planHours } from './hours.js';

const PAGE = /* html */ `
  <h1>When is power cheapest?</h1>
  <p class="lede">Choose a zone, a day and what a job needs, and its cheapest hours light up.</p>

  <div class="choices">
    <label class="field"><span>Zone</span><select name="zone"></select></label>
    <label class="field"><span>Day</span><input name="day" type="date" max="9999-12-31"></label>
    <label class="field"><span>Megawatts needed</span><input name="megawatts" type="number" min="0" step="any" inputmode="decimal"></label>
    <label class="field"><span>Hours needed</span><span class="amount"><strong></strong><input name="hours" type="range" min="1"></span></label>
    <label class="tick"><input name="backToBack" type="checkbox"> Back-to-back</label>
  </div>

  <div class="answer" hidden>
    <div class="words" role="status">
      <h2></h2>
      <p class="saving"></p>
      <dl>
        <div><dt>Total cost</dt><dd class="cost"></dd></div>
        <div><dt>At the day's average</dt><dd class="average-cost"></dd></div>
      </dl>
      <p class="notes small"></p>
    </div>

    <figure>
      <figcaption>
        <strong></strong>
        <span>Each star is one hour, and higher stars cost more. Green is money saved, red is money lost.</span>
      </figcaption>
      <p class="reading"><strong></strong><span></span></p>
      <div class="star-chart">
        <div class="drawing"></div>
        <input class="explorer" type="range" min="0" aria-label="Hour of the day">
      </div>
    </figure>

    <div class="more">
      <button class="offer quiet" type="button"></button>
      <details>
        <summary>Show the numbers</summary>
        <table>
          <thead><tr><th scope="col">Hour</th><th scope="col">Price per MWh</th><th scope="col">Your plan</th></tr></thead>
          <tbody></tbody>
        </table>
      </details>
    </div>
  </div>

  <p class="fine-print small">
    Most homes don't pay these prices. They're wholesale prices from ERCOT's day-ahead market, in dollars per
    megawatt-hour (MWh), which is one megawatt for one hour. A megawatt lights 100,000 bulbs of 10 watts each.
  </p>
`;

const DATE = { month: 'long', day: 'numeric', year: 'numeric' };

let visit = null; // set while the planner is on screen

// What the visitor chose. It's kept here, so coming back from another section
// brings it back. The day starts as the newest one posted.
const choices = { zone: 'LZ_HOUSTON', day: null, megawatts: 10, hours: 4, backToBack: true };

export function unmount() {
  visit.abort();
}

export async function mount(root) {
  visit = new AbortController();
  const { signal } = visit;
  root.className = 'page plan';
  root.innerHTML = PAGE;
  const find = (selector) => root.querySelector(selector);
  const on = (target, event, action) => target.addEventListener(event, action, { signal });

  const index = await loadIndex();
  if (signal.aborted) return; // you left while the list of days was loading
  const newestDay = dayOf(index.lastHour);
  const stormDay = dayOf(index.uri.hour);
  choices.day ??= newestDay;

  // --- The choices ---

  const field = (name) => find(`[name=${name}]`);
  for (const { id, name, city } of index.zones) {
    field('zone').append(new Option(name === city ? name : `${name} (${city})`, id));
  }
  for (const name of ['zone', 'day', 'megawatts']) field(name).value = choices[name];
  field('backToBack').checked = choices.backToBack;

  on(find('.choices'), 'input', ({ target }) => {
    if (target.name === 'day' && target.value < '1000') return; // the year is still being typed
    choices[target.name] = target.type === 'checkbox' ? target.checked : target.value;
    update();
  });
  on(field('day'), 'blur', () => (field('day').value = choices.day)); // drop a half-typed date
  on(find('.offer'), 'click', () => {
    choices.day = field('day').value = choices.day === newestDay ? stormDay : newestDay;
    update();
  });

  // --- The answer ---

  const chart = createChart(find('figure'), signal);
  let latestRequest = 0;

  async function update() {
    const request = ++latestRequest;
    const { zone, day } = choices;
    const answer = find('.answer');
    answer.classList.add('loading'); // dims the last answer, if this takes a moment
    const { codes, prices, problem } = await loadDay(index, zone, day);
    if (signal.aborted || request !== latestRequest) return; // you've moved on

    answer.hidden = false;
    answer.classList.remove('loading');
    answer.classList.toggle('no-day', problem !== undefined);
    find('.offer').textContent =
      day === newestDay
        ? 'Try a day in Winter Storm Uri'
        : `Show the newest day, ${formatDay(newestDay, { month: 'long', day: 'numeric' })}`;
    if (problem) say(problem);
    else showPlan(zone, day, codes, prices);
  }

  function showPlan(zone, day, codes, prices) {
    const hoursNeeded = Math.min(Number(choices.hours), codes.length); // a spring day has only 23
    field('hours').max = codes.length;
    field('hours').value = hoursNeeded;
    find('.amount strong').textContent = hoursNeeded;
    find('figcaption strong').textContent = formatDay(day);

    let hours = [];
    try {
      const plan = planHours(prices, Number(choices.megawatts), hoursNeeded, choices.backToBack);
      hours = plan.hours;
      say(describePlan(codes, plan));
    } catch (error) {
      say({ headline: 'How many megawatts?', notes: error.message });
    }
    chart.show(`${zone} ${day}`, codes, prices, hours);
    fillTable(codes, prices, hours);
  }

  function say({ headline, saving = '', color = '', cost = '', averageCost = '', notes = '' }) {
    find('h2').textContent = headline.replace(/ (AM|PM)/g, '\u00a0$1'); // never split "3 AM" over two lines
    find('.saving').textContent = saving;
    find('.saving').className = `saving ${color}`;
    find('.cost').textContent = cost;
    find('.average-cost').textContent = averageCost;
    find('dl').hidden = !cost;
    find('.notes').textContent = notes;
  }

  function fillTable(codes, prices, hours) {
    const rows = codes.map((_, hour) => {
      const row = document.createElement('tr');
      row.innerHTML = '<th scope="row"></th><td></td><td></td>';
      row.children[0].textContent = nameHours(codes, [hour]);
      row.children[1].textContent = formatPrice(prices[hour]);
      row.children[2].textContent = hours.includes(hour) ? 'Run' : '';
      return row;
    });
    find('tbody').replaceChildren(...rows);
  }

  await update();
}

// One day's hour codes and posted prices, or the problem to tell the visitor about.
async function loadDay(index, zone, day) {
  let month = { hours: [], real: { [zone]: [] } };
  try {
    if (index.months.includes(monthOf(day))) month = await loadMonth(monthOf(day));
  } catch (error) {
    return { problem: { headline: 'The prices didn\u2019t load', notes: error.message } };
  }
  const thatDay = (_, i) => dayOf(month.hours[i]) === day;
  const codes = month.hours.filter(thatDay);
  const prices = month.real[zone].filter(thatDay);

  if (codes.length === 0) return { problem: notPosted(day, dayOf(index.lastHour)) };
  if (prices.includes(null)) {
    return { problem: { headline: `Some prices for ${formatDay(day)} are missing`, notes: 'Without them, there\u2019s no fair answer for this day.' } };
  }
  return { codes, prices };
}

function notPosted(day, newestDay) {
  return {
    headline: `No posted prices for ${formatDay(day)}`,
    notes:
      day > newestDay
        ? "ERCOT posts each day's prices by 1:30 PM the day before."
        : `This site has February 2021, and every day from January 1, 2024 to ${formatDay(newestDay, DATE)}.`,
  };
}

// --- The day as a star chart ---
//
// Each hour is a star, and a higher price puts it higher. The dashed line is the
// day's average price. Fine rays join that line to each hour you'd run, so the
// area they cover is the money saved, or lost, for each megawatt.

const EDGE = { top: 24, bottom: 48, left: 60 };
const LABEL = 18; // pixels of height a label needs

function createChart(figure, signal) {
  const find = (selector) => figure.querySelector(selector);
  const holder = find('.star-chart');
  const explorer = find('.explorer');
  let day = null; // the day on show: { name, codes, prices, average }
  let lit = []; // the hours you'd run
  let drawing = null;

  // name says which zone and day this is, so only a new one is drawn again.
  function show(name, codes, prices, hours) {
    if (day?.name !== name) {
      day = { name, codes, prices, average: averagePrice(prices) };
      lit = [];
      explorer.max = codes.length - 1;
      explorer.value = prices.indexOf(Math.min(...prices)); // the keyboard starts at the cheapest hour
      point(false);
      draw();
      holder.getBoundingClientRect(); // settle the unlit stars first, so lighting them is a movement
    }
    light(hours);
  }

  function draw() {
    const { codes, prices, average } = day;
    const { clientWidth: width, clientHeight: height } = holder;
    const slot = (width - EDGE.left) / codes.length; // the width of one hour
    const floor = height - EDGE.bottom;
    const high = Math.max(...prices);
    const low = Math.min(0, ...prices);
    const x = (hour) => EDGE.left + (hour + 0.5) * slot;
    const y = (price) => EDGE.top + ((high - price) / (high - low)) * (floor - EDGE.top);
    const svg = make('svg', { viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' });
    svg.append(fade('saved', 0, 1), fade('lost', 1, 0));

    // A line for each price that matters. If two labels would touch, the one
    // that comes first in the list stays.
    const taken = [];
    for (const { price, look, above, below } of [
      { price: average, look: 'average', above: 'average', below: shortPrice(average) },
      { price: high, look: 'rule', above: shortPrice(high) },
      { price: 0, look: 'zero', below: '$0' },
      { price: low, look: 'rule', below: shortPrice(low) },
    ]) {
      const line = y(price);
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

    const rays = make('g', { transform: `translate(0 ${y(average)})` });
    const links = make('g', { class: 'links' });
    const stars = make('g', { class: 'stars' });
    const star = starShape(Math.min(15, Math.max(8, slot * 0.6)));
    prices.forEach((price, hour) => {
      const drop = y(price) - y(average);
      rays.append(make('path', { d: raysShape(x(hour), slot, drop), class: drop > 0 ? 'saved' : 'lost' }));
      const last = Math.max(0, hour - 1);
      links.append(make('line', { x1: x(last), y1: y(prices[last]), x2: x(hour), y2: y(price) }));
      const spot = make('g', { transform: `translate(${x(hour)} ${y(price)})` });
      spot.append(make('circle', { r: 2.2 }), make('path', { d: star }));
      stars.append(spot);
    });
    const marker = make('g', { class: 'marker' });
    svg.append(marker, ruler, rays, links, stars);
    find('.drawing').replaceChildren(svg);

    drawing = { x, y, width, slot, floor, marker, layers: [ruler, rays, links, stars] };
    light(lit);
    look();
  }

  function light(hours) {
    lit = hours;
    for (const layer of drawing.layers) {
      [...layer.children].forEach((part, hour) => part.classList.toggle('run', hours.includes(hour)));
    }
  }

  // Get one hour's price ready to read, right above its star.
  function look() {
    const hour = Number(explorer.value);
    const { codes, prices, average } = day;
    const { x, y, width, floor, marker } = drawing;
    const price = prices[hour];
    const name = nameHours(codes, [hour]);
    const gap = `${formatPrice(Math.abs(price - average))} ${price < average ? 'below' : 'above'} the day's average`;
    explorer.setAttribute('aria-valuetext', `${name}: ${formatPrice(price)} per megawatt-hour, ${gap}`);
    find('.reading strong').textContent = `${name}: ${formatPrice(price)} per MWh`;
    find('.reading span').textContent = gap;

    // At the left edge the words start at the star, and at the right edge they
    // end at it, so they never run off the chart.
    const across = x(hour) / width;
    find('.reading').style.transform = `translateX(${x(hour)}px) translateX(${-100 * across}%)`;
    marker.replaceChildren(
      make('line', { x1: x(hour), x2: x(hour), y1: 0, y2: floor + 14 }),
      make('circle', { cx: x(hour), cy: y(price), r: 12 }),
    );
  }

  const point = (yes) => figure.classList.toggle('pointing', yes);

  function follow(event) {
    const across = event.clientX - holder.getBoundingClientRect().left - EDGE.left;
    explorer.value = Math.floor(across / drawing.slot); // the slider keeps this within the day
    look();
    point(true);
  }

  const on = (target, event, action) => target.addEventListener(event, action, { signal });
  on(holder, 'pointermove', follow);
  on(holder, 'pointerdown', follow);
  on(holder, 'pointerleave', (event) => event.pointerType === 'mouse' && point(false)); // after a tap, keep it
  on(explorer, 'focus', () => point(true));
  on(explorer, 'input', () => {
    look();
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

// Fine upright lines filling one hour's width, from the average line to its star.
function raysShape(middle, slot, drop) {
  const count = Math.max(3, Math.round(slot / 5));
  return Array.from({ length: count }, (_, i) => {
    const x = middle + slot * ((i + 0.5) / count - 0.5);
    return `M${(x - 0.5).toFixed(2)} 0h1v${drop.toFixed(2)}h-1z`;
  }).join('');
}

// Rays are brightest at the star and fade toward the average line.
function fade(name, from, to) {
  const blend = make('linearGradient', { id: `plan-${name}`, x1: 0, x2: 0, y1: from, y2: to });
  blend.append(make('stop', { offset: 0, 'stop-opacity': 0.12 }), make('stop', { offset: 1, 'stop-opacity': 0.95 }));
  return blend;
}

const shortPrice = (price) => formatPrice(price, Math.abs(price) >= 1000); // no cents on big prices

function words(x, y, text, anchor = 'start') {
  const element = make('text', { x, y, 'text-anchor': anchor });
  element.textContent = text;
  return element;
}
