// Checks what Make a Market says in its hardest moments: before the first turn, when you can't
// buy or sell any more, around the dearest hours, in the last turn, and in the lesson.
// Run with: node --test "tests/*.mjs"
//
// Prices from the data files are in dollars. Money in a game is in whole cents.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { expected, whatIsKnown } from '../site/market/day.js';
import { HIGHEST, LIMIT, LOWEST } from '../site/market/market.js';
import { YOU } from '../site/market/year.js';
import { isOver, knownNow, newGame, playTurn, startingPrices, turnsOver, worthNow } from '../site/trade/game.js';
import { describeStart, describeTurn, lessonFrom, linesNow } from '../site/trade/words.js';
import { flat, pretend } from './pretend_days.mjs';

const file = new URL('../site/data/play.json', import.meta.url);
const hasDays = existsSync(file);
const DAYS = hasDays ? JSON.parse(readFileSync(file, 'utf8')).days : [];
const needsDays = { skip: !hasDays };

const TOWN = { city: 'Dallas' };
const NOBODY = { buy: LOWEST, sell: HIGHEST }; // nobody trades at these

function play(game, choose, until = Infinity) {
  while (!isOver(game) && turnsOver(game) < until) game = playTurn(game, choose(game));
  return game;
}

// A gap around the light, as a share of the day's price
const around = (gap) => (game) => {
  const known = knownNow(game);
  const [middle, half] = [expected(known) * 100, gap * known.size * 50];
  return { buy: Math.round(middle - half), sell: Math.round(middle + half) };
};

// Every visitor values a contract at $10, so all 8 of a turn sell to whoever pays more than that.
function sellersOnly(day = pretend()) {
  const game = newGame(day, { rivals: [] });
  return { ...game, market: { ...game.market, visitors: game.market.visitors.map((one) => ({ ...one, value: 1000 })) } };
}

const hintOf = (game) => linesNow(game, TOWN)[1];

// --- When you can't buy or sell any more ---

test('when you own the most you can, the page counts the visitors you had no room for', () => {
  const buying = () => ({ buy: 1900, sell: 9000 });
  const one = play(sellersOnly(), buying, 1); // you bought 8 of 8
  assert.equal(linesNow(one, TOWN)[0], 'You own 8, so you want the price to rise.');
  assert.doesNotMatch(hintOf(one), /room/);
  const two = play(one, buying, 2); // 2 more fit, and 6 don't
  assert.equal(two.market.traders[YOU].contracts, LIMIT);
  assert.deepEqual(linesNow(two, TOWN), [
    'You own 10, the most you can. Lower your sell price.',
    "3 to 6 AM came in $10 above the auction's guess. You had no room for 6 more visitors.",
  ]);
  assert.match(hintOf(play(two, buying, 3)), / You had no room for 8 more visitors\.$/); // only the newest turn counts
  assert.doesNotMatch(hintOf(play(two, () => NOBODY, 3)), /room/); // nobody wanted to trade at that price
});

test('one visitor is one visitor', () => {
  const game = play(sellersOnly(), () => ({ buy: 1900, sell: 9000 }), 1);
  const visitors = game.market.visitors.map((one, i) => ({ ...one, value: i < 11 ? 1000 : 3000 })); // 2 more fit, and 1 doesn't
  const next = playTurn({ ...game, market: { ...game.market, visitors } }, { buy: 1900, sell: 9000 });
  assert.match(hintOf(next), / You had no room for 1 more visitor\.$/);
});

// --- The dearest hours ---

const CHEAPER = 'It expects cheaper hours: you can narrow your gap.';
const DEAREST = 'Its dearest hours come next, so a wide gap is safer.';
const afterFourPm = (auction) => hintOf(play(newGame(pretend({ auction })), () => NOBODY, 6));

