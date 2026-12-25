// Checks the Paper Trader's arithmetic and its sentences. Run with: node --test "tests/*.mjs"

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  couldBeLuck, levelOff, missingDays, periods, readDays, runningTotals, shareOf, summarize, takeOut, worstDrop,
} from '../site/paper/ledger.js';
import { describeLine, describeLuck, describeShare, explainDay, nameStorm, signed, signedWhole } from '../site/paper/words.js';

// Days in a row from a start date, from what each one made in dollars
const inARow = (first, ...dollars) =>
  dollars.map((made, i) => ({ day: new Date(Date.parse(first) + i * 86400_000).toISOString().slice(0, 10), made: made * 100 }));

test('the file becomes days, in whole cents', () => {
  const file = { days: ['2024-01-01', '2024-01-02'], auction: [30.1, 0.29], real: [29, 1.15], made: [26.4, -20.64] };
  assert.deepEqual(readDays(file), [
    { day: '2024-01-01', sold: 3010, paid: 2900, made: 2640 }, { day: '2024-01-02', sold: 29, paid: 115, made: -2064 },
  ]);
});

test('the running total starts at $0 and then adds each day', () => {
  assert.deepEqual(runningTotals(inARow('2024-01-01', 3, -5, 4)), [0, 300, -200, 200]);
});

test('the worst drop, by hand', () => {
  // $0, up to 3, down to 1, up to 6, down to 5, down to 2, up to 4. The falls are 3 to 1
  // and 6 to 2, so the worst drop is 4. It ends at 2, not at the end of the line.
  assert.deepEqual(worstDrop([0, 3, 1, 6, 5, 2, 4]), { size: 4, high: 3, low: 5 });
  // The lowest point doesn't have to be the end of the worst drop. Here the lowest is 0, and
  // the worst drop is 9 to 4.
  assert.deepEqual(worstDrop([0, 9, 4, 8]), { size: 5, high: 1, low: 2 });
  // Two equal drops: the first one counts.
  assert.deepEqual(worstDrop([0, 2, 1, 2, 1]), { size: 1, high: 1, low: 2 });
});

test('a drop can start on the very first day, from $0', () => {
  // It loses 2 and then 1 more, and only then starts to earn.
  assert.deepEqual(worstDrop(runningTotals(inARow('2024-01-01', -2, -1, 5))), { size: 300, high: 0, low: 2 });
});

test('a total that never falls has no drop', () => {
  assert.deepEqual(worstDrop([0, 1, 1, 4, 9]), { size: 0, high: 0, low: 0 });
});

// Six days in January. The storm is the 3rd and the 4th.
const DAYS = inARow('2024-01-01', 2, -1, 8, -2, 1, 2);
const STORM = ['2024-01-03', '2024-01-04'];

test('taking the storm out leaves the other days as they were', () => {
  assert.deepEqual(takeOut(DAYS, STORM).map(({ day, made }) => [day.slice(-1), made / 100]), [['1', 2], ['2', -1], ['5', 1], ['6', 2]]);
  assert.equal(DAYS.length, 6);
  // In the picture the storm's days are still there, but the total stays level through them.
  assert.deepEqual(runningTotals(levelOff(DAYS, STORM)).map((cents) => cents / 100), [0, 2, 1, 1, 1, 2, 4]);
  // Both ways of leaving it out end at the same total, and fall by the same worst drop.
  const [short, level] = [takeOut, levelOff].map((leaveOut) => runningTotals(leaveOut(DAYS, STORM)));
  assert.equal(short.at(-1), level.at(-1));
  assert.equal(worstDrop(short).size, worstDrop(level).size);
});

test("the storm's share, by hand", () => {
  // All six days made 2 - 1 + 8 - 2 + 1 + 2 = $10. The storm made 8 - 2 = $6 of it: 60%.
  assert.deepEqual(shareOf(DAYS, STORM), { days: 2, made: 600, rest: 400, total: 1000, share: 0.6 });
  // When the other days lost money, the storm made more than all of the profit.
  assert.deepEqual(shareOf(inARow('2024-01-01', -2, -1, 8, -2, 1, 0), STORM), { days: 2, made: 600, rest: -200, total: 400, share: 1.5 });
  // And without a profit, there's nothing to share.
  assert.equal(shareOf(inARow('2024-01-01', -9, 0, 1, 1), STORM).share, null);
});

