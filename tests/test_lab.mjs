// Checks the Strategy Lab's thinking: its words, its two lessons, the sealed year, the saved
// rules and the numbers beside the stars. Run with: node --test "tests/*.mjs"

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { GAPS, isRule, RIVALS } from '../site/market/rules.js';
import { compare, playYear, sumUp, YOU } from '../site/market/year.js';
import { countGames, roundAmounts } from '../site/lab/charts.js';
import { bestOfEachMonth, drawRules, whyItLoses, winsOftenButLoses } from '../site/lab/lessons.js';
import { EVERY_RULE, keyOf, openYear, sameRule } from '../site/lab/practice.js';
import { deleteRule, freeName, LONGEST, MOST, savedRules, saveRule } from '../site/lab/saved.js';
import { firstLook, isFirst, openSeal } from '../site/lab/seal.js';
import {
  colorOf, describeBest, describeChange, describeGap, describeGrade, describeOften, describeRace, describeScore, money, nameFor,
  sayRule, sayScore, shareWon, shortRule, signed,
} from '../site/lab/words.js';
import { pretendDays } from './pretend_days.mjs';

const RULE = { start: 'auction', gap: 0.22, narrow: true, lean: 'little', storm: 'double' };
const OTHER = { ...RULE, gap: 0.3 };
const SEAL = 'texas-grid-cosmos-sealed-year';
const SAVED = 'texas-grid-cosmos-saved-rules';

// A stand-in for the browser's storage, empty before every test
let shelf = new Map();
let refuses = false; // some browsers won't store anything
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem(name) {
      if (refuses) throw new Error('Not allowed');
      return shelf.get(name) ?? null;
    },
    setItem(name, text) {
      if (refuses) throw new Error('Not allowed');
      shelf.set(name, text);
    },
  },
});
beforeEach(() => {
  shelf = new Map();
  refuses = false;
});

// --- Words ---

test('every possible rule is one whole sentence, and no two are the same', () => {
  assert.equal(EVERY_RULE.length, 4 * 16 * 2 * 3 * 3);
  for (const rule of [...EVERY_RULE, ...Object.values(RIVALS).map((rival) => rival.rule)]) {
    assert.ok(isRule(rule));
    for (const text of [sayRule(rule), shortRule(rule), nameFor(rule)]) assert.doesNotMatch(text, /undefined|NaN|null|\s\s/);
    assert.ok(nameFor(rule).length <= LONGEST);
  }
  assert.equal(new Set(EVERY_RULE.map(sayRule)).size, EVERY_RULE.length);
  assert.equal(new Set(EVERY_RULE.map(shortRule)).size, EVERY_RULE.length);
  assert.equal(new Set(EVERY_RULE.map(keyOf)).size, EVERY_RULE.length);
  assert.equal(
    sayRule(RULE),
    "Start from the auction's prices. Leave a gap of 22%, narrower as the day fills in. When I hold too many, lean a little. On stormy days, double my gap.",
  );
});

test('a change is described by the one part that differs', () => {
  assert.equal(describeChange(RULE, { ...RULE, gap: 0.3 }), 'Leave a wider gap of 30%');
  assert.equal(describeChange(RULE, { ...RULE, gap: 0.15 }), 'Leave a tighter gap of 15%');
  assert.equal(describeChange(RULE, { ...RULE, lean: 'lot' }), 'Lean a lot');
  assert.equal(describeChange(RULE, { ...RULE, lean: 'none' }), "Don't lean");
  assert.equal(describeChange(RULE, { ...RULE, narrow: false }), 'Keep your gap the same all day');
  assert.equal(describeChange(RULE, { ...RULE, storm: 'out' }), 'Stay out on stormy days');
  assert.equal(describeChange(RULE, { ...RULE, start: 'newest' }), 'Start from the newest prices');
});

test('money always has a sign, and tiny amounts never show as minus zero', () => {
  assert.equal(signed(1234), '+$12.34');
  assert.equal(signed(-1234), '\u2212$12.34');
  assert.equal(signed(-0.3), '$0.00');
  assert.equal(signed(0.4), '$0.00');
  assert.equal(signed(-685373), '\u2212$6,854'); // no cents on big amounts
  assert.equal(money(99999), '$999.99');
  assert.deepEqual([5, -5, 0, -0.3].map(colorOf), ['up', 'down', '', '']);
});

test('a share is never rounded up to every game, or down to none', () => {
  assert.equal(shareWon({ won: 361 / 362 }), '99%');
  assert.equal(shareWon({ won: 1 / 362 }), '1%');
  assert.equal(shareWon({ won: 1 }), '100%');
  assert.equal(shareWon({ won: 0 }), '0%');
  assert.equal(shareWon({ won: 0.695 }), '70%');
});

