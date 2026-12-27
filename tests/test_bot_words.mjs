// Checks what the Bot tab says about its numbers. Run with: node --test "tests/*.mjs"

import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

import { pricesToFit } from '../site/bot/chart.js';
import { averageMisses, dayThatSkipped, readDay } from '../site/bot/day.js';
import {
  describeBattery, describeBatteryRules, describeBatteryZones, describeBrier, describeDay, describeEntry, describeGapAverages,
  describeGapHour, describeGapRecord, describeGaps, describeInside, describeLive, describeLosses, describeMiss, describeMode,
  describeRange, describeRangeMonths, describeRanges, describeScore, describeSpike, describeSpikes, describeSplit, describeTest,
  describeWait, describeWorst, describeWorstDays, describeZones, explainHour, listCounts, LIVE_MEANS, NO_PEEKING, TEST_LIMIT,
} from '../site/bot/words.js';
import { addDays, nameHour } from '../site/js/data.js';

// In the order the files use.
const GROUPS = ['recent prices', 'temperature', 'sunshine', 'wind', 'day of the week', 'time of year'];

function explain(typical, dollars, code = '2026-01-26T07-06') {
  const effects = Object.fromEntries(GROUPS.map((group, i) => [group, dollars[i]]));
  const forecast = dollars.reduce((total, amount) => total + amount, typical);
  return explainHour({ code, forecast, typical, effects }, [code]);
}

// --- Why it said that ---

test('it names the biggest reasons, biggest first', () => {
  assert.equal(
    explain(32, [6, 4, 0, -0.5, 0, -0.5]),
    'At 7 AM Polaris said $41, $9 above a typical 7 AM, mostly because of recent prices (+$6) and the temperature forecast (+$4).',
  );
  assert.equal(
    explain(32, [-2, 0, 0, -5, 0, 0]),
    'At 7 AM Polaris said $25, $7 below a typical 7 AM, mostly because of the wind forecast (−$5) and recent prices (−$2).',
  );
});

test('a small reason is left out when one reason explains nearly everything', () => {
  assert.equal(
    explain(30, [0.4, 20, 0, 1, 0, 0.6]),
    'At 7 AM Polaris said $52, $22 above a typical 7 AM, mostly because of the temperature forecast (+$20).',
  );
});

test('a reason that pulled the other way is mentioned, with the right direction', () => {
  assert.equal(
    explain(30, [12, 0, 0, -5, 0, 0]),
    'At 7 AM Polaris said $37, $7 above a typical 7 AM, mostly because of recent prices (+$12), while the wind forecast pulled it down (−$5).',
  );
  assert.equal(
    explain(50, [-11, 0, 0, 0, 0, 5]),
    'At 7 AM Polaris said $44, $6 below a typical 7 AM, mostly because of recent prices (−$11), while the time of year pushed it up (+$5).',
  );
});

test('sunshine is a reason like any other', () => {
  assert.equal(
    explain(30, [1, 0, -8, 0, 0, 0]),
    'At 7 AM Polaris said $23, $7 below a typical 7 AM, mostly because of the sunshine forecast (−$8).',
  );
});

test('when nothing matters much, it says so', () => {
  assert.equal(
    explain(25, [0.3, -0.2, 0, 0.4, 0, 0.1]),
    'At 7 AM Polaris said $26, close to a typical 7 AM, because nothing pushed it far either way.',
  );
});

test('when big reasons cancel out, it says that instead', () => {
  assert.equal(
    explain(24, [0, 0, 0, 3.4, -3.7, 0]),
    'At 7 AM Polaris said $24, close to a typical 7 AM, because its reasons nearly canceled out: the wind forecast (+$3) pushed up the most, and the day of the week (−$4) pulled down the most.',
  );
});

test('"mostly" stays true when five reasons are equally big', () => {
  const sentence = explain(20, [2, 2, 0, 2, 2, 2]);
  assert.equal(sentence.match(/\(\+\$2\)/g).length, 3); // two would be only 40% of the push
});

test('small and negative prices keep their cents and their sign', () => {
  assert.equal(
    explain(5, [-3, 0, 0, -2.6, 0, 0]),
    'At 7 AM Polaris said −$0.60, $6 below a typical 7 AM, mostly because of recent prices (−$3) and the wind forecast (−$3).',
  );
  assert.match(explain(4, [-9, 0, 0, -3, 0, 0]), /said −\$8, \$12 below/);
});

test('an hour with no forecast has nothing to explain', () => {
  const row = { code: '2026-03-09T02-05', forecast: null, typical: null, effects: {} };
  assert.equal(explainHour(row, [row.code]), "Polaris has no forecast at 2 AM, so there's nothing to explain.");
});

// --- Hours and misses ---

// A day's hour codes, like the ones in the files.
const makeDay = (day, clocks) => clocks.map(([hour, offset]) => `${day}T${String(hour).padStart(2, '0')}-0${offset}`);
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const springDay = makeDay('2026-03-08', HOURS.filter((hour) => hour !== 2).map((hour) => [hour, hour < 2 ? 6 : 5]));
const fallDay = makeDay('2026-11-01', [[0, 5], [1, 5], ...HOURS.slice(1).map((hour) => [hour, 6])]);

test('midnight and noon get names, and a repeated hour says which one it is', () => {
  const [midnight, first, second, two] = fallDay;
  assert.deepEqual(
    [midnight, first, second, two, fallDay[13]].map((code) => nameHour(code, fallDay)),
    ['midnight', 'the first 1 AM', 'the second 1 AM', '2 AM', 'noon'],
  );
  const row = { code: second, forecast: 40, typical: 30, effects: { wind: 10 } };
  assert.match(explainHour(row, fallDay), /^At the second 1 AM Polaris said \$40, \$10 above a typical 1 AM,/);
});