test('cheaper hours are only announced when the auction really expects them', () => {
  // The dearest hour starts at 4 PM. The day averages about $23, so a quarter of that is $5.75.
  const day = (later, dear = 90) => flat(20).map((price, hour) => (hour === 16 ? dear : hour === 21 ? later : price));
  assert.ok(afterFourPm(day(20)).endsWith(CHEAPER));
  assert.ok(!afterFourPm(day(85)).includes('cheaper')); // 9 PM is nearly as dear
  assert.ok(!afterFourPm(day(90)).includes('cheaper'));
  assert.ok(!afterFourPm(flat(20)).includes('cheaper')); // every hour is the same
  // It works below $0 too, where a price can't be compared as a share of another.
  const windy = (dear) => flat(-20).map((price, hour) => (hour === 16 ? dear : price));
  assert.ok(afterFourPm(windy(-5)).endsWith(CHEAPER));
  assert.ok(!afterFourPm(windy(-18)).includes('cheaper'));
});

test('on every real day, what the page says about the hours to come is what the auction expects', needsDays, () => {
  const said = { cheaper: 0, dearest: 0 };
  for (const day of DAYS) {
    const top = Math.max(...day.auction);
    for (let turn = 1; turn < 7; turn++) {
      const hint = hintOf(play(newGame(day), () => NOBODY, turn));
      const over = whatIsKnown(day, turn).finished.length;
      const next = whatIsKnown(day, turn + 1).finished.length;
      if (hint.endsWith(CHEAPER)) {
        said.cheaper++;
        assert.ok(day.auction.slice(over).every((price) => price < top - whatIsKnown(day, 0).size / 4), day.day);
      }
      if (hint.endsWith(DEAREST)) {
        said.dearest++;
        assert.ok(day.auction.slice(over, next).includes(top), day.day);
      }
    }
  }
  assert.ok(said.cheaper > 20 && said.dearest > 200, JSON.stringify(said)); // or the check would mean little
});

// --- The last turn ---