test('the gap in words matches the two prices it gives', () => {
  // 22% of $30 is $6.60, half on each side.
  assert.equal(describeGap(0.22), 'A 22% gap on a $30 day means buying at $26.70 and selling at $33.30.');
  for (const gap of GAPS) assert.doesNotMatch(describeGap(gap), /undefined|NaN/);
});

// --- The numbers ---

test('the numbers on the page are the ones sumUp works out', () => {
  // By hand, from test_year.mjs: +$4, -$2, +$1 and +$1 average $1, and luck is $2.45.
  const score = sumUp([400, -200, 100, 100]);
  assert.deepEqual(describeScore(score), { average: '+$1.00', won: '75%', worst: '\u2212$2.00', luck: '\u00b1$2.45', games: '4 games' });
  assert.equal(sayScore(score), 'Average +$1.00 a game. 75% of 4 games made money. The worst day was \u2212$2.00. $2.45 either way could be luck.');
});

test('a year is played once for each rule, and a failed one can be tried again', async () => {
  const days = pretendDays(20);
  let plays = 0;
  let broken = true;
  const year = openYear(days, async (list, rule) => {
    plays++;
    if (broken) throw new Error('No worker');
    return playYear(list, rule).map((profits) => profits[YOU]);
  });
  await assert.rejects(year.profitsOf(RULE), /No worker/);
  broken = false;
  const profits = await year.profitsOf(RULE);
  assert.deepEqual(profits, playYear(days, RULE).map((all) => all[YOU]));
  assert.equal(await year.profitsOf({ ...RULE }), profits); // the same list, not a new one
  assert.equal(plays, 2);
});

test('many rules come back in order, and stop when you leave', async () => {
  const visit = new AbortController();
  const year = openYear([], async (_, rule) => [GAPS.indexOf(rule.gap)]);
  const rules = GAPS.map((gap) => ({ ...RULE, gap }));
  const steps = [];
  const results = await year.playMany(rules, (done) => steps.push(done), visit.signal);
  assert.deepEqual(results, rules.map((rule, i) => ({ rule, profits: [i] })));
  assert.equal(steps.at(-1), rules.length);
  visit.abort();
  assert.equal(await year.playMany(rules, () => assert.fail('it kept counting'), visit.signal), null);
});

test('every game lands in one column, and the colors match who made money', () => {
  const profits = [-20000, -10001, -10000, -2001, -2000, -1, 0, 0, 1, 2000, 2001, 10000, 10001, 500000];
  const counts = countGames(profits);
  assert.deepEqual(counts, [2, 1, 0, 0, 1, 2, 2, 2, 1, 0, 0, 1, 2]);
  assert.equal(counts.reduce((a, b) => a + b), profits.length);
  assert.equal(counts.slice(7).reduce((a, b) => a + b), profits.filter((profit) => profit > 0).length);
});

test('a chart marks round amounts that hold everything', () => {
  for (const [low, high] of [[0, 0], [0, 4806], [-1857, 4806], [-1538869, 0], [-90, 40], [0, 3]]) {
    const marks = roundAmounts(low, high);
    assert.ok(marks.length >= 2 && marks.length <= 7, String(marks));
    assert.ok(marks[0] <= low && marks.at(-1) >= high);
    assert.ok(marks.includes(0));
  }
});

// --- The lessons ---

const result = (name, profits) => ({ rule: name, profits });

test('the first lesson finds the rule that wins most often and still clearly loses', () => {
  const many = (win, wins, loss, losses) => [...Array(wins).fill(win), ...Array(losses).fill(loss)];
  const winsMore = result('wins 90%, and loses within luck', many(100, 90, -1000, 10));
  const clear = result('wins 80%, and clearly loses', many(100, 80, -800, 20));
  const lessOften = result('wins 60%, and clearly loses', many(100, 60, -900, 40));
  const earns = result('makes money', many(100, 95, -100, 5));
  const rarely = result('wins 30%', many(100, 30, -500, 70));
  assert.equal(winsOftenButLoses([lessOften, winsMore, earns, clear, rarely]).rule, clear.rule);
  assert.equal(winsOftenButLoses([winsMore, earns, rarely]), null);
  assert.equal(winsOftenButLoses([]), null);
});

