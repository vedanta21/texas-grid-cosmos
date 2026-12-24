// The Planner section: describe a job, and see the cheapest and the cleanest hours to run it.
//
// The cheapest hours only use prices ERCOT has already posted. If a day isn't posted,
// it says so instead of guessing. The cleanest hours use ERCOT's own forecast of wind,
// sun and demand, for the newest day there is. While that day has no prices yet, it also
// says when Polaris expects them to be lowest.

import { dayOf, formatDay, loadForecasts, loadGrid, loadIndex, loadMonth, monthOf, readTime } from '../js/data.js';
import { POLARIS } from '../js/polaris.js';
import { formatPrice } from '../js/scale.js';
import { averagePrice, describePlan, nameHours, planHours } from './hours.js';
import { createStarChart } from './star-chart.js';
import { cleanestHours, coverage, describeCleanest, describeExpected, roundShares } from './wind-and-sun.js';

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
      <h2 class="headline"></h2>
      <p class="saving"></p>
      <dl>
        <div><dt>Total cost</dt><dd class="cost"></dd></div>
        <div><dt>At the day's average</dt><dd class="average-cost"></dd></div>
      </dl>
      <p class="notes small"></p>
    </div>

    <figure></figure>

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

  <section class="cleanest" hidden>
    <h2 class="title">When is it cleanest?</h2>
    <p class="lede">These are the hours when wind and sun can cover the most of what the Texas grid needs.</p>

    <div class="answer">
      <div class="words">
        <h3 class="headline"></h3>
        <p class="saving"></p>
        <dl>
          <div><dt>Wind</dt><dd class="wind-share"></dd></div>
          <div><dt>Sun</dt><dd class="sun-share"></dd></div>
          <div><dt>The day's average</dt><dd class="day-share"></dd></div>
        </dl>
        <p class="expected" hidden>The bot, ${POLARIS}, <span></span></p>
        <p class="notes small"></p>
      </div>

      <figure></figure>

      <div class="more">
        <details>
          <summary>Show the numbers</summary>
          <table>
            <thead>
              <tr>
                <th scope="col">Hour</th><th scope="col">Wind</th><th scope="col">Sun</th><th scope="col">Both</th>
                <th scope="col">Your plan</th>
              </tr>
            </thead>
            <tbody></tbody>
          </table>
        </details>
      </div>
    </div>

    <p class="fine-print small"></p>
  </section>
`;

const DATE = { month: 'long', day: 'numeric', year: 'numeric' };
const WEEKDAY = { weekday: 'long', month: 'long', day: 'numeric' };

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
    showCleanest();
  });
  on(field('day'), 'blur', () => (field('day').value = choices.day)); // drop a half-typed date
  on(find('.offer'), 'click', () => {
    choices.day = field('day').value = choices.day === newestDay ? stormDay : newestDay;
    update();
  });

  // --- The answer ---

  const chart = createStarChart(
    find('figure'),
    'Each star is one hour, and higher stars cost more. Green is money saved, red is money lost.',
    signal,
  );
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

    let hours = [];
    try {
      const plan = planHours(prices, Number(choices.megawatts), hoursNeeded, choices.backToBack);
      hours = plan.hours;
      say(describePlan(codes, plan));
    } catch (error) {
      say({ headline: 'How many megawatts?', notes: error.message });
    }
    chart.show(dayOfPrices(`${zone} ${day}`, day, codes, prices), hours);
    fillTable(find('tbody'), codes, hours, (hour) => [formatPrice(prices[hour])]);
  }

  function say({ headline, saving = '', color = '', cost = '', averageCost = '', notes = '' }) {
    find('.headline').textContent = keepTogether(headline);
    find('.saving').textContent = saving;
    find('.saving').className = `saving ${color}`;
    find('.cost').textContent = cost;
    find('.average-cost').textContent = averageCost;
    find('dl').hidden = !cost;
    find('.notes').textContent = notes;
  }

  // --- The cleanest hours ---

  let showCleanest = () => {}; // until the forecast is here, if there is one

  async function loadCleanest() {
    const forecast = await loadGrid();
    if (!forecast.day) return;
    const expected = forecast.day > newestDay ? await loadExpected(forecast.day) : null;
    if (signal.aborted) return;
    const section = find('.cleanest');
    section.hidden = false;
    showCleanest = createCleanest(section, forecast, expected, index.zones, signal);
    showCleanest();
  }

  // The page works without this part, so a file that won't load only leaves it out.
  const cleanest = loadCleanest().catch((error) => signal.aborted || console.error(error));
  await Promise.all([update(), cleanest]);
}

const keepTogether = (text) => text.replace(/ (AM|PM)/g, '\u00a0$1'); // never split "3 AM" over two lines

// One row for each hour: its name, what cellsFor says, and whether you'd run then.
function fillTable(body, codes, hours, cellsFor) {
  const rows = codes.map((_, hour) => {
    const row = document.createElement('tr');
    row.innerHTML = '<th scope="row"></th>';
    row.firstChild.textContent = nameHours(codes, [hour]);
    for (const text of [...cellsFor(hour), hours.includes(hour) ? 'Run' : '']) row.insertCell().textContent = text;
    return row;
  });
  body.replaceChildren(...rows);
}

// The prices Polaris forecast before the day's auction closed, as { zone: prices }. It's
// null if there are none, because a replay made afterwards isn't a real forecast.
async function loadExpected(day) {
  const month = await loadForecasts(monthOf(day)).catch(console.error); // then the section goes without
  if (month?.days[day]?.mode !== 'live') return null;
  const thatDay = (_, i) => dayOf(month.hours[i]) === day;
  return Object.fromEntries(Object.entries(month.zones).map(([zone, { forecast }]) => [zone, forecast.filter(thatDay)]));
}

// Fill in the section about wind and sun. Returns what to call when the job changes.
function createCleanest(section, forecast, expected, zones, signal) {
  const find = (selector) => section.querySelector(selector);
  const codes = forecast.hours;
  const shares = coverage(forecast);
  const day = dayOfWindAndSun(forecast.day, codes, shares);
  const chart = createStarChart(
    find('figure'),
    'Each star is one hour, and higher stars are cleaner. Level lines are wind, and upright ones are sun.',
    signal,
  );
  const [publishedDay, time] = readTime(forecast.published);
  find('.fine-print').textContent =
    `This is ERCOT's forecast, published by ${time} on ${formatDay(publishedDay, WEEKDAY)}. It counts everything the ` +
    "grid's wind and solar farms could make. Some get switched off when the grid can't use it all.";

  return () => {
    const plan = cleanestHours(forecast, Math.min(Number(choices.hours), codes.length), choices.backToBack);
    const said = describeCleanest(codes, plan);
    find('.headline').textContent = keepTogether(said.headline);
    find('.saving').textContent = said.share;
    find('.wind-share').textContent = said.wind;
    find('.sun-share').textContent = said.sun;
    find('.day-share').textContent = said.day;
    find('.notes').textContent = said.notes;
    const zoneName = zones.find(({ id }) => id === choices.zone).name;
    const polaris = expected
      ? describeExpected(codes, expected[choices.zone], plan.hours, choices.backToBack, zoneName)
      : '';
    find('.expected').hidden = !polaris;
    find('.expected span').textContent = keepTogether(polaris);
    chart.show(day, plan.hours);
    fillTable(find('tbody'), codes, plan.hours, (hour) => {
      const { wind, sun, both } = roundShares(shares.both[hour], shares.wind[hour]);
      return [`${wind}%`, `${sun}%`, `${both}%`];
    });
  };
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