test('a miss says how far, and which way', () => {
  assert.equal(describeMiss(51.24, 57.89), '$6.65 too low');
  assert.equal(describeMiss(6860.02, 2001.65), '$4,858.37 too high');
  assert.equal(describeMiss(2, -3.5), '$5.50 too high');
  assert.equal(describeMiss(0.3, 0.1), '$0.20 too high'); // not 0.19999999999999998
  assert.equal(describeMiss(20, 20), 'Exactly right');
  assert.equal(describeMiss(null, 20), 'No forecast');
  assert.equal(describeMiss(20, null), 'Not known');
});

// --- One day ---

const ZONE = 'LZ_WEST';
const makeForecasts = (hours, forecast, yesterday = forecast) => ({
  hours,
  zones: {
    [ZONE]: {
      forecast,
      low: forecast.map((price) => price - 5),
      high: forecast.map((price) => price + 7),
      yesterday,
      typical: forecast,
      effects: Object.fromEntries(GROUPS.map((group) => [group, hours.map(() => 0)])),
    },
  },
});

test('the two files are lined up by hour, and whatever is missing is null', () => {
  const codes = makeDay('2026-05-01', [[0, 5], [1, 5], [2, 5]]);
  const nextDay = '2026-05-02T00-05';
  const forecasts = makeForecasts([codes[0], codes[2], nextDay], [10, 30, 99], [11, null, 99]);
  const prices = { hours: [...codes, nextDay], real: { [ZONE]: [12, 22, 32, 99] } };

  const rows = readDay('2026-05-01', ZONE, forecasts, prices);
  assert.deepEqual(rows.map((row) => row.code), codes);
  assert.deepEqual(rows.map((row) => row.forecast), [10, null, 30]);
  assert.deepEqual(rows.map((row) => row.low), [5, null, 25]);
  assert.deepEqual(rows.map((row) => row.high), [17, null, 37]);
  assert.deepEqual(rows.map((row) => row.real), [12, 22, 32]);
  assert.deepEqual(rows.map((row) => row.yesterday), [11, null, null]);

  // Tomorrow has a forecast but no real prices, and its month may have no file.
  assert.deepEqual(readDay('2026-05-01', ZONE, forecasts, null).map((row) => row.real), [null, null]);
  assert.deepEqual(readDay('2026-05-01', ZONE, null, prices).map((row) => row.forecast), [null, null, null]);
  assert.deepEqual(readDay('2026-05-01', ZONE, null, prices).map((row) => row.low), [null, null, null]);
  assert.deepEqual(readDay('2026-05-03', ZONE, forecasts, prices), []);
});

test('the two repeated hours in fall stay in order', () => {
  const rows = readDay('2026-11-01', ZONE, null, { hours: fallDay, real: { [ZONE]: fallDay.map((_, i) => i) } });
  assert.deepEqual(rows.map((row) => row.real), fallDay.map((_, i) => i));
});

test('both averages use only the hours that all three prices share', () => {
  const rows = [
    { real: 10, forecast: 14, yesterday: 13 }, // off by 4 and by 3
    { real: 20, forecast: 18, yesterday: 29 }, // off by 2 and by 9
    { real: 500, forecast: null, yesterday: 0 },
    { real: 500, forecast: 0, yesterday: null },
    { real: null, forecast: 0, yesterday: 0 },
  ];
  assert.deepEqual(averageMisses(rows), { hours: 2, polaris: 3, yesterday: 6 });
  assert.equal(averageMisses(rows.slice(2)), null);
});

test("a day's result says better or worse, and matches the numbers on the screen", () => {
  const { words, verdict, color } = describeDay({ polaris: 4.1, yesterday: 6.9 });
  assert.equal(words, "It missed by $4.10 on average that day. Yesterday's price would have missed by $6.90, so Polaris did");
  assert.deepEqual([verdict, color], ['better', 'up']);
  assert.deepEqual(Object.values(describeDay({ polaris: 7, yesterday: 6.9 })).slice(1), ['worse', 'down']);
  // $4.104 and $4.096 both show as $4.10, so neither can be called better.
  assert.equal(describeDay({ polaris: 4.104, yesterday: 4.096 }).verdict, 'a tie');
});

test('a replay and a live forecast can never be mixed up', () => {
  assert.deepEqual(describeMode('2026-03-01', { mode: 'replay', issued_at: null }), {
    label: 'Replay.',
    words: 'Polaris made this forecast later, using only what was known by 10 AM on Saturday, February 28.',
  });
  assert.deepEqual(describeMode('2026-12-25', { mode: 'live', issued_at: '2026-12-24T06:04:31-06:00' }), {
    label: 'Live.',
    words: 'Polaris wrote this down at 6:04 AM on Thursday, December 24, before the 10 AM auction set the real prices.',
  });
  // After 10 AM, the next open day is the day after tomorrow.
  assert.match(
    describeMode('2026-12-26', { mode: 'live', issued_at: '2026-12-24T12:30:00-06:00' }).words,
    /at 12:30 PM on Thursday, December 24, before .* closed at 10 AM on Friday, December 25\.$/,
  );
  assert.equal(describeMode('2026-12-26', undefined).label, 'No forecast.');
});

test('a missed day says it was missed, and that it stays that way', () => {
  assert.deepEqual(describeMode('2026-01-01', undefined, true), {
    label: 'Missed.',
    words: 'No forecast was published before 10 AM on Wednesday, December 31. A missed day is never filled in later.',
  });
});

test('a day with no real prices yet says when they are due', () => {
  assert.equal(
    describeWait('2026-12-25'),
    "The real prices aren't in yet. ERCOT, the Texas grid operator, posts them by about 1:30 PM on Thursday, December 24.",
  );
  assert.equal(
    describeWait('2026-01-01', true),
    'ERCOT, the Texas grid operator, is late with the real prices. They were due by about 1:30 PM on Wednesday, December 31.',
  );
});

