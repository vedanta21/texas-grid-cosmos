// The spreadsheet has to hold up on its own: anyone who downloads it should get the same
// scores the Bot tab shows. This reads the file the way a spreadsheet would.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { describeDownload } from '../site/bot/words.js';

const FOLDER = new URL('../site/data/', import.meta.url);
const missingData = !existsSync(new URL('polaris.csv', FOLDER)) && 'needs the exported site data';

test('the words say how big the spreadsheet is', () => {
  assert.equal(describeDownload({ rows: 70440, megabytes: 5.2 }), "It's a spreadsheet with 70,440 rows (5.2\u00a0MB).");
});

test('the spreadsheet gives the same scores as the Bot tab', { skip: missingData }, () => {
  const [header, ...lines] = readFileSync(new URL('polaris.csv', FOLDER), 'utf8').trim().split('\n').map((line) => line.split(','));
  const { test: graded, live, download } = JSON.parse(readFileSync(new URL('bot.json', FOLDER)));
  const rows = lines.map((cells) => {
    assert.equal(cells.length, header.length);
    return Object.fromEntries(header.map((name, i) => [name, cells[i]]));
  });
  assert.equal(rows.length, download.rows);
  assert.equal(new Set(rows.map((row) => [row.day, row.hour, row.utc_offset, row.zone].join())).size, rows.length);

  const full = rows.filter((row) => row.day >= graded.first && row.day <= graded.last && row.real_price && row.day_before && row.week_before);
  const miss = (column) => full.reduce((sum, row) => sum + Math.abs(row.real_price - row[column]), 0) / full.length;
  assert.equal(full.length, graded.scores.all.hours);
  assert.ok(Math.abs(miss('forecast') - graded.scores.all.bot) < 0.006);
  assert.ok(Math.abs(miss('day_before') - graded.scores.all.yesterday) < 0.006);
  assert.ok(Math.abs(miss('week_before') - graded.scores.all.last_week) < 0.006);
  const average = full.reduce((sum, row) => sum + +row.real_price, 0) / full.length;
  assert.ok(Math.abs(average - graded.average_price) < 0.006);
  const inside = full.filter((row) => +row.likely_low <= +row.real_price && +row.real_price <= +row.likely_high).length;
  assert.ok(Math.abs(inside / full.length - graded.range.all.held) < 0.001);

  // Every live row was written down before 10 AM Texas time the day before.
  const written = rows.filter(({ kind }) => kind === 'live');
  assert.deepEqual([...new Set(written.map(({ day }) => day))], live.days);
  for (const { day, written_at: moment } of written) {
    const deadline = new Date(`${day}T10:00:00Z`);
    deadline.setUTCDate(deadline.getUTCDate() - 1);
    assert.ok(moment.slice(0, 19) < deadline.toISOString().slice(0, 19), `${day} was written at ${moment}`);
  }
  assert.ok(rows.every(({ kind, written_at: moment }) => (kind === 'live') === (moment !== '')));
  assert.ok(rows.every(({ spike_chance: chance }) => chance === '' || (+chance >= 0 && +chance <= 1)));
});
