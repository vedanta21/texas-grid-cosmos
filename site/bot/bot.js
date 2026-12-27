// The Bot section: how Polaris did, first in a test and then live, and a closer look at any day.
//
// Python made every number here. This page only lines them up, draws them and puts
// them into words.

import {
  addDays, capitalize, clockHour, dayOf, formatClock, formatDay, isOldCopy, keepTogether, loadBot, loadForecasts, loadIndex, loadMonth,
  monthOf, nameHour, orElse,
} from '../js/data.js';
import { compare, readRecord, verdictHtml } from '../js/live.js';
import { POLARIS, STAR } from '../js/polaris.js';
import { cssColor, formatPrice } from '../js/scale.js';
import { WEATHER_CREDIT } from '../js/weather.js';
import { createDayChart } from './chart.js';
import { averageMisses, dayThatSkipped, readDay } from './day.js';
import {
  describeBattery, describeBatteryRules, describeBatteryZones, describeBrier, describeDay, describeDownload, describeEntry,
  describeGapAverages, describeGapHour, describeGapRecord, describeGaps, describeInside, describeLive, describeLosses, describeMiss,
  describeMode, describeRange, describeRangeMonths, describeRanges, describeScore, describeSpike, describeSpikes, describeSplit,
  describeTest, describeWait, describeWorst, describeWorstDays, describeZones, explainHour, listCounts, LIVE_LASTS, LIVE_MEANS,
  NO_PEEKING, signed, TEST_LIMIT,
} from './words.js';

