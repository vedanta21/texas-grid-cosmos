// Checks what Home's first screen says, in every state the live record can be in.
// Run with: node --test "tests/*.mjs"
//
// The real record only starts on December 25, 2026, so every live day in here is made up.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, test } from 'node:test';

import { PAGE } from '../site/home/page.js';
import { describeLatest, describeLiveSoFar, describeTomorrow } from '../site/home/words.js';
import { readRecord } from '../site/js/live.js';

const home = process.env.TZ;
afterEach(() => {
  if (home === undefined) delete process.env.TZ;
  else process.env.TZ = home;
});

// It's Wednesday, May 13, 2026, so tomorrow is Thursday the 14th.
const written = (day, before, status, more) => ({ day, status, issued_at: `${before}T06:04:11-05:00`, average: 24.1, ...more });
const TODAY = written('2026-05-13', '2026-05-12', 'graded', { bot: 7.5, yesterday: 9, last_week: 6 });
const TOMORROW = written('2026-05-14', '2026-05-13', 'waiting');

// Prices that climb by $1 an hour from $10 at midnight, so the highest is $33 at 11 PM.
const newest = (day, more) => ({
  day, hours: Array.from({ length: 24 }, (_, hour) => `${day}T${String(hour).padStart(2, '0')}-05`),
  forecast: Array.from({ length: 24 }, (_, hour) => 10 + hour), real: null, ...more,
});

function record(time, log, { updated = '2026-05-13T06:21:09-05:00', isOld } = {}) {
  return readRecord({ updated, live: { log } }, { moment: Date.parse(time), isOld });
}
const MORNING = '2026-05-13T09:59:59-05:00';
const CLOSED = '2026-05-13T10:00:00-05:00'; // the very moment the auction closes

const OUT = {
  title: 'Tomorrow in Texas: Thursday, May 14',
  numbers: [['$24.10', 'Average forecast'], ['$33.00', 'Highest, at 11 PM']],
  note: 'Written down at 6:04 AM on May 13, Texas time.',
};
const MISSED = {
  title: 'Tomorrow in Texas: Thursday, May 14',
  numbers: [['Missed', 'Forecast']],
  note: 'No forecast was published before 10 AM on May 13, Texas time.',
};
const missed = (day) => ({ day, status: 'missed' });

// --- The first fact: tomorrow's forecast ---

test("tomorrow's forecast is the same news for a visitor in Texas, Tokyo or London", () => {
  for (const zone of ['America/Chicago', 'Asia/Tokyo', 'Europe/London']) {
    process.env.TZ = zone;
    for (const time of ['2026-05-13T06:30:00-05:00', MORNING, CLOSED, '2026-05-13T23:59:59-05:00']) {
      assert.deepEqual(describeTomorrow(record(time, [TODAY, TOMORROW]), newest('2026-05-14')), OUT, `${zone} at ${time}`);
    }
    assert.deepEqual(describeTomorrow(record(CLOSED, [TODAY, missed('2026-05-14')]), newest('2026-05-13')), MISSED, zone);
  }
});

test("before 10 AM, it shows today's forecast and says when tomorrow's is due", () => {
  const soon = "Tomorrow's is due by 10 AM.";
  const today = 'Today in Texas: Wednesday, May 13';
  const real = Array(24).fill(26);
  assert.deepEqual(describeTomorrow(record(MORNING, [TODAY]), newest('2026-05-13', { real })), {
    title: today,
    numbers: [['$24.10', 'Average forecast'], ['$33.00', 'Highest, at 11 PM'], ['$26.00', 'Average real price']],
    note: `Written down at 6:04 AM on May 12, Texas time. ${soon}`,
  });
  // Today can be a missed day, too. The last forecast in the file is then for some day before it.
  assert.deepEqual(describeTomorrow(record(MORNING, [missed('2026-05-13')]), newest('2026-05-12')), {
    title: today, numbers: [['Missed', 'Forecast']], note: `No forecast was published before 10 AM on May 12, Texas time. ${soon}`,
  });
});

test('a missed day says so, and a page that is out of date only says what it knows', () => {
  for (const time of [CLOSED, '2026-05-13T14:00:00-05:00', '2026-05-13T23:59:59-05:00']) {
    assert.deepEqual(describeTomorrow(record(time, [TODAY, missed('2026-05-14')]), newest('2026-05-13')), MISSED, time);
    // The forecast can be out while this page's files are still from before it.
    for (const isOld of [false, true]) {
      assert.deepEqual(describeTomorrow(record(time, [TODAY], { isOld }), newest('2026-05-13')), {
        title: 'Tomorrow in Texas: Thursday, May 14', numbers: [['Not known', 'Forecast']], note: 'No forecast had come in when this page was last updated.',
      });
    }
  }
});

test("tomorrow's real prices show up as soon as they're out, or it says they're late", () => {
  const graded = { ...TOMORROW, status: 'graded', bot: 3, yesterday: 4, last_week: 5 };
  const real = Array.from({ length: 24 }, (_, hour) => 20 + hour);
  assert.deepEqual(describeTomorrow(record('2026-05-13T14:00:00-05:00', [TODAY, graded]), newest('2026-05-14', { real })), {
    ...OUT, numbers: [...OUT.numbers, ['$31.50', 'Average real price']],
  });
  assert.deepEqual(describeTomorrow(record('2026-05-13T15:00:00-05:00', [TODAY, { ...TOMORROW, status: 'pending' }]), newest('2026-05-14')), {
    ...OUT, note: `${OUT.note} The real prices are late.`,
  });
});