test('the numbers, by hand', () => {
  // The same five days as in tests/test_paper_trader.py: -2, +5, -4, -3 and +6 dollars.
  // The total goes 0, -2, 3, -1, -4, 2, so it fell furthest from 3 to -4: a drop of 7.
  // The average is 2 / 5 = 0.40. The squared distances from it add up to 89.2. Divide by 4 to
  // get 22.3. Its square root is 4.7223. Divide by the square root of 5 and double it: 4.2237.
  const { luck, ...rest } = summarize(inARow('2024-01-01', -2, 5, -4, -3, 6));
  assert.deepEqual(rest, {
    count: 5, total: 200, average: 40, drop: 700, best: { day: '2024-01-05', made: 600 }, worst: { day: '2024-01-03', made: -400 },
  });
  assert.equal(luck.toFixed(2), '422.37');
  assert.equal(couldBeLuck({ average: 40, luck }), true);
  // Four steady days: 9, 10, 10 and 11. The average is 10, and luck could only move it by
  // 2 x 0.8165 / 2 = 0.82.
  assert.equal(couldBeLuck(summarize(inARow('2024-01-01', 9, 10, 10, 11))), false);
  assert.equal(couldBeLuck(summarize(inARow('2024-01-01', -9, -10, -10, -11))), false); // a steady loss isn't luck either
});

test('each year on its own, and the last 12 months', () => {
  const days = inARow('2024-12-30', ...Array.from({ length: 400 }, () => 1)); // to February 2, 2026
  const parts = periods(days);
  assert.deepEqual(
    parts.map(({ name, days: some }) => [name, some[0].day, some.at(-1).day, some.length]),
    [
      ['2024', '2024-12-30', '2024-12-31', 2],
      ['2025', '2025-01-01', '2025-12-31', 365],
      ['2026', '2026-01-01', '2026-02-02', 33],
      ['Last 12 months', '2025-02-03', '2026-02-02', 365],
    ],
  );
});

test('days that are missing are counted, over both clock changes', () => {
  const days = inARow('2024-03-01', ...Array.from({ length: 300 }, () => 1));
  assert.equal(missingDays(days), 0);
  assert.equal(missingDays(days.filter((_, i) => i !== 9 && i !== 200)), 2);
});

// --- The sentences ---

test('a gain shows its sign, and small change never says plus zero', () => {
  assert.deepEqual([1234_50, -1234_50, 0].map(signed), ['+$1,234.50', '\u2212$1,234.50', '$0.00']);
  assert.deepEqual([1234_50, -1234_51, 50, 49, -49, 0].map(signedWhole), ['+$1,235', '\u2212$1,235', '+$1', '$0', '$0', '$0']);
});

test("the sentence about the storm's share", () => {
  assert.equal(nameStorm(['2026-01-23', '2026-01-31']), 'January 23 to 31');
  assert.equal(describeShare(shareOf(DAYS, STORM)), 'One storm made 60% of the profit in 2 days: $6 of $10.');
  // A share of 150% would only confuse people.
  const others = shareOf(inARow('2024-01-01', -2, -1, 8, -2, 1, 0), STORM);
  assert.equal(describeShare(others), 'Without one storm, the total is \u2212$2 instead of +$4.');
  const lost = shareOf(inARow('2024-01-01', -9, 0, 1, 1), STORM);
  assert.equal(describeShare(lost), 'Without one storm, the total is \u2212$9 instead of \u2212$7.');
});

test('the sentence about luck says so only when the average is inside its margin', () => {
  assert.equal(
    describeLuck("What's left is", { average: 1736, luck: 2548 }),
    "What's left is $17.36 a day, and luck alone could move that by $25.48, so it could all be luck.",
  );
  assert.match(describeLuck('The average is', { average: 3000, luck: 2548 }), /so it's probably not just luck\.$/);
  assert.match(describeLuck('The average is', { average: -3000, luck: 2548 }), /^The average is \u2212\$30\.00 .* probably not just luck\.$/);
});

test("a day's result comes from the two markets' averages", () => {
  // (717.99 - 161.46) x 24 hours = $13,356.72, and the file's own number is within a dollar of it.
  assert.equal(
    explainDay({ day: '2026-01-26', sold: 71799, paid: 16146, made: 1335661 }),
    'On January 26, 2026, the auction averaged $717.99 a megawatt-hour and real time $161.46, so the day made $13,357.',
  );
  assert.match(explainDay({ day: '2025-02-19', sold: 5362, paid: 22108, made: -401890 }), /so the day lost \$4,019\.$/);
});

test('the picture in words names both ends of the worst drop', () => {
  const say = (days) => describeLine(days, runningTotals(days), worstDrop(runningTotals(days)));
  assert.equal(
    say(inARow('2024-01-01', 3, -2, 4)),
    'The total after each day, from January 1, 2024 to January 3, 2024. It ends at +$5. ' +
      'The worst drop, \u2212$2, runs from January 1, 2024 to January 2, 2024.',
  );
  assert.match(say(inARow('2024-01-01', -2, 3)), /runs from the start to January 1, 2024\.$/);
});