test('gaps and odd days are explained', () => {
  const full = (codes, change = {}) => codes.map((code) => ({ code, forecast: 1, real: 1, ...change }));
  const never = () => null;
  assert.equal(describeGaps(full(makeDay('2026-05-01', HOURS.map((hour) => [hour, 5]))), never), '');
  assert.match(describeGaps(full(springDay), never), /this day has 23 hours\.$/);
  assert.match(describeGaps(full(fallDay), never), /1 AM happens twice and this day has 25 hours\.$/);

  const dayAfter = full(makeDay('2026-03-09', HOURS.map((hour) => [hour, 5])));
  dayAfter[2].forecast = null;
  const priceHours = [...springDay, ...dayAfter.map((row) => row.code)];
  assert.equal(
    describeGaps(dayAfter, (code) => dayThatSkipped(code, priceHours)),
    "There's no forecast at 2 AM, because the clocks skipped that hour on March 8 and Polaris needs its price.",
  );
  assert.match(describeGaps(dayAfter, never), /because something Polaris needs was missing\.$/); // don't guess why

  dayAfter[5].real = null;
  assert.match(describeGaps(dayAfter, never), /There's no real price at 5 AM\.$/);
  // A whole day without prices, or without forecasts, is explained elsewhere.
  assert.equal(describeGaps(full(springDay.concat('2026-03-08T02-05'), { real: null, forecast: null }), never), '');
});

test('days are counted on the calendar', () => {
  assert.equal(addDays('2026-02-28', 1), '2026-03-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2026-01-01', -1), '2025-12-31');
});

// --- The record ---