const PAGE = /* html */ `
  <div class="intro">
    <h1>Meet ${POLARIS}</h1>
    <p class="lede">Polaris is a bot that predicts the price of Texas electricity a day ahead, hour by hour.</p>
  </div>

  <div class="loaded" hidden>
    <section class="record split">
      <div>
        <h2>The 12-month test, a replay</h2>
        <p>
          A replay is made later, using only what was known by 10 AM the day before. This is how far off Polaris was on
          average, next to two simple guesses: yesterday's price, which is the same hour's price one day earlier, and last
          week's price, from one week earlier.
        </p>
        <p class="graded"></p>
        <p class="download">
          Check it yourself: <a href="data/polaris.csv" download="polaris-forecasts.csv">download every forecast next to its
          real price</a>. <span></span>
        </p>
      </div>
      <div class="scores"></div>
    </section>

    <section class="losses split">
      <div>
        <h2>Its losses</h2>
      </div>
      <div class="scores"></div>
    </section>

    <section class="how split">
      <h2>How the test avoids the future</h2>
      <div>
        <p>${NO_PEEKING}</p>
        <p class="small">${TEST_LIMIT}</p>
      </div>
    </section>

    <section class="zones split">
      <div>
        <h2>Results by zone</h2>
        <p></p>
      </div>
    </section>

    <section class="worst split">
      <div>
        <h2>Its 10 worst days</h2>
        <p></p>
        <p>Choose a day to see it hour by hour.</p>
      </div>
    </section>

    <section class="live">
      <h2>The live record</h2>
      <div class="split">
        <div>
          <p>${LIVE_MEANS}</p>
          <dl class="counts figures"></dl>
          <p class="so-far"></p>
        </div>
        <div class="scores"></div>
      </div>
      <div class="days"></div>
      <p class="history" hidden>
        <a>See every change to the record on GitHub</a>. ${LIVE_LASTS} <span></span>
      </p>
      <p class="updated small"></p>
    </section>

    <section class="on-show">
      <h2>Look up any day</h2>
      <div class="choices">
        <label class="field"><span>Zone</span><select name="zone"></select></label>
        <label class="field"><span>Day</span><input name="day" type="date" required></label>
        <div class="moves">
          <button class="before quiet" type="button">Day before</button>
          <button class="after quiet" type="button">Day after</button>
          <button class="newest quiet" type="button">Newest forecast</button>
        </div>
      </div>
      <div class="which">
        <h3></h3>
        <p class="mode small"><strong></strong> <span></span></p>
      </div>
      <dl class="reading figures">
        <div class="hour"><dt>Hour</dt><dd></dd></div>
        <div class="said"><dt><i>${STAR}</i>Forecast</dt><dd></dd></div>
        <div class="likely"><dt>Likely range</dt><dd></dd></div>
        <div class="real"><dt>Real price</dt><dd></dd></div>
        <div class="miss"><dt>Miss</dt><dd></dd></div>
      </dl>
      <div class="day-chart">
        <div class="drawing"></div>
        <span class="here">${STAR}</span>
        <input class="explorer" type="range" min="0" aria-label="Hour of the day">
      </div>
      <p class="result" role="status"></p>
      <p class="spike"></p>
      <p class="gaps small"></p>
    </section>

    <section class="why split">
      <div>
        <h2>Why it said that</h2>
        <p class="reason"></p>
        <p class="small">Typical means the usual price at that hour, in up to two past years of prices that it learned from.</p>
        <p class="small">${WEATHER_CREDIT}</p>
        <details>
          <summary>Show the day's numbers</summary>
          <div class="numbers">
            <table>
              <thead><tr><th scope="col">Hour</th><th scope="col">Forecast</th><th scope="col">Likely range</th><th scope="col">Real price</th><th scope="col">Miss</th></tr></thead>
              <tbody></tbody>
            </table>
          </div>
        </details>
      </div>
      <ol class="steps"></ol>
    </section>

    <section class="sure split">
      <div>
        <h2>How sure it is</h2>
        <p>
          Polaris shades a likely range around each forecast. It goes by how far off it was over the last two weeks, at
          that hour and the hours on either side. The real price should land inside it 8 times out of 10.
        </p>
        <p class="small">Expensive hours are the top 5% in each zone. Normal hours are the other 95%.</p>
      </div>
      <div class="scores"></div>
    </section>

    <section class="spikes split">
      <div>
        <h2>Chance of a spike</h2>
        <p></p>
      </div>
      <div class="scores"></div>
    </section>

    <section class="worth split">
      <div>
        <h2>How useful it is</h2>
        <p>
          This is a simulation. Nobody traded on these forecasts. A pretend battery stores power in the hours that a forecast
          says will be cheap, and sells it in the ones it says will be expensive. The better the forecast, the more dollars it
          ends up with, so they measure how useful each forecast is.
        </p>
        <p class="rules small"></p>
      </div>
      <div class="scores"></div>
    </section>

    <section class="gap split">
      <div>
        <h2>West Texas against Houston</h2>
        <p class="averages"></p>
        <p>
          West Texas is usually cheaper while its solar farms are running. At night it usually costs more, because its oil
          fields never stop and it has to bring power in.
        </p>
      </div>
      <div>
        <div class="day-chart">
          <div class="drawing"></div>
          <span class="here">${STAR}</span>
          <input class="explorer" type="range" min="0" aria-label="Gap by hour of the day">
        </div>
        <p class="at-hour"></p>
        <p class="small">Each dot is the middle gap at that hour over the test year. The line is Polaris's middle forecast.</p>
        <p class="scored"></p>
      </div>
    </section>

    <section class="how split">
      <h2>How it works</h2>
      <div>
        <p>
          Polaris is really 192 small models, one for each zone and hour of the day. Each adds up weighted inputs (recent
          prices, temperature, sunshine, wind, day of the week and time of year), which is called ridge regression.
        </p>
        <p>
          Each model comes in three versions, which remember the past half year, year and two years. The forecast is their
          average. They all learn again every Monday, and may only use what was known by 10 AM the day before.
        </p>
      </div>
    </section>

    <p class="fine-print small">
      Most homes don't pay these prices. They're wholesale prices from the day-ahead market run by ERCOT, the Texas grid
      operator, in dollars per megawatt-hour.
    </p>
  </div>
`;

const DATE = { month: 'long', day: 'numeric', year: 'numeric' };
// A date for a table on a phone. On the narrowest ones it breaks, but only before the year.
const shortDay = (day) => formatDay(day, { month: 'short', day: 'numeric', year: 'numeric' }).replace(' ', '\u00a0');

// The steps from the typical price to the forecast, in the order the files use.
const STEP_NAMES = {
  'recent prices': 'Recent prices',
  temperature: 'Temperature',
  sunshine: 'Sunshine',
  wind: 'Wind',
  'day of the week': 'Day of the week',
  'time of year': 'Time of year',
};

let visit = null; // set while this section is on screen

// Where you are. It's kept here, so coming back from another section keeps your
// place. hour is an hour code.
const place = { zone: 'LZ_HOUSTON', day: null, hour: null };

export function unmount() {
  visit.abort();
}