test('it counts the worst days that cost more than every win together', () => {
  // Three wins make 600. The worst day alone costs 500, and the worst two cost 700.
  assert.deepEqual(whyItLoses([300, 200, 100, -500, -200, -50]), { winners: 3, worstDays: 2 });
  assert.deepEqual(whyItLoses([300, 200, 100, -601]), { winners: 3, worstDays: 1 });
  const score = { games: 6, average: -25 };
  assert.match(describeOften({ score, winners: 3, worstDays: 2, worstDay: '2025-02-19' }), /3 of 6 games, and still lost \$0\.25 a game\. Its 2 worst days cost more than all 3 made\./);
  assert.match(describeOften({ score, winners: 3, worstDays: 1, worstDay: '2025-02-19' }), /One day, February 19, 2025, cost more/);
});

test('random rules are all different, all possible, and the same every time', () => {
  const rules = drawRules();
  assert.equal(rules.length, 200);
  assert.equal(new Set(rules.map(keyOf)).size, 200);
  assert.ok(rules.every(isRule));
  assert.deepEqual(drawRules(), rules);
  assert.notDeepEqual(drawRules(200, 2), rules);
  assert.equal(EVERY_RULE.length, 1152); // drawing takes nothing out of the real list
});

test("each month's winner is judged on the other days only", () => {
  const days = ['2024-12-30', '2024-12-31', '2025-01-01', '2025-01-02', '2025-12-01'].map((day) => ({ day }));
  const lucky = result('lucky in January', [-10, -10, 100, 100, -10]);
  const steady = result('steady', [20, 20, 20, 20, 20]);
  const [january, december] = bestOfEachMonth(days, [steady, lucky]);
  assert.equal(january.month, '01');
  assert.equal(january.rule, lucky.rule);
  assert.deepEqual([january.there.games, january.there.average, january.rest.games, january.rest.average], [2, 100, 3, -10]);
  // December is at both ends of the year.
  assert.equal(december.month, '12');
  assert.equal(december.rule, steady.rule);
  assert.deepEqual([december.there.games, december.rest.games, december.rest.average], [3, 2, 20]);
  assert.match(describeBest([january, december]), /averaged \+\$0\.60 a game in the month that chose them, and \+\$0\.05 on the rest of the year\. 1 of 2 did worse there, and 1 lost money\./);
});

// --- The sealed year ---

const scoreOf = (average) => ({ ...sumUp([average - 100, average + 100, average]), average });
const never = () => assert.fail('the sealed year was played again');

test('the first look is kept, and the same rule always gets that same score', async () => {
  assert.equal(firstLook(), null);
  assert.ok(!isFirst(RULE));
  const first = await openSeal(RULE, async () => scoreOf(500));
  assert.deepEqual(first, { score: scoreOf(500), peeked: false });
  assert.deepEqual(await openSeal({ ...RULE }, never), first);
  assert.ok(isFirst(RULE));
  assert.deepEqual(firstLook(), { rule: RULE, score: scoreOf(500) });
});

test('a changed rule is already peeked, and never replaces the first look', async () => {
  await openSeal(RULE, async () => scoreOf(500));
  assert.deepEqual(await openSeal(OTHER, async () => scoreOf(900)), { score: scoreOf(900), peeked: true });
  assert.deepEqual(await openSeal(OTHER, async () => scoreOf(900)), { score: scoreOf(900), peeked: true });
  assert.deepEqual(await openSeal(RULE, never), { score: scoreOf(500), peeked: false });
});

test('a record that is broken or too old still means that someone looked', async () => {
  for (const text of ['{"rule":', '[]', '7', '{"rule":{"start":"moon"},"score":{}}', JSON.stringify({ rule: RULE, score: { average: 500 } })]) {
    shelf.set(SEAL, text);
    assert.deepEqual(firstLook(), { rule: null, score: null }, text);
    assert.equal((await openSeal(RULE, async () => scoreOf(500))).peeked, true, text);
    assert.equal(shelf.get(SEAL), text); // and it isn't written over
  }
});

test('if the year does not open, nothing counts as a look', async () => {
  await assert.rejects(openSeal(RULE, async () => { throw new Error('No file'); }), /No file/);
  assert.equal(firstLook(), null);
});

