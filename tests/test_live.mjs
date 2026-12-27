// Checks what day it is in Texas, and what the live record says about it, wherever the visitor is.
// Run with: node --test "tests/*.mjs"
//
// The real record only starts on December 25, 2026, so every live day in here is made up.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { compare, countDays, describeUpdate, readRecord, texasTime, verdictHtml } from '../site/js/live.js';

// A visitor's computer can be set to any time zone.
const home = process.env.TZ;
const VISITORS = { 'America/Chicago': 9, 'Asia/Tokyo': 0, 'Europe/London': 15 }; // and the hour there at 9 AM in Texas
afterEach(() => {
  if (home === undefined) delete process.env.TZ;
  else process.env.TZ = home;
});

const MADE = '2026-05-13T06:21:09-05:00'; // when the files were made, unless a test says so
const waiting = (day) => ({ day, status: 'waiting' });
const missed = (day) => ({ day, status: 'missed' });
const read = (time, log, { updated = MADE, isOld } = {}) => readRecord({ updated, live: { log } }, { moment: Date.parse(time), isOld });

test('it reads a Texas clock, whatever time zone the visitor is in', () => {
  for (const [zone, hour] of Object.entries(VISITORS)) {
    process.env.TZ = zone;
    assert.equal(new Date('2026-01-14T09:30:00-06:00').getHours(), hour, `this computer isn't set to ${zone}`);
    const at = (time) => Object.values(texasTime(Date.parse(time)));
    assert.deepEqual(at('2026-01-14T09:59:59-06:00'), ['2026-01-14', 9]);
    assert.deepEqual(at('2026-01-14T10:00:00-06:00'), ['2026-01-14', 10]);
    assert.deepEqual(at('2026-01-14T00:00:00-06:00'), ['2026-01-14', 0]); // midnight starts a new day
    assert.deepEqual(at('2026-07-14T23:59:59-05:00'), ['2026-07-14', 23]); // summer time
    assert.deepEqual(at('2025-12-31T23:59:59-06:00'), ['2025-12-31', 23]);
    assert.deepEqual(at('2026-01-01T00:00:00-06:00'), ['2026-01-01', 0]);
  }
});

test('it keeps the right time on the days the clocks change', () => {
  const at = (time) => Object.values(texasTime(Date.parse(time)));
  assert.deepEqual(at('2026-03-08T07:59:00Z'), ['2026-03-08', 1]);
  assert.deepEqual(at('2026-03-08T08:00:00Z'), ['2026-03-08', 3]); // there was no 2 AM
  assert.deepEqual(at('2026-03-08T14:59:59Z'), ['2026-03-08', 9]); // an hour earlier in UTC than the day before
  assert.deepEqual(at('2026-03-08T15:00:00Z'), ['2026-03-08', 10]);
  assert.deepEqual([at('2026-11-01T06:30:00Z'), at('2026-11-01T07:30:00Z')], [['2026-11-01', 1], ['2026-11-01', 1]]);
  assert.deepEqual(at('2026-11-01T15:59:59Z'), ['2026-11-01', 9]);
  assert.deepEqual(at('2026-11-01T16:00:00Z'), ['2026-11-01', 10]);
});

test("tomorrow's auction closes at exactly 10 AM in Texas", () => {
  const log = [waiting('2026-05-13')];
  for (const zone of Object.keys(VISITORS)) {
    process.env.TZ = zone;
    const before = read('2026-05-13T09:59:59-05:00', log);
    assert.deepEqual([before.today, before.tomorrow, before.closed, before.log], ['2026-05-13', '2026-05-14', false, log]);
    const after = read('2026-05-13T10:00:00-05:00', log);
    assert.deepEqual([after.today, after.tomorrow, after.closed, after.log], ['2026-05-13', '2026-05-14', true, log]);
  }
});

test("the day after New Year's Eve is in the next year", () => {
  const { today, tomorrow } = read('2025-12-31T10:00:00-06:00', [waiting('2025-12-31')], { updated: '2025-12-31T06:21:09-06:00' });
  assert.deepEqual([today, tomorrow], ['2025-12-31', '2026-01-01']);
  // In Tokyo it's already January while Texas is still in December.
  process.env.TZ = 'Asia/Tokyo';
  assert.equal(new Date('2025-12-31T12:00:00-06:00').getFullYear(), 2026);
  assert.equal(read('2025-12-31T12:00:00-06:00', [], { updated: '2025-12-31T06:21:09-06:00' }).today, '2025-12-31');
});