test('before the first live forecast, it says there is none yet', () => {
  for (const time of [MORNING, CLOSED]) {
    assert.deepEqual(describeTomorrow(record(time, []), null), {
      title: 'Tomorrow in Texas: Thursday, May 14', numbers: [['None yet', 'Forecast']], note: "Polaris hasn't published a live forecast yet.",
    });
  }
});

test("on New Year's Eve, tomorrow is January 1", () => {
  const day = { day: '2026-01-01', status: 'waiting', issued_at: '2025-12-31T06:04:11-06:00', average: 24.1 };
  const updated = '2025-12-31T06:21:09-06:00';
  const { title, note } = describeTomorrow(record('2025-12-31T22:00:00-06:00', [day], { updated }), newest('2026-01-01'));
  assert.equal(title, 'Tomorrow in Texas: Thursday, January 1');
  assert.equal(note, 'Written down at 6:04 AM on December 31, Texas time.');
  const without = describeTomorrow(record('2025-12-31T10:00:00-06:00', [{ ...day, day: '2025-12-31' }, missed('2026-01-01')], { updated }), newest('2025-12-31'));
  assert.equal(without.note, 'No forecast was published before 10 AM on December 31, Texas time.');
});

test('on the days the clocks change, the dearest hour still has the right name', () => {
  const said = (day, codes, forecast) => {
    const updated = `${day}T06:21:09-06:00`;
    const entry = { day, status: 'graded', issued_at: updated, average: 24.1 };
    return describeTomorrow(record(`${day}T07:00:00-06:00`, [entry], { updated }), { day, hours: codes, forecast, real: null }).numbers[1];
  };
  // In fall, 1 AM comes twice.
  const fall = ['2026-11-01T00-05', '2026-11-01T01-05', '2026-11-01T01-06', '2026-11-01T02-06'];
  assert.deepEqual(said('2026-11-01', fall, [10, 20, 30, 15]), ['$30.00', 'Highest, at the second 1 AM']);
  assert.deepEqual(said('2026-11-01', fall, [10, 30, 20, 15]), ['$30.00', 'Highest, at the first 1 AM']);
  // In the week after the spring change, Polaris can't forecast 2 AM on some days.
  const spring = ['2026-03-09T00-05', '2026-03-09T01-05', '2026-03-09T02-05', '2026-03-09T03-05'];
  assert.deepEqual(said('2026-03-09', spring, [-30, -20, null, -25]), ['\u2212$20.00', 'Highest, at 1 AM']);
});

// --- The second fact: the latest graded day ---

test('the latest graded day is the newest one with a grade, however long ago it was', () => {
  assert.deepEqual(describeLatest(record(MORNING, [TODAY, TOMORROW])), { title: 'Latest graded day, May 13', scores: TODAY });
  const old = { ...TODAY, day: '2026-04-30' };
  assert.deepEqual(describeLatest(record(MORNING, [old, missed('2026-05-01')])), { title: 'Latest graded day, April 30', scores: old });
});

test('the latest graded day can be tomorrow, and then it says so', () => {
  const graded = { ...TOMORROW, status: 'graded', bot: 3, yesterday: 4, last_week: 5 };
  assert.deepEqual(describeLatest(record('2026-05-13T14:00:00-05:00', [TODAY, graded])), {
    title: 'Latest graded day, May 14 (tomorrow)', scores: graded,
  });
  // After midnight in Texas it's just today.
  assert.equal(describeLatest(record('2026-05-14T00:00:00-05:00', [TODAY, graded])).title, 'Latest graded day, May 14');
});

test("without a graded day, it says there's no grade yet", () => {
  for (const log of [[], [TOMORROW], [{ ...TOMORROW, status: 'pending' }]]) {
    assert.deepEqual(describeLatest(record(MORNING, log)), { title: 'No live day has a grade yet', scores: null });
  }
});

// --- The third fact: how much of a live record there is ---

test('the number of live days always shows, however small, and so do the missed ones', () => {
  const some = (count, status) => Array.from({ length: count }, () => ({ status }));
  assert.equal(describeLiveSoFar([]), 'Live so far: 0 days graded, 0 missed.');
  assert.equal(describeLiveSoFar(some(1, 'graded')), 'Live so far: 1 day graded, 0 missed.');
  assert.equal(describeLiveSoFar([...some(1, 'graded'), ...some(2, 'missed'), ...some(1, 'waiting')]), 'Live so far: 1 day graded, 2 missed.');
  assert.equal(describeLiveSoFar([...some(37, 'graded'), ...some(1, 'missed')]), 'Live so far: 37 days graded, 1 missed.');
});

// --- The words that never change ---

test("the page's description starts with its headline", () => {
  const [, headline] = PAGE.match(/<h1>(.*?)<\/h1>/);
  const page = readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');
  assert.ok(page.includes(`<meta name="description" content="${headline}. `), headline);
});

test('the 12-month test is always called a replay, and the way to the record comes first', () => {
  assert.match(PAGE, /12-month test, a replay of past days/);
  const buttons = [...PAGE.matchAll(/href="([^"]+)"/g)].map(([, link]) => link);
  assert.deepEqual(buttons.slice(0, 2), ['#/bot', '#/play/desk']);
});