export async function mount(root) {
  visit = new AbortController();
  const { signal } = visit;
  root.className = 'page bot';
  root.innerHTML = PAGE;
  // Real prices wear amber, from the map's price colors, so they stand out from the
  // starlight line.
  root.style.setProperty('--real', cssColor(120));
  const find = (selector) => root.querySelector(selector);
  const on = (target, event, action) => target.addEventListener(event, action, { signal });
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');

  let [index, bot] = await Promise.all([loadIndex(), loadBot()]);
  if (signal.aborted) return; // you left while the files were loading
  let record = readRecord(bot, { isOld: isOldCopy('bot') });
  const nameOf = (id) => index.zones.find((zone) => zone.id === id).name;

  // --- The evidence, which doesn't need the day files ---

  showTest(find('.record'), bot);
  showLosses(find('.losses'), bot.test);
  showZones(find('.zones'), bot.test.zones, index.zones);
  showWorst(find('.worst'), bot.test.worst, nameOf);
  showLive(find('.live'), bot, record);
  showRanges(find('.sure'), bot.test.range);
  showSpikes(find('.spikes'), bot.test.spike);
  showWorth(find('.worth'), bot.test.battery, nameOf);
  find('.loaded').hidden = false;
  showGap(find('.gap'), bot.test.gap, signal); // its chart measures the page, so it comes after

  // One of the worst days opens in the explorer, at its worst hour.
  find('.worst').querySelectorAll('button').forEach((button, i) => {
    const { hour, zone } = bot.test.worst[i];
    on(button, 'click', async () => {
      await goTo({ zone, day: dayOf(hour), hour }, still.matches ? 0 : 600); // the points wait for you to arrive
      if (signal.aborted) return;
      find('.on-show').scrollIntoView({ behavior: still.matches ? 'instant' : 'smooth' });
      find('.explorer').focus({ preventScroll: true });
    });
  });

  // When a new hour begins, there may be newer files.
  on(window, 'newhour', async () => {
    const newer = await orElse(Promise.all([loadIndex(), loadBot()]), null);
    if (signal.aborted || !newer) return;
    [index, bot] = newer;
    record = readRecord(bot, { isOld: isOldCopy('bot') });
    showLive(find('.live'), bot, record);
    showReach();
  });

  // --- The files for one day ---

  // A new month can have forecasts before it has any real prices.
  async function loadDay(zone, day) {
    const month = monthOf(day);
    const [forecasts, prices] = await Promise.all([loadForecasts(month), index.months.includes(month) ? loadMonth(month) : null]);
    return { rows: readDay(day, zone, forecasts, prices), about: forecasts?.days[day], priceHours: prices?.hours ?? [] };
  }

  async function findLatestGradedDay() {
    let day = [bot.last, dayOf(index.lastHour)].sort()[0];
    while (day > bot.first && !averageMisses((await loadDay(place.zone, day)).rows)) day = addDays(day, -1);
    return day;
  }

  // --- The day on show ---

  const zoneField = find('[name=zone]');
  const dayField = find('[name=day]');
  const canShow = (day) => day >= bot.first && day <= lastDay();
  const chart = createDayChart(find('.day-chart'), { onPick: showHour, signal });
  const steps = createSteps(find('.steps'));
  let rows = [];
  let result = { words: '' }; // how the day went, for the sentence under the chart
  let noPrice = ''; // what to say where a real price is missing
  let latestRequest = 0;

  // The last day there is something to say about. It can be a missed one, which has no forecast.
  const lastDay = () => [bot.last, record.log.at(-1)?.day ?? bot.last].sort()[1];
  const statusOf = (day) => record.log.find((entry) => entry.day === day)?.status; // undefined in the test

  // Go to another zone or day, and keep the same hour unless a new one is given. If
  // you move on before it has loaded, the older request is dropped.
  async function goTo(change, wait = 0) {
    Object.assign(place, change);
    const { zone, day } = place;
    const request = ++latestRequest;
    zoneField.value = zone;
    if (document.activeElement !== dayField) dayField.value = day; // don't interrupt someone typing
    find('.before').setAttribute('aria-disabled', day <= bot.first);
    find('.after').setAttribute('aria-disabled', day >= lastDay());
    find('.newest').setAttribute('aria-disabled', day === bot.last);
    find('.loaded').classList.add('loading'); // dims the last day, if this takes a moment

    const missed = statusOf(day) === 'missed';
    let loaded = { rows: [] };
    let problem = missed ? '' : "There's no forecast or price for this day.";
    try {
      loaded = await loadDay(zone, day);
    } catch (error) {
      problem = error.message;
    }
    if (signal.aborted || request !== latestRequest) return;
    rows = loaded.rows;
    find('.loaded').classList.remove('loading');
    find('.loaded').classList.toggle('no-day', rows.length === 0);
    find('.which h3').textContent = formatDay(day);
    const mode = rows.length > 0 || missed ? describeMode(day, loaded.about, missed) : { label: '', words: '' };
    find('.mode strong').textContent = mode.label;
    find('.mode span').textContent = keepTogether(mode.words);
    result = { words: problem };
    if (rows.length > 0) showDay(day, loaded, wait);
    sayResult();
  }

  // Under the chart, say how the day went. If the date someone typed is out of reach,
  // say which dates there are. (Below 1000, the year is still being typed.)
  function sayResult() {
    const typed = dayField.value;
    const outOfReach = typed >= '1000' && !canShow(typed);
    const dates = { words: `You can look up days from ${formatDay(bot.first, DATE)} to ${formatDay(lastDay(), DATE)}.` };
    const { words, verdict = '', color = '' } = outOfReach ? dates : result; // verdict is one colored word at the end
    const last = document.createElement('strong');
    last.className = color;
    last.textContent = verdict;
    find('.result').replaceChildren(words, ...(verdict ? [' ', last, '.'] : []));
  }

  function showDay(day, { about, priceHours }, wait) {
    const misses = averageMisses(rows);
    const posted = rows.some((row) => row.real !== null);
    noPrice = posted ? 'No price' : 'Not out yet';
    result = misses ? describeDay(misses) : { words: posted ? '' : describeWait(day, statusOf(day) === 'pending') };
    const chance = { chance: about?.chances?.[place.zone], issuedAt: about?.chances_issued_at, forecastIssuedAt: about?.issued_at };
    find('.spike').textContent = keepTogether(describeSpike(rows, chance, bot.test.spike.mark));
    const notes = [describeInside(rows, bot.test.range.promised, about), describeGaps(rows, (code) => dayThatSkipped(code, priceHours))];
    find('.gaps').textContent = keepTogether(notes.filter(Boolean).join(' '));

    fillTable();
    chart.show(rows, wait);
    showHour(findHour(place.hour));
  }

  // The same hour on this day, or the next one if the clocks skipped it. To start
  // with, it's the hour with the highest forecast.
  function findHour(code) {
    if (code === null) {
      const highest = Math.max(...rows.map((row) => row.forecast ?? -Infinity));
      return rows.findIndex((row) => (row.forecast ?? -Infinity) === highest);
    }
    const same = rows.findIndex((row) => row.code === code);
    return same >= 0 ? same : rows.findIndex((row) => clockHour(row.code) >= clockHour(code));
  }

  function showHour(i) {
    const row = rows[i];
    place.hour = row.code;
    const codes = rows.map((other) => other.code);
    const name = capitalize(nameHour(row.code, codes));
    const said = row.forecast === null ? 'No forecast' : formatPrice(row.forecast);
    const real = row.real === null ? noPrice : formatPrice(row.real);
    const miss = describeMiss(row.forecast, row.real);
    const likely = describeRange(row);
    find('.hour dd').textContent = name;
    find('.said dd').textContent = said;
    find('.likely dd').textContent = likely;
    find('.real dd').textContent = real;
    find('.miss dd').textContent = keepTogether(miss);
    chart.pick(i, `${name}. Forecast: ${said}. Likely range: ${likely}. Real price: ${real}. Miss: ${miss}.`);
    find('.reason').innerHTML = keepTogether(explainHour(row, codes)).replace('Polaris', POLARIS);
    steps.show(row);
  }

  function fillTable() {
    const codes = rows.map((row) => row.code);
    find('.numbers tbody').replaceChildren(
      ...rows.map((row) => {
        const { code, forecast, real } = row;
        const line = document.createElement('tr');
        line.innerHTML = '<th scope="row"></th><td></td><td></td><td></td><td></td>';
        const cells = [
          capitalize(nameHour(code, codes)),
          forecast === null ? 'None' : formatPrice(forecast),
          describeRange(row).replace(' to', '\u00a0to'), // two lines at most
          real === null ? noPrice : formatPrice(real),
          forecast === null || real === null ? '' : describeMiss(forecast, real),
        ];
        cells.forEach((text, i) => (line.children[i].textContent = keepTogether(text)));
        return line;
      }),
    );
  }

  // --- Choosing ---

  for (const { id, name, city } of index.zones) {
    zoneField.append(new Option(name === city ? name : `${name} (${city})`, id));
  }
  function showReach() {
    find('.newest').hidden = bot.last <= dayOf(index.lastHour); // only useful while real prices are still to come
    dayField.min = bot.first;
    dayField.max = lastDay();
    if (place.day) find('.after').setAttribute('aria-disabled', place.day >= lastDay());
  }
  showReach();
  on(zoneField, 'change', () => goTo({ zone: zoneField.value }));
  on(dayField, 'input', () => {
    if (canShow(dayField.value)) goTo({ day: dayField.value });
    else sayResult();
  });
  on(dayField, 'blur', () => {
    if (dayField.value === place.day) return;
    dayField.value = place.day; // drop a date that's half typed or out of reach
    sayResult();
  });
  const step = (days) => {
    const day = addDays(place.day, days);
    if (canShow(day)) goTo({ day });
  };
  on(find('.before'), 'click', () => step(-1));
  on(find('.after'), 'click', () => step(1));
  on(find('.newest'), 'click', () => goTo({ day: bot.last }));

  place.day ??= await orElse(findLatestGradedDay(), bot.last); // one missing month shouldn't close the whole tab
  if (signal.aborted) return;
  await goTo({});
}