test('the auctions around a clock change close at 10 AM too', () => {
  for (const [day, before, after] of [['2026-03-08', '14:59:59', '15:00:00'], ['2026-11-01', '15:59:59', '16:00:00']]) {
    const closed = (time) => read(`${day}T${time}Z`, [waiting(day)], { updated: `${day}T11:00:00Z` }).closed;
    assert.deepEqual([closed(before), closed(after)], [false, true], day);
  }
});

test('only the record says which days were missed, and never the page', () => {
  // A forecast can be on GitHub while the site couldn't be updated. Calling that day missed would be wrong.
  const log = [missed('2026-05-13'), waiting('2026-05-14')];
  for (const time of ['2026-05-14T09:00:00-05:00', '2026-05-14T10:00:00-05:00', '2026-05-16T10:00:00-05:00']) {
    for (const isOld of [false, true]) assert.deepEqual(read(time, log, { isOld }).log, log);
  }
  assert.equal(read('2026-05-16T10:00:00-05:00', log).update.late, true); // but it does say that it's out of date
});

test("a visitor's clock that runs behind can't undo a day", () => {
  const { today, log, update } = read('2026-05-12T20:00:00-05:00', [waiting('2026-05-14')]);
  assert.deepEqual([today, log, update.late], ['2026-05-13', [waiting('2026-05-14')], false]);
});

test('the page says when it was last updated, and owns up when the daily update is late', () => {
  const start = Date.parse(MADE);
  const [hour, second] = [3600 * 1000, 1000];
  const when = '6:21 AM on Wednesday, May 13, Texas time.';
  const onTime = { late: false, words: `Last updated at ${when}` };
  const late = { late: true, words: `The daily update is late. These are the newest numbers there are, from ${when}` };
  for (const zone of Object.keys(VISITORS)) {
    process.env.TZ = zone;
    assert.deepEqual(describeUpdate(MADE, start), onTime);
    assert.deepEqual(describeUpdate(MADE, start + 26 * hour), onTime);
    assert.deepEqual(describeUpdate(MADE, start + 26 * hour + second), late);
    assert.deepEqual(describeUpdate(MADE, start + 24 * 40 * hour), late);
  }
  assert.deepEqual(describeUpdate(MADE, start, true), {
    late: true, words: `Can't reach the site's server, so there may be newer numbers. These are from ${when}`,
  });
});

test('every kind of day is counted', () => {
  assert.deepEqual(countDays([]), { graded: 0, missed: 0, waiting: 0, pending: 0 });
  const log = ['graded', 'missed', 'graded', 'pending', 'missed', 'graded', 'waiting'].map((status) => ({ status }));
  assert.deepEqual(countDays(log), { graded: 3, missed: 2, waiting: 1, pending: 1 });
});

test('better or worse is always a word, and never hides half of the story', () => {
  const say = (bot, yesterday, lastWeek) => verdictHtml(compare({ bot, yesterday, last_week: lastWeek }));
  const [better, worse, same] = [['up', 'better'], ['down', 'worse'], ['', 'the same']].map(([color, word]) => `<strong class="${color}">${word}</strong>`);
  const first = (verdict) => verdict.replace(/>(.)/, (_, letter) => `>${letter.toUpperCase()}`);
  assert.equal(say(5, 6, 7), `${first(better)} than both`);
  assert.equal(say(9, 6, 7), `${first(worse)} than both`);
  assert.equal(say(6.5, 6, 7), `${first(worse)} than yesterday's price, ${better} than last week's`);
  assert.equal(say(6.5, 7, 6), `${first(better)} than yesterday's price, ${worse} than last week's`);
  assert.equal(say(6, 6, 6), `${first(same)} as both`);
  assert.equal(say(6, 6, 5), `${first(same)} as yesterday's price, ${worse} than last week's`);
  // $6.004 and $5.996 both show as $6.00, so neither can be called better. A cent apart is enough.
  assert.equal(say(6.004, 5.996, 6.01), `${first(same)} as yesterday's price, ${better} than last week's`);
});