// --- What the star chart needs to know ---

const shortPrice = (price) => formatPrice(price, Math.abs(price) >= 1000); // no cents on big prices

// The dashed line is the day's average price. Rays join it to each hour you'd run, so
// the area they cover is the money saved, or lost, for each megawatt.
function dayOfPrices(name, day, codes, prices) {
  const average = averagePrice(prices);
  const high = Math.max(...prices);
  const low = Math.min(0, ...prices);
  return {
    name,
    title: formatDay(day),
    codes,
    heights: prices,
    lines: [
      { at: average, look: 'average', above: 'average', below: shortPrice(average) },
      { at: high, look: 'rule', above: shortPrice(high) },
      { at: 0, look: 'zero', below: '$0' },
      { at: low, look: 'rule', below: shortPrice(low) },
    ],
    rays: prices.map((price) =>
      price === average ? [] : [{ look: price < average ? 'saved' : 'lost', from: average, to: price }],
    ),
    start: prices.indexOf(Math.min(...prices)),
    say(hour) {
      const price = prices[hour];
      const hours = nameHours(codes, [hour]);
      const gap = `${formatPrice(Math.abs(price - average))} ${price < average ? 'below' : 'above'} the day's average`;
      return {
        title: `${hours}: ${formatPrice(price)} per MWh`,
        note: gap,
        aloud: `${hours}: ${formatPrice(price)} per megawatt-hour, ${gap}`,
      };
    },
  };
}

// Here the dashed line is everything the grid needs. Wind fills each hour from the
// bottom, and sun goes on top of it.
function dayOfWindAndSun(day, codes, { wind, sun, both }) {
  const high = Math.max(...both);
  return {
    name: day,
    title: formatDay(day),
    codes,
    heights: both,
    lines: [
      { at: 100, look: 'average', above: 'demand', below: '100%' },
      { at: high, look: 'rule', above: `${Math.round(high)}%` },
      { at: 0, look: 'zero', below: '0%' },
    ],
    rays: both.map((share, hour) => [
      { look: 'wind', from: 0, to: wind[hour], flat: true },
      ...(sun[hour] > 0 ? [{ look: 'sun', from: wind[hour], to: share }] : []),
    ]),
    start: both.indexOf(high),
    say(hour) {
      const shown = roundShares(both[hour], wind[hour]);
      const hours = nameHours(codes, [hour]);
      const parts = `${shown.wind}% from wind and ${shown.sun}% from sun`;
      return {
        title: `${hours}: ${shown.both}% wind and sun`,
        note: parts,
        aloud: `${hours}: wind and sun could cover ${shown.both}% of demand, ${parts}`,
      };
    },
  };
}