// The steps from the typical price to the forecast, one for each group of inputs.
// Each one starts where the last one ended, so the dollars visibly add up.
function createSteps(list) {
  const lines = ['typical', ...Object.keys(STEP_NAMES), 'forecast'].map((kind) => {
    const line = document.createElement('li');
    line.innerHTML = `<span class="name"></span><span class="track"><i></i>${kind === 'forecast' ? STAR : ''}</span><strong></strong>`;
    list.append(line);
    return line;
  });
  lines[0].classList.add('start');
  lines.at(-1).classList.add('end');

  function show({ forecast, typical, effects }) {
    list.hidden = forecast === null;
    if (forecast === null) return;
    const stops = [typical];
    for (const dollars of Object.values(effects)) stops.push(stops.at(-1) + dollars);
    const low = Math.min(...stops);
    const wide = Math.max(...stops) - low || 1;
    const across = (price) => `${(((price - low) / wide) * 100).toFixed(2)}%`;

    const fill = (line, name, amount, from, to) => {
      line.querySelector('.name').textContent = name;
      line.querySelector('strong').textContent = amount;
      line.style.setProperty('--from', across(from));
      line.style.setProperty('--to', across(to));
      line.classList.toggle('up-step', to > from);
      line.classList.toggle('down-step', to < from);
    };
    fill(lines[0], 'Typical price', formatPrice(typical), typical, typical);
    Object.entries(effects).forEach(([group, dollars], i) => {
      fill(lines[i + 1], STEP_NAMES[group], signed(dollars), stops[i], stops[i + 1]);
    });
    fill(lines.at(-1), 'Forecast', formatPrice(forecast), stops.at(-1), stops.at(-1));
  }

  return { show };
}

