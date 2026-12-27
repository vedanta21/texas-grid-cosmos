// Checks the day that Home's three charts are about, and how the page loads its files.
// Run with: node --test "tests/*.mjs"
//
// The story's tests use the site's real files, but pretend that the prices stop on another day.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, test } from 'node:test';

import { loadStory } from '../site/home/story.js';
import { dayOf, forgetFiles, isOldCopy, loadDesk, loadIndex, loadTexas, orElse } from '../site/js/data.js';

const DATA = new URL('../site/data/', import.meta.url);
const needsData = { skip: !existsSync(new URL('bot-2026-03.json', DATA)) && 'the website files have not been made' };

const realFetch = globalThis.fetch;
let asked = []; // the files the page asked for
let ways = []; // and how it asked
let answer = () => null; // what to send back in place of the real file

beforeEach(() => {
  asked = [];
  ways = [];
  answer = () => null;
  forgetFiles();
  globalThis.fetch = async (path, how) => {
    asked.push(path);
    ways.push(how);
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

// The days of the live record in here are pretend. Their prices and forecasts are real replays.
test('the story is about the newest graded live day, even if it was long ago', needsData, async () => {
  const on = (day, status) => ({ day, status });
  const tell = async (...log) => {
    forgetFiles();
    answer = (path) => {
      if (path !== 'data/bot.json') return pricesStopAt('2026-05-20T23-05')(path);
      const bot = JSON.parse(readFileSync(new URL('bot.json', DATA), 'utf8'));
      return JSON.stringify({ ...bot, live: { ...bot.live, log } });
    };
    return (await loadStory()).day;
  };
  assert.equal(await tell(), '2026-05-20'); // without a live day, it's the newest day with prices
  assert.equal(await tell(on('2026-05-20', 'waiting')), '2026-05-20');
  assert.equal(await tell(on('2026-04-02', 'graded'), on('2026-04-03', 'missed'), on('2026-04-04', 'pending')), '2026-04-02');
  assert.equal(await tell(on('2026-04-02', 'graded'), on('2026-05-19', 'graded')), '2026-05-19');
  assert.equal(await tell(on('2026-05-18', 'graded'), on('2026-05-21', 'graded')), '2026-05-18'); // the price files stop before the 21st
  assert.equal(await tell(on('2026-03-10', 'graded')), '2026-05-20'); // it has no forecast at 2 AM, so it can't tell the whole story
});

test('a file is fetched once, until the page forgets it', needsData, async () => {
  await loadIndex();
  await loadIndex();
  assert.equal(asked.length, 1);
  forgetFiles();
  await loadIndex();
  assert.equal(asked.length, 2);
});

// The site's public host lets browsers keep a file for 10 minutes, which could mix old and new ones.
test('the page always asks for the newest copy of a file', needsData, async () => {
  await loadStory();
  assert.ok(ways.length >= 4);
  assert.ok(ways.every((how) => how?.cache === 'no-cache'), JSON.stringify(ways));
});

test('when a file is missing or from another version, a visitor reads what to do about it', async () => {
  const read = async () => { // no other test loads the Desk's file, so there's no copy from before
    forgetFiles();
    const error = await loadDesk().then(() => assert.fail('it loaded'), (problem) => problem);
    assert.doesNotMatch(error.message, /\.py|\.json|python|version/i);
    assert.match(error.message, /reload/i);
    assert.ok(error.cause); // the browser's console tells the site's owner more
    return error.message;
  };
  answer = () => new Error('offline');
  assert.match(await read(), /Can't reach the site's server/);
  const pretendFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 404 });
  assert.match(await read(), /numbers for this page are missing/);
  globalThis.fetch = pretendFetch;
  answer = () => '{"schema_version": 11}'; // the page is newer than the files
  assert.match(await read(), /The site is being updated/);
  answer = () => '{"schema_version": 13}'; // the files are newer than the page
  assert.match(await read(), /this page is from before that/);
});

// Collect what the page writes in the browser's console, instead of showing it here.
async function listen(action) {
  const [realError, said] = [console.error, []];
  console.error = (error) => said.push(error.message);
  try {
    await action(said);
  } finally {
    console.error = realError;
  }
}

test('a file the page can do without never stops it, but the reason is written down', () =>
  listen(async (said) => {
    answer = () => new Error('offline');
    assert.equal(await orElse(loadTexas(), 'nothing'), 'nothing');
    assert.match(said[0], /Can't reach the site's server/);
    answer = () => '{"border": []}'; // it's back, so the next try works
    assert.deepEqual(await orElse(loadTexas(), 'nothing'), { border: [] });
    assert.equal(said.length, 1);
  }));

test('if the server is gone when a new hour begins, the page goes on with the copy it has', () =>
  listen(async (said) => {
    const pricesThrough = async () => (await loadIndex()).lastHour;
    answer = () => '{"lastHour": "2026-12-24T23-06"}';
    assert.equal(await pricesThrough(), '2026-12-24T23-06');
    assert.equal(isOldCopy('index'), false);
    for (const hour of [1, 2]) {
      forgetFiles();
      answer = () => new Error('offline');
      assert.equal(await pricesThrough(), '2026-12-24T23-06');
      assert.equal(isOldCopy('index'), true); // so the page can say that there may be newer numbers
      assert.equal(said.length, hour);
      assert.match(said.at(-1), /Can't reach the site's server/);
    }
    answer = () => '{"lastHour": "2026-12-25T23-06"}'; // it's back, with a newer file
    assert.equal(await pricesThrough(), '2026-12-25T23-06');
    assert.equal(await pricesThrough(), '2026-12-25T23-06');
    assert.equal(isOldCopy('index'), false);
    assert.equal(asked.length, 4);
  }));