test('a grade says how far it is from practice, and whether luck explains that', () => {
  const practice = { average: 1000, luck: 300 };
  // Together the two averages can be off by the square root of 300 squared plus 400 squared: 500.
  assert.match(describeGrade(practice, { average: 501, luck: 400 }), /made \$4\.99 less a game .* Luck alone could explain that\./);
  assert.match(describeGrade(practice, { average: 499, luck: 400 }), /made \$5\.01 less a game .* That's more than luck explains\./);
  assert.match(describeGrade(practice, { average: 1100, luck: 400 }), /made \$1\.00 more a game/);
  assert.match(describeGrade(practice, { average: 1000, luck: 400 }), /exactly as much/);
});

// --- Saved rules ---

test('rules are saved, named and deleted', () => {
  assert.deepEqual(savedRules(), []);
  assert.equal(saveRule('  Night   owl ', RULE), '');
  assert.equal(saveRule('', OTHER), ''); // no name typed
  assert.deepEqual(savedRules(), [{ name: 'Night owl', rule: RULE }, { name: 'Auction 30%', rule: OTHER }]);
  assert.match(saveRule('Another name', RULE), /already saved this rule as Night owl/);
  assert.equal(saveRule('Night owl', { ...RULE, gap: 0.4 }), '');
  assert.equal(savedRules()[2].name, 'Night owl 2');
  deleteRule('Night owl');
  assert.deepEqual(savedRules().map(({ name }) => name), ['Auction 30%', 'Night owl 2']);
});

test('names stay short and different, whatever is typed', () => {
  const long = 'A very long name that goes on and on and on';
  GAPS.slice(0, 11).forEach((gap) => assert.equal(saveRule(long, { ...RULE, gap }), ''));
  const names = savedRules().map(({ name }) => name);
  assert.equal(new Set(names).size, 11);
  assert.ok(names.every((name) => name.length <= LONGEST), names.join('\n'));
  assert.equal(freeName('Owl', [{ name: 'Owl' }, { name: 'Owl 2' }]), 'Owl 3');
});

test('at most 12 rules are kept', () => {
  EVERY_RULE.slice(0, MOST).forEach((rule) => assert.equal(saveRule('', rule), ''));
  assert.match(saveRule('', EVERY_RULE[MOST]), /12 rules, the most/);
  assert.equal(savedRules().length, 12);
  shelf.set(SAVED, JSON.stringify(EVERY_RULE.slice(0, 20).map((rule, i) => ({ name: `Rule ${i}`, rule }))));
  assert.equal(savedRules().length, 12);
});

test('broken saved rules are skipped, and the good ones stay', () => {
  for (const text of ['nonsense', 'null', '{}', '"rules"', '[null, 3, {}]']) {
    shelf.set(SAVED, text);
    assert.deepEqual(savedRules(), [], text);
  }
  shelf.set(SAVED, JSON.stringify([{ name: 'Old', rule: { ...RULE, gap: 0.21 } }, { name: '   ', rule: RULE }, { name: 'Good', rule: OTHER }]));
  assert.deepEqual(savedRules(), [{ name: 'Good', rule: OTHER }]);
});

test('without storage, everything is remembered until the page closes', async () => {
  refuses = true;
  assert.equal(saveRule('Owl', RULE), '');
  assert.deepEqual(savedRules(), [{ name: 'Owl', rule: RULE }]);
  await openSeal(RULE, async () => scoreOf(500));
  assert.equal((await openSeal(OTHER, async () => scoreOf(900))).peeked, true);
});

// --- Races ---

test('a race is only won by more than luck', () => {
  const steady = [100, 200, 300, 200];
  const ahead = compare(steady.map((profit) => profit + 500), steady);
  assert.deepEqual(describeRace('Owl', 'Your rule', ahead), { headline: 'Owl won', detail: 'By $5.00 a game, plus or minus $0.00, over 4 games.' });
  assert.equal(describeRace('Owl', 'Your rule', compare(steady, steady.map((profit) => profit + 500))).headline, 'Your rule won');
  // Owl is $8 ahead, $7 behind and level: $0.33 ahead on average. The squared distances from
  // that add up to 112.67. Half of it is 56.33, and its square root is 7.506. Divided by the
  // square root of 3 games and doubled, that's $8.67 of luck.
  const close = describeRace('Owl', 'Your rule', compare([900, -500, 300], [100, 200, 300]));
  assert.equal(close.headline, 'Too close to call');
  assert.match(close.detail, /^Owl made \$0\.33 more a game, but luck could be \$8\.67 either way, over 3 games\.$/);
  assert.equal(describeRace('Owl', 'Your rule', compare(steady, steady)).headline, "It's a tie");
});

test('two rules are the same only if every part is', () => {
  assert.ok(sameRule(RULE, { ...RULE }));
  for (const part of [{ start: 'polaris' }, { gap: 0.26 }, { narrow: false }, { lean: 'lot' }, { storm: 'same' }]) {
    assert.ok(!sameRule(RULE, { ...RULE, ...part }));
  }
});