// The test: average misses as thin lines from $0. All three groups have the same scale, so you
// can compare across them too.
function showTest(section, { test, download }) {
  section.querySelector('.graded').textContent = describeTest(test);
  section.querySelector('.download span').textContent = describeDownload(download);
  const split = describeSplit(test);
  const groups = [
    ['All hours', `The average price was ${formatPrice(test.average_price)}.`, test.scores.all],
    ['Calm days', split.calm, test.calm],
    ['Extreme days', split.extreme, test.extreme],
  ];
  const longest = Math.max(...groups.flatMap(([, , { bot, yesterday, last_week: lastWeek }]) => [bot, yesterday, lastWeek]));
  for (const [title, note, score] of groups) {
    const group = document.createElement('div');
    group.innerHTML = `<h3>${title}</h3><p>${note} ${describeScore(score)}</p>`;
    group.append(scoreLines(score, longest));
    section.querySelector('.scores').append(group);
  }
}

// On how many days Polaris was closer than each simple guess, and on how many it wasn't. Both
// lines look the same, so a loss stands out as much as a win.
function daysWon({ days, yesterday, last_week: lastWeek }) {
  const write = (amount) => `${amount} ${amount === 1 ? 'day' : 'days'}`;
  return [['yesterday', yesterday], ['last_week', lastWeek]].map(([guess, won]) => {
    const group = document.createElement('div');
    group.innerHTML = `<h3>Against ${NAMES[guess].toLowerCase()}</h3>`;
    group.append(drawLines({ won, lost: days - won }, days, write, { won: 'Polaris was closer', lost: 'It was further off' }));
    return group;
  });
}

