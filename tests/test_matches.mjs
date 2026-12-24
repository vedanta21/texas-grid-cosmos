// Tests for the lines between the stars on Home: the words, and a full recount of the
// real ones from the price files.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { describeMatches } from '../site/js/matches.js';

const FOLDER = new URL('../site/data/', import.meta.url);
const missingData = !existsSync(new URL('matches.json', FOLDER)) && 'needs the exported site data';
const load = (name) => JSON.parse(readFileSync(new URL(name, FOLDER)));

test('the words name the best match and the worst one', () => {
  const zones = [{ id: 'A', name: 'Austin Energy' }, { id: 'B', name: 'LCRA' }, { id: 'C', name: 'West' }];
  const matches = { within: 1, last: '2026-12-24', lines: [{ zones: ['A', 'B'], share: 0.7642 }, { zones: ['B', 'C'], share: 0.1721 }] };
  assert.equal(
    describeMatches(zones, matches),
    'The brightest joins Austin Energy and LCRA: in the year up to December 24, 2026, their prices were within $1 of each other in 76% of hours. The faintest joins LCRA and West, at 17%.',
  );
});

test('a recount from the price files gives the same lines, and no better pair was left out', { skip: missingData }, () => {
  const { zones, months } = load('index.json');
  const { within, first, last, lines } = load('matches.json');
  const ids = zones.map(({ id }) => id);
  const counted = new Map(); // for each pair, [hours that match, hours with both prices]
  const pairOf = (a, b) => [a, b].sort().join(' ');
  let hours = 0;
  for (const month of months.filter((name) => name >= first.slice(0, 7) && name <= last.slice(0, 7))) {
    const { hours: codes, real } = load(`${month}.json`);
    codes.forEach((code, i) => {
      if (code.slice(0, 10) < first || code.slice(0, 10) > last) return;
      hours += 1;
      ids.forEach((a, n) => ids.slice(n + 1).forEach((b) => {
        if (real[a][i] === null || real[b][i] === null) return;
        const count = counted.get(pairOf(a, b)) ?? [0, 0];
        count[0] += Math.abs(Math.round(real[a][i] * 100) - Math.round(real[b][i] * 100)) <= within * 100;
        count[1] += 1;
        counted.set(pairOf(a, b), count);
      }));
    });
  }
  assert.equal(hours, 365 * 24); // clocks spring forward once and fall back once
  const share = (a, b) => counted.get(pairOf(a, b))[0] / counted.get(pairOf(a, b))[1];
  for (const line of lines) assert.ok(Math.abs(share(...line.zones) - line.share) < 0.0001, line.zones.join(' and '));

  // Walk from each zone to every other one along the lines. No pair may match more often
  // than the weakest line on the way, or that pair should have been a line instead.
  assert.equal(lines.length, ids.length - 1);
  for (const start of ids) {
    const weakest = new Map([[start, 1]]);
    const waiting = [start];
    while (waiting.length > 0) {
      const at = waiting.pop();
      for (const { zones: pair, share: light } of lines) {
        const next = pair.find((id) => id !== at);
        if (!pair.includes(at) || weakest.has(next)) continue;
        weakest.set(next, Math.min(weakest.get(at), light));
        waiting.push(next);
      }
    }
    assert.equal(weakest.size, ids.length, `${start} isn't tied to every zone`);
    for (const id of ids) if (id !== start) assert.ok(share(start, id) <= weakest.get(id) + 0.0001, `${start} and ${id}`);
  }
});