test('the last turn says where you would end', () => {
  // The likely range starts the last turn at $17 to $23.
  const last = (contracts, cash) => {
    const game = play(sellersOnly(), () => NOBODY, 7);
    return hintOf({ ...game, market: { ...game.market, traders: [{ ...game.market.traders[YOU], contracts, cash }] } });
  };
  // Own 2 that cost $38: they'll pay $34 to $46, so you'd end between -$4 and +$8.
  assert.match(last(2, -3800), / Last turn: so far you'd likely end at \u2212\$4 to \+\$8\.$/);
  // Owe 2 you got $42 for: they'll cost you $34 to $46. Now a high price is the bad end.
  assert.match(last(-2, 4200), / Last turn: so far you'd likely end at \u2212\$4 to \+\$8\.$/);
  // Cents are rounded outward, so the range never looks smaller than it is.
  assert.match(last(2, -3850), / Last turn: so far you'd likely end at \u2212\$5 to \+\$8\.$/);
  // Without a contract the day can't change your money any more. Only a trade can.
  assert.match(last(0, 520), / Last turn: only a new trade can change your \+\$5\.$/);
  assert.match(last(0, 0), / Last turn: only a new trade can change your \$0\.$/);
  // It's only about the last turn.
  assert.doesNotMatch(hintOf(play(sellersOnly(), () => NOBODY, 6)), /Last turn/);
});

test('without another trade, that range is right on about 8 real days in 10', needsDays, () => {
  let [right, count] = [0, 0];
  for (const day of DAYS) {
    const game = play(newGame(day), around(0.2), 7);
    const range = hintOf(game).match(/likely end at (\S+) to (\S+)\.$/);
    if (!range) continue;
    const [from, to] = range.slice(1).map((text) => Number(text.replace('\u2212', '-').replace(/[+$,]/g, '')));
    const end = worthNow(playTurn(game, NOBODY)) / 100;
    right += end >= from && end <= to;
    count++;
  }
  assert.ok(count > 300 && right / count > 0.72 && right / count < 0.88, `${right} of ${count}`);
});

// --- Length ---

test('every line fits in the room the page keeps for it, however you play', needsDays, () => {
  // trade.css keeps room for lines this long. Longer ones would push the chart down.
  for (const day of DAYS) {
    for (const choose of [() => startingPrices(day), around(0.1), around(0.3), () => NOBODY]) {
      let game = playTurn(newGame(day), choose(newGame(day)));
      while (!isOver(game)) {
        const [title, hint] = linesNow(game, TOWN);
        assert.ok(title.length <= 52 && hint.length <= 110, `${title} / ${hint}`);
        game = playTurn(game, choose(game));
      }
    }
  }
});

// --- The lesson ---

const RULE = { start: 'auction', gap: 0.22, narrow: false, lean: 'none', storm: 'same' };
const HOLD_LESS = { part: 'lean', rule: { ...RULE, lean: 'little' }, more: { games: 362, average: 1709, luck: 418, worst: -10949 } };
const BEFORE = { games: 362, average: -661, luck: 977, worst: -64911 };

// You buy at $19 what's worth $20. Then new prices make a contract worth more, or less.
const holding = (real) => play(sellersOnly(pretend({ real })), () => ({ buy: 1900, sell: 9000 }));

test('a lesson that goes against the game you just played says so', () => {
  const numbers = 'over 362 past days, that adds $17.09 a game, give or take $4.18 of luck, and costs $109.49 on its worst day.';
  const lesson = (game, change = HOLD_LESS, rule = RULE) => lessonFrom({ before: BEFORE, change }, rule, game);
  const paid = holding(flat(40));
  const cost = holding(flat(5));
  assert.ok(worthNow(paid) > 0 && worthNow(cost) < 0);
  assert.equal(lesson(paid), `Holding on paid off this time, but lower both prices when you own too many, and raise them when you owe: ${numbers}`);
  assert.equal(lesson(cost), `Lower both prices when you own too many, and raise them when you owe: ${numbers}`);
  // Other lessons aren't about holding, and this one says to hold more.
  assert.equal(lesson(paid, { ...HOLD_LESS, part: 'gap', rule: { ...RULE, gap: 0.3 } }), `Leave a wider gap: ${numbers}`);
  assert.match(lesson(paid, { ...HOLD_LESS, rule: { ...RULE, lean: 'little' } }, { ...RULE, lean: 'lot' }), /^Move your prices less when you hold contracts: /);
  // A game without a trade gives no reason to believe any lesson, so it starts with that.
  const quiet = play(newGame(pretend()), () => NOBODY);
  assert.equal(lesson(quiet), `Nobody traded with you this time, but lower both prices when you own too many, and raise them when you owe: ${numbers}`);
});

test('an average never comes without its luck, its worst day and its number of games', () => {
  const game = holding(flat(40));
  const without = (before) => lessonFrom({ before, change: null }, RULE, game);
  assert.equal(
    without(BEFORE),
    'No single change clearly helps your style: over 362 past days it averages \u2212$6.61 a game, give or take $9.77 of luck, and its worst day is \u2212$649.11.',
  );
  // "Holds up" is only for a style that's above $0 by more than luck.
  assert.match(without({ ...BEFORE, average: 977 }), /^No single change clearly helps your style: /);
  assert.match(without({ ...BEFORE, average: 978 }), /^Your style holds up: /);
  // A change that never lost costs nothing on its worst day.
  assert.match(lessonFrom({ before: BEFORE, change: { ...HOLD_LESS, more: { ...HOLD_LESS.more, worst: 120 } } }, RULE, game), / and costs \$0\.00 on its worst day\.$/);
});

// --- For people who listen to the page ---

test('before the first turn, the page tells what the picture shows', () => {
  const day = pretend();
  assert.equal(
    describeStart(newGame(day), startingPrices(day)),
    'A contract is worth about $20.00 now, and will likely pay from $10.00 to $30.00. You buy at $18.00 and sell at $22.00.',
  );
});

test('after a turn, it tells both lines at the top too', () => {
  const game = play(sellersOnly(), () => ({ buy: 1900, sell: 9000 }), 2);
  assert.ok(describeTurn(game, TOWN).includes(linesNow(game, TOWN).join(' ')));
});
