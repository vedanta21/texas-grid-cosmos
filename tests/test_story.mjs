// Checks the day that Home's three charts are about, and how the page loads its files.
// Run with: node --test "tests/*.mjs"
//
// The story's tests use the site's real files, but pretend that the prices stop on another day.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, test } from 'node:test';

import { loadStory } from '../site/home/story.js';
import { dayOf, forgetFiles, loadIndex, orElse } from '../site/js/data.js';

const DATA = new URL('../site/data/', import.meta.url);
const needsData = { skip: !existsSync(new URL('bot-2026-03.json', DATA)) && 'the website files have not been made' };

const realFetch = globalThis.fetch;
let asked = []; // the files the page asked for
let answer = () => null; // what to send back in place of the real file

beforeEach(() => {
  asked = [];
  answer = () => null;
  forgetFiles();
  globalThis.fetch = async (path) => {
    asked.push(path);
    const text = answer(path) ?? readFileSync(new URL(path.replace('data/', ''), DATA), 'utf8');
    if (text instanceof Error) throw text;
    return { ok: true, json: async () => JSON.parse(text) };
  };
});
afterEach(() => (globalThis.fetch = realFetch));

const pricesStopAt = (lastHour) => (path) => {
  if (path !== 'data/index.json') return null;
  return JSON.stringify({ ...JSON.parse(readFileSync(new URL('index.json', DATA), 'utf8')), lastHour });
};

test('the story is about the newest day with prices', needsData, async () => {
  answer = pricesStopAt('2026-03-05T23-06');
  const story = await loadStory();
  assert.deepEqual([story.before, story.day, story.mode], ['2026-03-04', '2026-03-05', 'replay']);
  for (const list of [story.earlier.prices, story.later.prices, story.forecast]) assert.equal(list.length, 24);
  assert.ok(story.earlier.hours.every((code) => dayOf(code) === '2026-03-04'));
  assert.ok(story.low <= 0 && story.high >= Math.max(...story.forecast, ...story.later.prices));
});

// The clocks sprang forward on March 8, 2026, so there was no 2 AM that day. Polaris looks each
// hour up 1, 2 and 7 days earlier, so it has no forecast for 2 AM on the 9th, 10th and 15th.
for (const [stop, day, hours] of [['08', '08', 23], ['09', '08', 23], ['10', '08', 23], ['11', '11', 24], ['15', '14', 24], ['16', '16', 24]]) {
  test(`with prices through March ${Number(stop)}, the story is about March ${Number(day)}`, needsData, async () => {
    answer = pricesStopAt(`2026-03-${stop}T23-05`);
    const story = await loadStory();
    assert.equal(story.day, `2026-03-${day}`);
    assert.equal(story.forecast.length, hours);
    assert.ok([...story.earlier.prices, ...story.later.prices, ...story.forecast].every(Number.isFinite));
  });
}

test('without any full day, the story gives up instead of filling a gap', needsData, async () => {
  answer = pricesStopAt('2024-03-20T23-05'); // from before the bot's first forecast
  await assert.rejects(loadStory, /None of the last 10 days has a forecast for every hour/);
});

test('a file is fetched once, until the page forgets it', needsData, async () => {
  await loadIndex();
  await loadIndex();
  assert.equal(asked.length, 1);
  forgetFiles();
  await loadIndex();
  assert.equal(asked.length, 2);
});

test('a file the page can do without never stops it, but the reason is written down', async () => {
  const [realError, said] = [console.error, []];
  console.error = (error) => said.push(error.message);
  try {
    answer = () => new Error('offline');
    assert.equal(await orElse(loadIndex(), 'nothing'), 'nothing');
    assert.match(said[0], /Can't reach the site's server/);
    answer = () => '{"zones": []}'; // it's back, so the next try works
    assert.deepEqual(await orElse(loadIndex(), 'nothing'), { zones: [] });
    assert.equal(said.length, 1);
  } finally {
    console.error = realError;
  }
});