test('a score is compared with the better of the two simple guesses', () => {
  assert.equal(
    describeScore({ bot: 11.86, yesterday: 15.42, last_week: 22.02 }),
    "Polaris came closest. Its misses were 23% smaller than with yesterday's price.",
  );
  assert.equal(
    describeScore({ bot: 125.02, yesterday: 140.9, last_week: 137.67 }),
    "Polaris came closest. Its misses were 9% smaller than with last week's price.",
  );
  assert.match(describeScore({ bot: 11, yesterday: 10, last_week: 12 }), /wasn't the closest.* 10% bigger than with yesterday/);
  assert.match(describeScore({ bot: 10, yesterday: 10, last_week: 12 }), /about as well as yesterday/);
});

test('the live record is never described as part of the replays', () => {
  const live = { days: ['2026-12-25'], missed: [], scores: null };
  assert.equal(describeLive({ days: [], missed: [], scores: null }), '');
  assert.match(describeLive(live), /1 live forecast\. It gets a separate grade once the real prices are out\.$/);
  assert.match(describeLive({ ...live, scores: { hours: 192 } }), /graded on 192 prices so far\.$/);
});

test('a skipped day is owned up to', () => {
  const say = (missed) => describeLive({ days: ['2026-12-25'], missed, scores: { hours: 192 } });
  assert.match(say(['2026-12-26']), / No forecast was written down in time for December 26\.$/);
  assert.match(say(['2026-12-26', '2026-12-28']), / in time for December 26 or December 28\.$/);
  assert.match(say(['2026-12-26', '2026-12-28', '2026-12-29']), / in time for 3 days, most recently December 29\.$/);
});

test('how the test avoids the future takes under 80 words', () => {
  const words = NO_PEEKING.split(/\s+/);
  assert.ok(words.length < 80, `it takes ${words.length} words`);
  assert.match(TEST_LIMIT, /at least three other versions were also scored on this year, and one that was adjusted to it did better\. So the test isn't perfectly fresh/);
});

test('calm and extreme days are explained, and how many there were', () => {
  const { calm, extreme } = describeSplit({ calm: { zone_days: 2990 }, extreme: { zone_days: 10 }, spike: { mark: 100 } });
  assert.equal(calm, "Days when no hour cost more than $100 in that zone. That's 2,990 of 3,000, counting each zone's days on their own.");
  assert.equal(extreme, "Days when some hour cost more than $100 in that zone. That's 10 of 3,000. Nobody knows beforehand which days those will be.");
});

test('the losses are counted as plainly as the wins', () => {
  const test = { won: { days: 100, yesterday: 70, last_week: 95 }, storm: { first: '2025-12-30', last: '2026-01-02', share: 0.254 }, middle_day_miss: 4.5 };
  assert.deepEqual(describeLosses(test), [
    "On 30 of the 100 days, yesterday's price was closer than Polaris. Last week's price was closer on 5.",
    'Add up every miss of the year, and 25% comes from the 4 days of one storm, December 30 to January 2, 2026. ' +
      'On half of all days, it missed by less than $4.50 on average.',
  ]);
});

test('a zone or a bad day where a simple guess did better is counted', () => {
  const zone = (bot) => ({ bot, yesterday: 12, last_week: 15 });
  assert.match(describeZones({ A: zone(10), B: zone(11.99) }), /Polaris came closest in all 2 zones\.$/);
  assert.match(describeZones({ A: zone(10), B: zone(12), C: zone(14) }), /Polaris came closest in 1 of the 3 zones\.$/); // a tie isn't a win
  const day = (miss) => ({ day_miss: miss, yesterday: 12, last_week: 15 });
  assert.match(describeWorstDays([day(11), day(13), day(20)]), / On 2 of them, a simple guess did better\.$/);
  assert.match(describeWorstDays([day(11), day(12)]), / No simple guess did better on any of them\.$/);
});

test('a worst miss says what it said and what happened', () => {
  const worst = { hour: '2026-01-26T07-06', forecast: 6860.02, real: 2001.65 };
  assert.equal(describeWorst(worst, 'LCRA'), 'At 7 AM in the LCRA zone, it said $6,860. The real price was $2,002.');
});

// The real live record only starts on December 25, 2026, so these live days are made up.
test('the live record counts its missed days right next to the graded ones', () => {
  const some = (count, status) => Array.from({ length: count }, () => ({ status }));
  assert.match(LIVE_MEANS, /^None of this is a replay\. .*it's never filled in later\.$/);
  assert.deepEqual(listCounts([]), [[0, 'days graded'], [0, 'days missed']]);
  assert.deepEqual(listCounts(some(1, 'missed')), [[0, 'days graded'], [1, 'day missed']]);
  assert.deepEqual(
    listCounts([...some(1, 'graded'), ...some(2, 'missed'), ...some(1, 'waiting')]),
    [[1, 'day graded'], [2, 'days missed'], [1, 'day waiting']],
  );
  assert.deepEqual(listCounts([...some(12, 'graded'), ...some(1, 'pending'), ...some(1, 'waiting')]).at(-1), [2, 'days waiting']);
});

test('every live day starts with a word for how it went, a bad one just like a good one', () => {
  const day = (status, more) => describeEntry({ day: '2026-01-01', status, average: 24.1, ...more });
  assert.equal(day('graded', { bot: 5, yesterday: 6, last_week: 7 }), '<strong class="up">Better</strong> than both.');
  assert.equal(day('graded', { bot: 8, yesterday: 6, last_week: 7 }), '<strong class="down">Worse</strong> than both.');
  assert.equal(
    day('graded', { bot: 6.5, yesterday: 6, last_week: 7 }),
    '<strong class="down">Worse</strong> than yesterday\'s price, <strong class="up">better</strong> than last week\'s.',
  );
  assert.equal(day('missed'), '<strong class="down">Missed.</strong> No forecast was published before 10 AM the day before.');
  assert.equal(day('waiting'), '<strong>Waiting.</strong> It said $24.10 on average. The real prices are due by about 1:30 PM on December 31.');
  assert.equal(day('pending'), '<strong>Pending.</strong> It said $24.10 on average. ERCOT is late with the real prices, so its grade has to wait.');
});

// --- Every sentence, against every number the site has ---

const DATA = new URL('../site/data/', import.meta.url);
const files = existsSync(DATA) ? readdirSync(DATA).filter((name) => /^bot-\d{4}-\d{2}\.json$/.test(name)) : [];
const load = (name) => JSON.parse(readFileSync(new URL(name, DATA)));
const missingData = files.length === 0 && 'site/data is empty. Run export_site_data.py first.';

const NAMES = {
  'recent prices': 'recent prices',
  'the temperature forecast': 'temperature',
  'the sunshine forecast': 'sunshine',
  'the wind forecast': 'wind',
  'the day of the week': 'day of the week',
  'the time of year': 'time of year',
};

// Read an amount like "$6,860", "+$6" or "−$0.60" back into dollars.
const toDollars = (text) => Number(text.replace(/[$,+]/g, '').replace('−', '-'));
const isClose = (text, dollars) => Math.abs(toDollars(text) - dollars) <= (text.includes('.') ? 0.0051 : 0.5001);

// Read a sentence back, and return what's wrong with it, or nothing. This starts
// from the words, and shares no code with the function that wrote them.
function findLie(sentence, { forecast, typical, effects }) {
  const parts = sentence.match(
    /^At (?:the (?:first|second) )?(\d+ [AP]M|noon|midnight) Polaris said (−?\$[\d,.]+), (?:(\$[\d,.]+) (above|below)|close to) a typical (\d+ [AP]M|noon|midnight), (.*)\.$/,
  );
  if (!parts) return 'it has an unknown shape';
  const [, hour, said, gapText, side, typicalHour, because] = parts;
  if (hour !== typicalHour) return 'it compares two different hours';
  if (!isClose(said, forecast)) return 'the forecast is wrong';

  const gap = forecast - typical;
  const named = [...because.matchAll(/(recent prices|the [a-z ]+?) (?:(pulled|pushed) it (?:down|up) )?\(([+−]\$[\d,.]+)\)/g)].map(
    ([, name, verb, amount]) => ({ dollars: effects[NAMES[name]], amount, verb }),
  );
  for (const { dollars, amount } of named) {
    if (dollars === undefined) return 'it names an unknown reason';
    if (!isClose(amount, dollars) || amount.startsWith('+') !== dollars > 0) return `${amount} should be ${dollars}`;
  }

  const all = Object.values(effects);
  const small = Math.max(1, typical / 20);
  if (!side) {
    if (Math.abs(gap) > small + 0.005) return `it isn't close to typical, it's ${gap} away`;
    if (because.includes('nothing pushed it far')) {
      return all.some((dollars) => Math.abs(dollars) > small + 0.05) && 'something did push it far';
    }
    if (!because.includes('canceled out') || named.length !== 2) return 'it gives no reason';
    if (named[0].dollars !== Math.max(...all)) return "that isn't what pushed up the most";
    return named[1].dollars !== Math.min(...all) && "that isn't what pulled down the most";
  }

  if (!isClose(gapText, Math.abs(gap)) || (side === 'above') !== gap > 0) return `it's ${gap} away from typical`;
  if (!because.startsWith('mostly because of ')) return 'it gives no reason';
  const agreeing = named.filter((reason) => !reason.verb);
  const opposing = named.filter((reason) => reason.verb);
  if (agreeing.length > 3 || opposing.length > 1) return 'it names too many reasons to read';
  if (agreeing.length === 0 || agreeing.some(({ dollars }) => dollars > 0 !== gap > 0)) return 'a reason points the wrong way';
  const sizes = agreeing.map(({ dollars }) => Math.abs(dollars));
  const sameWay = all.filter((dollars) => dollars * gap > 0).map(Math.abs).sort((a, b) => b - a);
  if (sizes.some((amount, i) => amount !== sameWay[i])) return 'it skips a bigger reason';
  const total = (numbers) => numbers.reduce((so_far, number) => so_far + number, 0);
  if (total(sizes) < total(sameWay) / 2 - 0.01) return "the reasons it names aren't most of it";

  const strongest = Math.max(0, ...all.filter((dollars) => dollars * gap < 0).map(Math.abs));
  if (opposing.some(({ dollars, verb }) => dollars * gap > 0 || (verb === 'pulled') !== dollars < 0)) return 'it opposes nothing';
  if (opposing.length && Math.abs(opposing[0].dollars) !== strongest) return 'it skips a stronger opposing reason';
  return !opposing.length && strongest > Math.max(small, sizes[0] / 2) && "it hides what pulled the other way";
}

test('the checker itself notices lies', () => {
  const row = { forecast: 41, typical: 32, effects: { 'recent prices': 6, temperature: 4, sunshine: 0, wind: -1, 'day of the week': 0, 'time of year': 0 } };
  const truth = 'At 7 AM Polaris said $41, $9 above a typical 7 AM, mostly because of recent prices (+$6) and the temperature forecast (+$4).';
  assert.equal(Boolean(findLie(truth, row)), false);
  for (const [from, to] of [
    ['$41', '$42'], ['above', 'below'], ['$9', '$8'], ['+$6', '−$6'], ['+$6', '+$7'], ['recent prices', 'the wind forecast'],
    ['recent prices (+$6) and ', ''], ['typical 7 AM', 'typical 8 AM'], ['$9 above', 'close to'],
  ]) {
    assert.ok(findLie(truth.replace(from, to), row), `"${from}" changed to "${to}" went unnoticed`);
  }
});

test('no sentence contradicts its numbers, for any forecast on the site', { skip: missingData }, () => {
  let checked = 0;
  for (const name of files) {
    const month = load(name);
    const days = Map.groupBy(month.hours, (code) => code.slice(0, 10));
    for (const zone of Object.keys(month.zones)) {
      for (const [day, codes] of days) {
        for (const row of readDay(day, zone, month, null)) {
          if (row.forecast === null) continue;
          const sentence = explainHour(row, codes);
          const lie = findLie(sentence, row);
          assert.ok(!lie, `${zone} ${row.code}: ${lie}\n${sentence}\n${JSON.stringify(row)}`);
          assert.doesNotMatch(sentence, /NaN|undefined|null|\$0[^.]/);
          checked++;
        }
      }
    }
  }
  assert.ok(checked > 70000, `only ${checked} forecasts were checked`);
});

test('what the page says about the record is true', { skip: missingData }, () => {
  const { test: graded, live } = load('bot.json');
  const { all, normal, expensive } = graded.scores;
  assert.equal(all.hours, normal.hours + expensive.hours);
  // The page calls expensive hours hard for everyone. Each average miss there is
  // several times any average miss in normal hours.
  const misses = ({ bot, yesterday, last_week }) => [bot, yesterday, last_week];
  assert.ok(Math.min(...misses(expensive)) > 5 * Math.max(...misses(normal)));
  for (const score of [all, normal, expensive]) {
    assert.match(describeScore(score), /^Polaris came closest/);
    assert.equal(score.bot, Math.min(...misses(score)));
  }
  const zoneHours = Object.values(graded.zones).map((zone) => zone.hours);
  assert.equal(zoneHours.reduce((total, hours) => total + hours), all.hours);
  assert.match(describeTest(graded), /replays, not live forecasts/);
  assert.equal(describeLive(live) === '', live.days.length === 0);
});

// This starts from the real prices and the forecasts, and looks both simple guesses up itself.
test('recounting the 12-month test gives every number on the page', { skip: missingData }, () => {
  const { test: shown } = load('bot.json');
  const months = readdirSync(DATA).filter((name) => /^\d{4}-\d{2}\.json$/.test(name) && name >= '2025-12').map(load);
  const hourOf = (code) => code.slice(0, 13);
  const real = {}; // by zone, and then by the hour on the clock. In fall 1 AM comes twice, and a look back uses the first.
  for (const month of months) {
    for (const [zone, prices] of Object.entries(month.real)) {
      real[zone] ??= new Map();
      month.hours.forEach((code, i) => real[zone].has(hourOf(code)) || real[zone].set(hourOf(code), prices[i]));
    }
  }

  const rows = [];
  for (const name of files) {
    const [month, prices] = [load(name), load(name.replace('bot-', ''))];
    month.hours.forEach((code, i) => {
      const day = code.slice(0, 10);
      if (day < shown.first || day > shown.last) return;
      const at = prices.hours.indexOf(code);
      for (const [zone, { forecast }] of Object.entries(month.zones)) {
        const price = prices.real[zone][at];
        const back = (days) => real[zone].get(`${addDays(day, -days)}${code.slice(10, 13)}`);
        const said = [forecast[i], back(1), back(7)];
        if ([price, ...said].some((one) => one === null || one === undefined)) continue;
        const [bot, yesterday, last_week] = said.map((one) => Math.abs(one - price));
        rows.push({ day, zone, code, price, forecast: forecast[i], bot, yesterday, last_week });
      }
    });
  }

  const GUESSES = ['bot', 'yesterday', 'last_week'];
  const total = (list) => list.reduce((sum, one) => sum + one, 0);
  const average = (list) => Object.fromEntries(GUESSES.map((guess) => [guess, total(list.map((row) => row[guess])) / list.length]));
  const near = (counted, claimed, room, what) => assert.ok(Math.abs(counted - claimed) <= room, `${what}: counted ${counted}, but the page says ${claimed}`);
  const same = (list, claimed, what) => {
    assert.equal(list.length, claimed.hours, what);
    for (const [guess, miss] of Object.entries(average(list))) near(miss, claimed[guess], 0.0051, `${what}, ${guess}`);
  };

  same(rows, shown.scores.all, 'all hours');
  near(total(rows.map(({ price }) => price)) / rows.length, shown.average_price, 0.0051, 'the average price');
  const byZone = Object.groupBy(rows, ({ zone }) => zone);
  assert.deepEqual(Object.keys(byZone).toSorted(), Object.keys(shown.zones).toSorted());
  for (const [zone, list] of Object.entries(byZone)) same(list, shown.zones[zone], zone);

  // Calm and extreme days
  const zoneDays = Object.values(Object.groupBy(rows, ({ day, zone }) => `${day} ${zone}`));
  const [extreme, calm] = [true, false].map((wanted) => zoneDays.filter((list) => list.some(({ price }) => price > shown.spike.mark) === wanted));
  assert.deepEqual([extreme.length, calm.length], [shown.extreme.zone_days, shown.calm.zone_days]);
  same(extreme.flat(), shown.extreme, 'extreme days');
  same(calm.flat(), shown.calm, 'calm days');

  // Days won and lost, the storm, and the middle day
  const days = Object.entries(Object.groupBy(rows, ({ day }) => day)).map(([day, list]) => ({ day, list, ...average(list) }));
  assert.equal(days.length, shown.won.days);
  for (const guess of ['yesterday', 'last_week']) {
    assert.equal(days.filter((day) => day.bot < day[guess]).length, shown.won[guess], guess);
    assert.equal(days.filter((day) => day.bot === day[guess]).length, 0); // so every other day was a loss
  }
  const { first, last, share } = shown.storm;
  const inStorm = rows.filter(({ day }) => first <= day && day <= last);
  near(total(inStorm.map(({ bot }) => bot)) / total(rows.map(({ bot }) => bot)), share, 0.001, 'the share of the storm');
  const sorted = days.map(({ bot }) => bot).toSorted((a, b) => a - b);
  near(sorted[(days.length - 1) / 2], shown.middle_day_miss, 0.0051, 'the middle day');

  // The worst days, worst first
  const worst = days.toSorted((a, b) => b.bot - a.bot).slice(0, shown.worst.length);
  assert.equal(worst.length, 10);
  worst.forEach((day, i) => {
    const { hour, zone, forecast, real: price, day_miss: bot, yesterday, last_week } = shown.worst[i];
    assert.equal(day.day, hour.slice(0, 10));
    for (const [guess, miss] of Object.entries({ bot, yesterday, last_week })) near(day[guess], miss, 0.0051, `${day.day}, ${guess}`);
    const furthest = day.list.reduce((most, row) => (row.bot > most.bot ? row : most));
    assert.deepEqual([furthest.code, furthest.zone, furthest.forecast, furthest.price], [hour, zone, forecast, price]);
  });
});

test('the page counts the prices that landed inside, and gets the shares it claims', { skip: missingData }, () => {
  const { range, scores, first, last } = load('bot.json').test;
  const months = {};
  for (const name of files) {
    const month = load(name);
    const prices = load(name.replace('bot-', ''));
    for (const day of Object.keys(month.days).filter((one) => one >= first && one <= last)) {
      for (const zone of Object.keys(month.zones)) {
        const sentence = describeInside(readDay(day, zone, month, prices), range.promised, month.days[day]);
        const [, inside, graded] = sentence.match(/^The real price should land .* 8 times out of 10\. This day, it did (\d+) times out of (\d+)\.$/);
        const total = (months[day.slice(0, 7)] ??= { inside: 0, graded: 0 });
        total.inside += Number(inside);
        total.graded += Number(graded);
      }
    }
  }
  const close = (counts, claimed, what) => {
    const share = counts.inside / counts.graded;
    assert.ok(Math.abs(share - claimed) < 0.001, `${what}: counted ${share}, but the page says ${claimed}`);
  };
  assert.deepEqual(Object.keys(months), Object.keys(range.months));
  for (const [name, counts] of Object.entries(months)) close(counts, range.months[name].held, name);
  const add = (key) => Object.values(months).reduce((total, counts) => total + counts[key], 0);
  assert.equal(add('graded'), scores.all.hours); // every graded price, and no others
  close({ inside: add('inside'), graded: add('graded') }, range.all.held, 'the whole test');
  // The page says a range around yesterday's price has to be wider to do as well.
  assert.ok(range.yesterday.typical_width > range.all.typical_width);
});

test('the chance of a spike says what Polaris said, and what came', () => {
  const start = 'Polaris put the chance of a price above $100 at';
  const say = (chance, prices, times = {}) => describeSpike(prices.map((real) => ({ real })), { chance, ...times }, 100);
  assert.equal(say(0.12, [30, 99.99, 100]), `${start} 12%, and there was none.`); // $100 itself isn't above $100
  assert.equal(say(0.64, [30, 100.01, -5]), `${start} 64%, and 1 hour went above it.`);
  assert.equal(say(0.931, [300, 120, 40]), `${start} 93%, and 2 hours went above it.`);
  assert.equal(say(0.01, [null, null]), `${start} 1%.`); // the prices aren't out yet
  assert.equal(say(0.5, [300, null]), `${start} 50%.`); // or not all of them
  assert.equal(say(undefined, [30]), ''); // a live day whose chance wasn't written down in time
  const live = { forecastIssuedAt: '2026-12-24T06:02:49-06:00' };
  assert.equal(say(0.01, [null], { ...live, issuedAt: '2026-12-24T06:02:58-06:00' }), `${start} 1%.`);
  assert.equal(say(0.01, [null], { ...live, issuedAt: '2026-12-24T08:12:00-06:00' }), `At 8:12 AM on Thursday, December 24, ${start} 1%.`);
});

test('the chances are summed up by the row that did worst, and by the better rival', () => {
  const groups = [{ said: 0.1, happened: 0.083 }, { said: 0.663, happened: 0.69 }];
  assert.match(describeSpikes({ groups }), /They're never more than 3 points apart\.$/);
  const brier = { bot: 0.062, yesterday: 0.087, how_often: 0.103 };
  assert.match(describeBrier({ brier }), /Polaris scored 0\.062, and going by the day before scored 0\.087\.$/);
  assert.match(describeBrier({ brier: { ...brier, how_often: 0.07 } }), /going by how often it happens scored 0\.070\.$/);
});

test('counting the spikes in the price files gives the same record as the page', { skip: missingData }, () => {
  const { spike, first, last } = load('bot.json').test;
  const edges = [0.05, 0.2, 0.4, 0.6, 0.8, 1];
  const groups = edges.map(() => ({ days: 0, said: 0, happened: 0 }));
  let squared = 0;
  for (const name of files) {
    const month = load(name);
    const prices = load(name.replace('bot-', ''));
    for (const [day, about] of Object.entries(month.days).filter(([one]) => one >= first && one <= last)) {
      for (const [zone, chance] of Object.entries(about.chances)) {
        const above = prices.real[zone].filter((price, i) => prices.hours[i].startsWith(day) && price > spike.mark).length;
        const group = groups[edges.findIndex((edge) => chance <= edge)];
        group.days += 1;
        group.said += chance;
        group.happened += above > 0;
        squared += (chance - (above > 0)) ** 2;
        const sentence = describeSpike(readDay(day, zone, month, prices), { chance }, spike.mark);
        const [, count = '0'] = sentence.match(/ and (\d+) hours? went above it\.$/) ?? [];
        assert.equal(Number(count), above, `${zone} ${day}: ${sentence}`);
      }
    }
  }
  const total = groups.reduce((sum, { days }) => sum + days, 0);
  assert.equal(total, spike.days);
  assert.ok(Math.abs(squared / total - spike.brier.bot) < 0.001, `counted ${squared / total}, but the page says ${spike.brier.bot}`);
  groups.forEach(({ days, said, happened }, i) => {
    assert.equal(days, spike.groups[i].days);
    assert.ok(Math.abs(said / days - spike.groups[i].said) < 0.001 && Math.abs(happened / days - spike.groups[i].happened) < 0.001);
  });
});

test('the gap between West Texas and Houston is told as more or less, never with a minus sign', () => {
  assert.equal(describeGapHour('2 PM', -8.42, -8.97), 'At 2 PM, West Texas usually paid $8.42 less than Houston. Polaris usually said $8.97 less.');
  assert.equal(describeGapHour('8 AM', 0.29, -0.67), 'At 8 AM, West Texas usually paid $0.29 more than Houston. Polaris usually said $0.67 less.');
  const record = describeGapRecord({ small: 2, miss: { bot: 7.11, yesterday: 11.72 }, right_side: { bot: 0.908, yesterday: 0.781 } });
  assert.match(record, /it missed by \$7\.11 on average, and going by the day before missed by \$11\.72\./);
  assert.match(record, /When the gap was \$2 or more, Polaris got the cheaper side right 91% of the time, against 78%\.$/);
});

test('working out the gap from the price files gives the same numbers as the page', { skip: missingData }, () => {
  const { gap, first, last } = load('bot.json').test;
  const [west, houston] = ['LZ_WEST', 'LZ_HOUSTON'];
  const real = Array.from({ length: 24 }, () => []); // every gap at each hour of the day
  const paid = { west: [], houston: [] };
  let [missed, big, right] = [0, 0, 0];
  for (const name of files) {
    const month = load(name);
    const prices = load(name.replace('bot-', ''));
    prices.hours.forEach((code, i) => {
      const day = code.slice(0, 10);
      if (day < first || day > last) return;
      paid.west.push(prices.real[west][i]);
      paid.houston.push(prices.real[houston][i]);
      const at = month.hours.indexOf(code);
      if (at === -1) return; // Polaris has no forecast for the spring hours with nothing to look back at
      const now = prices.real[west][i] - prices.real[houston][i];
      const before = month.zones[west].yesterday[at] - month.zones[houston].yesterday[at];
      real[Number(code.slice(11, 13))].push(now);
      missed += Math.abs(now - before);
      if (Math.abs(now) < gap.small) return;
      big += 1;
      right += now > 0 === before > 0;
    });
  }
  const total = (list) => list.reduce((sum, one) => sum + one, 0);
  const near = (counted, shown, room, what) => assert.ok(Math.abs(counted - shown) <= room, `${what}: counted ${counted}, but the page says ${shown}`);
  const hours = total(real.map((list) => list.length));
  assert.equal(hours, gap.hours);
  near(total(paid.west) / paid.west.length, gap.average.west, 0.0051, 'West Texas on average');
  near(total(paid.houston) / paid.houston.length, gap.average.houston, 0.0051, 'Houston on average');
  near(missed / hours, gap.miss.yesterday, 0.0051, 'the miss of the day before');
  near(right / big, gap.right_side.yesterday, 0.001, 'the side the day before names');
  real.forEach((list, hour) => {
    const sorted = list.toSorted((a, b) => a - b);
    const [low, high] = [sorted[Math.floor((sorted.length - 1) / 2)], sorted[Math.ceil((sorted.length - 1) / 2)]];
    near((low + high) / 2, gap.real[hour], 0.0051, `the middle gap at ${hour}:00`);
  });
  // The page says the two are almost the same on average, that West Texas is cheaper in the
  // middle of the day, and that it costs more at night.
  assert.match(describeGapAverages(gap), /paid almost the same on average: \$\d+\.\d\d in West Texas and \$\d+\.\d\d in Houston\./);
  assert.ok(Math.abs(gap.average.west - gap.average.houston) < 1);
  assert.ok(gap.real.slice(9, 17).every((dollars) => dollars < 0));
  assert.ok([...gap.real.slice(0, 7), ...gap.real.slice(19)].every((dollars) => dollars > 0));
});

test('every blank forecast in March is explained by the clocks', { skip: missingData }, () => {
  const forecasts = load('bot-2026-03.json');
  const prices = load('2026-03.json');
  const explained = [];
  for (const day of new Set(prices.hours.map((code) => code.slice(0, 10)))) {
    const rows = readDay(day, 'LZ_NORTH', forecasts, prices);
    const note = describeGaps(rows, (code) => dayThatSkipped(code, prices.hours));
    if (note.includes('no forecast')) {
      assert.match(note, /at 2 AM, because the clocks skipped that hour on March 8/);
      explained.push(day);
    }
  }
  assert.deepEqual(explained, ['2026-03-09', '2026-03-10', '2026-03-15']);
});

test('the battery says how far ahead or behind Polaris is', () => {
  const made = { perfect: 40000, bot: 30000, yesterday: 20000, last_week: 25000, typical: 24000 };
  assert.equal(
    describeBattery({ made }),
    'In the simulation, a year of going by Polaris comes to $30,000 before costs, in the average zone. ' +
      "That's 75% of what a perfect forecast comes to, and $5,000 more than the best simple guess.",
  );
  assert.match(describeBattery({ made: { ...made, typical: 31000 } }), /\$1,000 less than the best simple guess/);
  assert.match(describeBatteryRules({ days: 362, hours: 2, kept: 0.85 }), /holds 2 hours of power and loses 15% on the way/);
});

test('the battery names its best and worst zones, and counts where Polaris won', () => {
  const zone = (bot, guess) => ({ perfect: 9000, bot, yesterday: guess, last_week: 100, typical: 200 });
  const zones = { A: zone(3000, 2000), B: zone(5000, 4000), C: zone(1000, 900) };
  const nameOf = (id) => `Zone ${id}`;
  assert.equal(
    describeBatteryZones({ zones }, nameOf),
    'The best zone for it was Zone B, at $5,000, and the worst was Zone C, at $1,000. Polaris beat every simple guess in all 3 zones.',
  );
  assert.match(describeBatteryZones({ zones: { ...zones, C: zone(1000, 1000) } }, nameOf), /in 2 of the 3 zones\.$/);
});

// --- The likely range ---

test('a likely range is in whole dollars, or in cents when it is narrow', () => {
  assert.equal(describeRange({ low: 25.86, high: 38.4 }), '$26 to $38');
  assert.equal(describeRange({ low: -11.33, high: 5.52 }), '\u2212$11 to $6');
  assert.equal(describeRange({ low: 3201.9, high: 17936.6 }), '$3,202 to $17,937');
  assert.equal(describeRange({ low: 1.1, high: 1.9 }), '$1.10 to $1.90');
  assert.equal(describeRange({ low: null, high: null }), 'None');
});

test('a price on the very end of a range counts as inside', () => {
  const hour = (low, real, high) => ({ low, real, high });
  const rows = [hour(10, 10, 20), hour(10, 20, 20), hour(10, 9.99, 20), hour(10, 20.01, 20), hour(null, 15, null), hour(10, null, 20)];
  const means = 'The real price should land in the shaded range 8 times out of 10.';
  assert.equal(describeInside(rows, 0.8, { mode: 'replay', range_issued_at: null }), `${means} This day, it did 2 times out of 4.`);
  assert.equal(describeInside([hour(10, null, 20)], 0.8), means);
  assert.equal(describeInside([hour(null, 15, null)], 0.8), '');
});

test('a live day says when its range was added, if that was later', () => {
  const rows = [{ low: 10, real: null, high: 20 }];
  const live = { mode: 'live', issued_at: '2026-12-24T06:02:49-06:00' };
  const say = (time) => describeInside(rows, 0.8, { ...live, range_issued_at: time });
  assert.match(say('2026-12-24T06:11:17-06:00'), / 10\. Polaris added the range at 6:11 AM that day\.$/);
  assert.match(say('2026-12-23T23:05:00-06:00'), / Polaris added the range at 11:05 PM on Wednesday, December 23\.$/);
  assert.match(say('2026-12-24T06:02:58-06:00'), /8 times out of 10\.$/);
});

test('the record says how often prices landed inside, and never hides a rival that did better', () => {
  const all = { held: 0.79, typical_width: 16.85 };
  assert.equal(
    describeRanges({ all, yesterday: { held: 0.789, typical_width: 27.57 } }),
    'It landed inside 79% of the time, and a typical range was $17 wide. ' +
      "Around yesterday's price, the same method needs $28 to do as well.",
  );
  assert.match(describeRanges({ all, yesterday: { held: 0.85, typical_width: 27.57 } }), /gives \$28, and the real price lands inside 85% of the time\.$/);
  const months = { '2025-12': { held: 0.86 }, '2026-01': { held: 0.699 }, '2026-02': { held: 0.88 } };
  assert.equal(describeRangeMonths({ months }), 'Its worst month was January 2026, at 70%, and its best was February 2026, at 88%.');
});

test('live ranges are counted apart from the replays', () => {
  const live = { days: ['2026-12-25'], missed: [], scores: { hours: 192 }, range: { held: 150, prices: 192 }, promised: 0.8 };
  assert.match(describeLive(live), /graded on 192 prices so far\. 150 of them \(78%\) landed in its likely ranges, which aim for 80%\.$/);
  assert.match(describeLive({ ...live, range: { held: 150, prices: 190 } }), / 150 of 190 \(79%\) landed in its likely ranges, which aim for 80%\.$/);
  assert.match(describeLive({ ...live, range: null }), /so far\.$/);
});

test('the chart makes room for the range, but never more than for the prices', () => {
  const hour = (forecast, low, high, real = null) => ({ forecast, low, high, real });
  assert.deepEqual(pricesToFit([hour(30, 20, 45), hour(40, 25, 55)]), [0, 55]);
  assert.deepEqual(pricesToFit([hour(30, -10, 45, 60)]), [-10, 60]);
  assert.deepEqual(pricesToFit([hour(100, 50, 900)]), [0, 200]); // cut off at twice the height
  assert.deepEqual(pricesToFit([hour(100, -300, 200)]), [-75, 125]);
  assert.deepEqual(pricesToFit([hour(100, -1.9, 101.9)]), [0, 100]); // only peeks past
  assert.deepEqual(pricesToFit([hour(null, null, null, 50)]), [0, 50]);
  assert.deepEqual(pricesToFit([hour(0, 0, 0)]), [0, 0]);
});