function showLosses(section, test) {
  section.querySelector('div').append(...describeLosses(test).map(paragraph));
  section.querySelector('.scores').append(...daysWon(test.won));
}

function showZones(section, scores, zones) {
  section.querySelector('p').textContent = describeZones(scores);
  section.append(tableOf('Zone', zones.map(({ id, name, city }) => ({ name: name === city ? name : `${name} (${city})`, misses: scores[id] }))));
}

function showWorst(section, worst, nameOf) {
  section.querySelector('p').textContent = describeWorstDays(worst);
  section.append(tableOf('Day', worst.map((day) => {
    const misses = { bot: day.day_miss, yesterday: day.yesterday, last_week: day.last_week };
    return {
      name: `<button class="quiet" type="button">${shortDay(dayOf(day.hour))}</button>`,
      misses,
      note: `${verdictHtml(compare(misses))}. ${keepTogether(describeWorst(day, nameOf(day.zone)))}`,
    };
  })));
}

const DAYS_IN_SIGHT = 14; // of the live record. A button opens the rest

// The live record. It has its own frame and its own scale, so nobody takes it for the test.
function showLive(section, { live, repo, test }, { log, update }) {
  const find = (selector) => section.querySelector(selector);
  find('.counts').innerHTML = listCounts(log).map(([days, name]) => `<div><dt>${name}</dt><dd>${days}</dd></div>`).join('');
  const missed = log.filter(({ status }) => status === 'missed').map(({ day }) => day);
  find('.so-far').textContent = log.length ? describeLive({ ...live, missed, promised: test.range.promised }) : "Polaris hasn't published a live forecast yet.";

  find('.scores').replaceChildren();
  if (live.scores) {
    const { bot, yesterday, last_week: lastWeek } = live.scores;
    const group = document.createElement('div');
    group.innerHTML = `<h3>Average miss so far, in all 8 zones</h3><p>${describeScore(live.scores)}</p>`;
    group.append(scoreLines(live.scores, Math.max(bot, yesterday, lastWeek)));
    find('.scores').append(group, ...daysWon(live.won));
  }

  const wasOpen = find('details')?.open ?? false;
  const rows = log.toReversed().map((entry) => ({
    name: shortDay(entry.day),
    misses: entry.status === 'graded' ? entry : null,
    instead: entry.status === 'missed' ? 'No grade' : 'No grade yet',
    note: describeEntry(entry),
  }));
  find('.days').replaceChildren(...(rows.length ? [tableOf('Day', rows.slice(0, DAYS_IN_SIGHT))] : []));
  if (rows.length > DAYS_IN_SIGHT) {
    const older = document.createElement('details');
    const count = rows.length - DAYS_IN_SIGHT;
    older.open = wasOpen;
    older.innerHTML = `<summary>Show the ${count === 1 ? 'day' : `${count} days`} before these</summary>`;
    older.append(tableOf('Day', rows.slice(DAYS_IN_SIGHT)));
    find('.days').append(older);
  }

  // Files made on somebody's own computer have no GitHub page to show.
  find('.history').hidden = !repo;
  if (repo) find('.history a').href = `${repo}/commits/main/live_log.csv`;
  find('.history span').textContent = live.fingerprint ? `The newest fingerprint starts with ${live.fingerprint.slice(0, 12)}.` : '';
  find('.updated').textContent = keepTogether(update.words);
  find('.updated').classList.toggle('late', update.late);
}

// Polaris and both simple guesses side by side. A row is { name, misses, instead, note }: instead is
// what to say on a day without misses, and note goes on a line below.
function tableOf(first, rows) {
  const table = document.createElement('table');
  table.className = 'side-by-side';
  table.innerHTML = `
    <thead>
      <tr><th scope="col">${first}</th><th scope="col">Polaris</th><th scope="col">Yesterday's price</th><th scope="col"><span>Last week's</span> price</th></tr>
    </thead>
    ${rows.map(({ name, misses, instead, note }) => `
      <tbody>
        <tr>
          <th scope="row" class="${first.toLowerCase()}">${name}</th>
          ${misses ? ['bot', 'yesterday', 'last_week'].map((key) => `<td>${formatPrice(misses[key])}</td>`).join('') : `<td colspan="3">${instead}</td>`}
        </tr>
        ${note ? `<tr class="note"><td colspan="4">${note}</td></tr>` : ''}
      </tbody>`).join('')}`;
  return table;
}

const NAMES = {
  perfect: 'Perfect forecast',
  bot: 'Polaris',
  typical: 'Typical price',
  yesterday: "Yesterday's price",
  last_week: "Last week's price",
};

function scoreLines({ bot, yesterday, last_week }, longest) {
  return drawLines({ bot, yesterday, last_week }, longest, formatPrice);
}

function drawLines(amounts, longest, write, names = NAMES) {
  const list = document.createElement('ul');
  for (const [key, amount] of Object.entries(amounts)) {
    const line = document.createElement('li');
    if (key === 'bot') line.className = 'own';
    line.style.setProperty('--to', `${(Math.max(0, amount) / longest) * 100}%`);
    line.innerHTML = `<span>${names[key]}</span><span class="track"><i></i>${key === 'bot' ? STAR : '<b></b>'}<strong>${write(amount)}</strong></span>`;
    list.append(line);
  }
  return list;
}

const paragraph = (text) => Object.assign(document.createElement('p'), { textContent: text });

// The share of real prices that landed in Polaris's likely ranges, next to its aim.
function showRanges(section, range) {
  const { promised, all, normal, expensive } = range;
  const shares = { aim: promised, bot: all.held, normal: normal.held, expensive: expensive.held };
  const names = { aim: 'Its aim', bot: 'All hours', normal: 'Normal hours', expensive: 'Expensive hours' };
  const lines = drawLines(shares, 1, (share) => `${Math.round(share * 100)}%`, names);
  section.querySelector('.scores').append(paragraph(describeRanges(range)), lines, paragraph(describeRangeMonths(range)));
}

// For each group of days, the chance Polaris gave and how often it came true. The closer
// the dot is to the star, the better.
function showSpikes(section, spike) {
  section.querySelector('p').textContent =
    `Polaris also gives each day a chance that some hour tops ${formatPrice(spike.mark, true)}, nearly three times the average price. ` +
    "It finds the 100 past forecasts most like that day's, in any zone, and counts how many of those days did.";
  const list = document.createElement('ul');
  const share = (part) => `${Math.round(part * 100)}%`;
  for (const { said, happened } of spike.groups) {
    const line = document.createElement('li');
    line.innerHTML = `
      <span>Said ${share(said)}</span>
      <span class="apart" style="--said: ${said * 100}%; --real-at: ${happened * 100}%"><i></i>${STAR}<b></b></span>
      <strong>Happened ${share(happened)}</strong>`;
    list.append(line);
  }
  section.querySelector('.scores').append(paragraph(describeSpikes(spike)), list, paragraph(describeBrier(spike)));
}

// The dollars a simulated battery ends up with for each forecast. Unlike the misses above, longer is better.
function showWorth(section, battery, nameOf) {
  const { perfect, bot, typical, yesterday, last_week } = battery.made;
  section.querySelector('.rules').textContent = describeBatteryRules(battery);
  const lines = drawLines({ perfect, bot, typical, last_week, yesterday }, perfect, (amount) => formatPrice(amount, true));
  section.querySelector('.scores').append(paragraph(describeBattery(battery)), lines, paragraph(describeBatteryZones(battery, nameOf)));
}

// West Texas's price minus Houston's at each hour of the day, with the same marks as the
// day's chart: the line is the middle forecast, and each point is the middle real gap.
function showGap(section, gap, signal) {
  const rows = gap.real.map((real, hour) => ({ hour, real, forecast: gap.forecast[hour], low: null, high: null }));
  const sides = { above: 'West Texas costs more', below: ['Houston', 'costs more'] };
  const chart = createDayChart(section.querySelector('.day-chart'), { onPick: showHour, signal, sides });
  function showHour(hour) {
    const told = describeGapHour(formatClock(hour), gap.real[hour], gap.forecast[hour]);
    section.querySelector('.at-hour').textContent = keepTogether(told);
    chart.pick(hour, told);
  }
  section.querySelector('.averages').textContent = describeGapAverages(gap);
  section.querySelector('.scored').textContent = describeGapRecord(gap);
  chart.show(rows, 0);
  showHour(14); // the middle of the afternoon, when the gap is near its widest
}
