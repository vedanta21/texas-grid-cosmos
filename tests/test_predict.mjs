// Checks the rules of the Prediction Market. Run with: node --test "tests/*.mjs"

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { seededRandom } from '../site/js/random.js';
import { askedIn } from '../site/predict/day.js';
import * as market from '../site/predict/market.js';
import { litShape } from '../site/predict/moon.js';
import { describeBet } from '../site/predict/words.js';

const {
  B, GAME_LENGTH, START_MONEY, betTo, brierScore, chanceAt, cost, extendStreak, newGame, nextQuestion, oddsOfYes,
  percentOf, placeBet, polarisOpens, polarisReplies, questionOf, reachOf, readStreak, settle, winnerOf,
} = market;

const NOTHING_SOLD = { yes: 0, no: 0 };
const loadFile = (name) => JSON.parse(readFileSync(new URL(`../site/data/${name}.json`, import.meta.url)));
const { questions } = loadFile('questions');

const near = (actual, expected, message) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, message ?? `${actual} should be ${expected}`);
const profit = ({ cost, paid }) => paid - cost;
const total = (numbers) => numbers.reduce((sum, number) => sum + number, 0);

// Questions made up for these tests, all with the same chance and answer.
const askAll = (chance, answer) => Array.from({ length: 60 }, (_, place) => ({ place, chance, answer }));

// Play one question from its opening bet to its answer.
const playQuestion = (game, chance) => settle(polarisReplies(placeBet(polarisOpens(game), chance)));

// --- The market maker ---

test('costs and odds match numbers worked out by hand', () => {
  // cost(0, 0) = 20 * ln(1 + 1) = 20 * 0.693147
  near(cost(NOTHING_SOLD), 13.862943611198906);
  near(oddsOfYes(NOTHING_SOLD), 0.5);
  // cost(10, 0) = 20 * ln(e^0.5 + 1) = 20 * ln(2.648721) = 20 * 0.974077
  near(cost({ yes: 10, no: 0 }), 19.481539683602133);
  // The odds are e^0.5 / (e^0.5 + 1) = 1.648721 / 2.648721
  near(oddsOfYes({ yes: 10, no: 0 }), 0.6224593312018546);
  near(oddsOfYes({ yes: 0, no: 10 }), 1 - 0.6224593312018546);
});

test('moving the odds from 50% to 80% matches numbers worked out by hand', () => {
  const bet = betTo(0.8, NOTHING_SOLD);
  assert.equal(bet.side, 'yes');
  near(bet.shares, 27.725887222397812); // 20 * ln(0.8 / 0.2) = 20 * ln 4
  near(bet.cost, 18.325814637483102); // 20 * ln(0.5 / 0.2) = 20 * ln 2.5
  // If yes, it makes 27.73 - 18.33 = $9.40, which is 20 * ln(0.8 / 0.5).
  near(bet.shares - bet.cost, 9.400072584914712);
});

test('huge numbers of shares never overflow', () => {
  assert.equal(Math.exp(1e6 / B), Infinity); // so the plain formula would give up
  assert.equal(cost({ yes: 1e6, no: 0 }), 1e6);
  assert.equal(cost({ yes: 1e6, no: 1e6 }), 1e6 + B * Math.LN2);
  assert.equal(oddsOfYes({ yes: 1e6, no: 0 }), 1);
  assert.equal(oddsOfYes({ yes: 0, no: 1e6 }), 0);
});

const CHANCES = [0.01, 0.011, 0.05, 0.187, 0.33, 0.5, 0.501, 0.72, 0.95, 0.989, 0.99];

test('a bet lands the odds exactly on the chance, and pays b * ln(q / p) or b * ln((1 - q) / (1 - p))', () => {
  for (const p of CHANCES) {
    const sold = betTo(p, NOTHING_SOLD)?.after ?? NOTHING_SOLD;
    for (const q of CHANCES) {
      const bet = betTo(q, sold);
      if (p === q) {
        assert.equal(bet, null);
        continue;
      }
      assert.equal(bet.side, q > p ? 'yes' : 'no');
      assert.ok(bet.cost > 0 && bet.cost < bet.shares);
      near(oddsOfYes(bet.after), q);
      near((bet.side === 'yes' ? bet.shares : 0) - bet.cost, B * Math.log(q / p));
      near((bet.side === 'no' ? bet.shares : 0) - bet.cost, B * Math.log((1 - q) / (1 - p)));
    }
  }
});

test('the market maker keeps what traders pay in minus what they are paid, and never loses over b * ln 2', () => {
  const random = seededRandom(4);
  let worst = 0;
  for (let round = 0; round < 3000; round++) {
    let sold = NOTHING_SOLD;
    let paidIn = 0;
    const owed = { yes: 0, no: 0 };
    for (let trade = 0; trade < 8; trade++) {
      const bet = betTo(0.01 + random() * 0.98, sold);
      if (!bet) continue;
      sold = bet.after;
      paidIn += bet.cost;
      owed[bet.side] += bet.shares;
      // After every trade, for both answers. The odds alone say what it keeps.
      const odds = oddsOfYes(sold);
      const keepsIfYes = paidIn - owed.yes;
      const keepsIfNo = paidIn - owed.no;
      near(keepsIfYes, B * Math.log(0.5 / odds));
      near(keepsIfNo, B * Math.log(0.5 / (1 - odds)));
      worst = Math.min(worst, keepsIfYes, keepsIfNo);
    }
  }
  assert.ok(worst > -B * Math.LN2, `it lost ${-worst}`);
  assert.ok(worst < -B * 0.66, 'the bets should come close to that limit, or this proves little');
});

// --- A game ---

test('a whole question matches numbers worked out by hand', () => {
  // Polaris moves 50% to 80%, you move it back to 50%, and Polaris returns to 80%.
  // Every one of those bets is for 20 * ln 4 = 27.73 shares. Yours costs
  // 20 * ln(0.8 / 0.5) = $9.40, and each of Polaris's costs $18.33.
  const ifNo = playQuestion(newGame(askAll(0.8, false), 1), 0.5);
  near(profit(ifNo.rounds[0].you), 27.725887222397812 - 9.400072584914712);
  near(profit(ifNo.rounds[0].polaris), -2 * 18.325814637483102);
  near(ifNo.money, 100 + 18.3258146374831);

  const ifYes = playQuestion(newGame(askAll(0.8, true), 1), 0.5);
  near(profit(ifYes.rounds[0].you), -9.400072584914712);
  near(profit(ifYes.rounds[0].polaris), 2 * (27.725887222397812 - 18.325814637483102));
  near(ifYes.money, 100 - 9.400072584914712);
});

test('agreeing with Polaris is no bet, costs nothing, and gets no reply', () => {
  for (const chance of [0.011, 0.187, 0.5, 0.989]) {
    const game = playQuestion(newGame(askAll(chance, true), 1), chance);
    assert.deepEqual(game.rounds[0].you, { chance, cost: 0, paid: 0 });
    assert.equal(game.money, START_MONEY);
    assert.equal(game.bets.length, chance === 0.5 ? 0 : 1); // only Polaris's opening bet
  }
});

test('Polaris bets the odds back, so it loses what you win and wins what you lose', () => {
  for (const answer of [true, false]) {
    for (const yours of CHANCES) {
      const start = newGame(askAll(0.62, answer), 1);
      const opened = polarisOpens(start);
      near(oddsOfYes(opened.sold), 0.62);
      const bet = placeBet(opened, yours);
      near(oddsOfYes(bet.sold), yours);
      const closed = polarisReplies(bet);
      near(oddsOfYes(closed.sold), 0.62);
      const { you, polaris } = settle(closed).rounds[0];
      const alone = profit(playQuestion(start, 0.62).rounds[0].polaris); // its opening bet only
      near(profit(you) + profit(polaris), alone);
    }
  }
});

test('a move leaves the old game as it was', () => {
  const opened = polarisOpens(newGame(questions, 5));
  const before = structuredClone(opened);
  settle(polarisReplies(placeBet(opened, 0.6)));
  assert.deepEqual(opened, before);
});

test('every move is turned away in every state but its own', () => {
  const opening = newGame(questions, 9);
  const betting = polarisOpens(opening);
  const replying = placeBet(betting, 0.4);
  const closed = polarisReplies(replying);
  const settled = settle(closed);
  let over = settled;
  while (over.state !== 'over') {
    over = nextQuestion(over);
    if (over.state === 'opening') over = playQuestion(over, 0.5);
  }
  const states = { opening, betting, replying, closed, settled, over };
  const moves = {
    opening: polarisOpens,
    betting: (game) => placeBet(game, 0.4),
    replying: polarisReplies,
    closed: settle,
    settled: nextQuestion,
  };
  for (const [state, game] of Object.entries(states)) {
    assert.equal(game.state, state);
    for (const [allowedIn, move] of Object.entries(moves)) {
      if (state === allowedIn) assert.doesNotThrow(() => move(game));
      else assert.throws(() => move(game), /You can't do that now\. .+/, `${allowedIn} move while ${state}`);
    }
  }
  assert.throws(() => placeBet(replying, 0.4), /Polaris gets to reply/); // betting twice
  assert.throws(() => settle(betting), /your turn to bet/); // settling before betting
  assert.throws(() => polarisOpens(over), /game is over/); // moving after the end
});

test('a chance has to be a number from 1% to 99%', () => {
  const game = polarisOpens(newGame(questions, 2));
  for (const chance of [0, 1, 0.0099, 0.9901, -0.5, 50, NaN, Infinity, '0.5', null, undefined]) {
    assert.throws(() => placeBet(game, chance), /from 1% to 99%/, `${chance}`);
  }
});

test('you can never bet more than you have, and the slider stops just before that', () => {
  const random = seededRandom(8);
  let stopped = 0;
  for (let i = 0; i < 2000; i++) {
    const polaris = 0.011 + random() * 0.978;
    const game = { ...polarisOpens(newGame(askAll(polaris, true), i)), money: random() * 60 };
    const { lowest, highest } = reachOf(game);
    assert.ok(1 <= lowest && lowest <= percentOf(polaris) && percentOf(polaris) <= highest && highest <= 99);
    for (const percent of [lowest, highest]) {
      assert.ok(placeBet(game, chanceAt(percent, questionOf(game))).money >= 0);
    }
    for (const percent of [lowest - 1, highest + 1]) {
      if (percent < 1 || percent > 99) continue;
      stopped += 1;
      assert.throws(() => placeBet(game, percent / 100), /costs more than you have/);
    }
  }
  assert.ok(stopped > 1000);
});

test('with no money left, all you can do is agree', () => {
  // 0.145 * 100 comes out a hair under 14.5 on a computer, so it's shown as 14%.
  for (const [chance, percent] of [[0.187, 19], [0.145, 14], [0.011, 1], [0.989, 99]]) {
    const game = { ...polarisOpens(newGame(askAll(chance, true), 1)), money: 0 };
    assert.deepEqual(reachOf(game), { lowest: percent, highest: percent });
    assert.equal(placeBet(game, chanceAt(percent, questionOf(game))).money, 0);
  }
});

test('the first bet of a game can go anywhere, even against 98.9%', () => {
  for (const chance of [0.011, 0.5, 0.989]) {
    assert.deepEqual(reachOf(polarisOpens(newGame(askAll(chance, true), 1))), { lowest: 1, highest: 99 });
  }
});

test("the slider's percents stand for themselves, except the one that means Polaris's exact chance", () => {
  const question = { chance: 0.187 };
  assert.equal(chanceAt(19, question), 0.187);
  assert.equal(chanceAt(18, question), 0.18);
  assert.equal(chanceAt(20, question), 0.2);
  assert.equal(chanceAt(1, { chance: 0.011 }), 0.011);
  assert.equal(chanceAt(99, { chance: 0.989 }), 0.989);
});

// --- Picking questions ---

const daysBetween = (a, b) => Math.abs(Date.parse(a.day) - Date.parse(b.day)) / 86400000;

test('a game has 5 different questions, and no two are within a week of each other', () => {
  const seen = new Set();
  for (let seed = 0; seed < 4000; seed++) {
    const game = newGame(questions, seed);
    assert.equal(game.questions.length, GAME_LENGTH);
    game.questions.forEach((question, i) => {
      seen.add(question.day);
      for (const other of game.questions.slice(i + 1)) assert.ok(daysBetween(question, other) >= 7);
    });
  }
  assert.equal(seen.size, questions.length); // and every question gets its turn
});

test('the same seed gives the same game, and too few questions is an error', () => {
  assert.deepEqual(newGame(questions, 77), newGame(questions, 77));
  assert.notDeepEqual(newGame(questions, 77).questions, newGame(questions, 78).questions);
  assert.throws(() => newGame(questions.slice(0, 20), 1), /5 questions from different weeks/);
});

test('the real questions are in order, one a day at most, with chances the market can take', () => {
  assert.ok(questions.length >= 300);
  questions.forEach((question, i) => {
    if (i > 0) assert.ok(question.day > questions[i - 1].day);
    assert.ok(question.chance >= 0.01 && question.chance <= 0.99);
    assert.equal(typeof question.answer, 'boolean');
    assert.equal(question.clues.length, 3);
  });
});

test('the price and the hour in a question are read correctly', () => {
  assert.deepEqual(askedIn('Will any hour in the Houston zone cost more than $70?'), { price: 70, hour: null });
  assert.deepEqual(askedIn('Will any hour in the West zone cost less than \u2212$5?'), { price: -5, hour: null });
  assert.deepEqual(askedIn("Will the average price in the South zone beat the day before's $1,013.32?"), { price: 1013.32, hour: null });
  assert.deepEqual(askedIn('Will power in the West zone cost more than $18 at 2\u00a0PM?'), { price: 18, hour: 14 });
  assert.deepEqual(askedIn('Will the priciest hour in the North zone be 5\u00a0PM or later?'), { price: null, hour: 17 });
});

test("every question settles on that day's real prices", () => {
  const months = new Map();
  for (const { day, zone, question, answer } of questions) {
    const name = day.slice(0, 7);
    if (!months.has(name)) months.set(name, [loadFile(name), loadFile(`bot-${name}`)]);
    const [month, bot] = months.get(name);
    const pick = (hours, prices) => prices.filter((_, i) => hours[i].startsWith(day));
    const real = pick(month.hours, month.real[zone]);
    assert.equal(real.length, 24);
    assert.equal(pick(bot.hours, bot.zones[zone].forecast).length, 24);
    assert.ok(real.every(Number.isFinite));

    const { price, hour } = askedIn(question);
    const highest = Math.max(...real);
    const actual = question.startsWith('Will the average')
      ? total(real) / 24 > price
      : question.startsWith('Will the priciest hour')
        ? real.indexOf(highest) >= hour
        : question.startsWith('Will power')
          ? real[hour] > price
          : question.includes('more than')
            ? highest > price
            : Math.min(...real) < price;
    assert.equal(actual, answer, `${day}: ${question}`);
  }
});

// --- Thousands of games ---

test('in 5,000 random games, the money always adds up', () => {
  const random = seededRandom(12);
  for (let seed = 0; seed < 5000; seed++) {
    let game = newGame(questions, seed);
    while (game.state !== 'over') {
      game = polarisOpens(game);
      const { lowest, highest } = reachOf(game);
      const percent = lowest + Math.floor(random() * (highest - lowest + 1));
      const closed = polarisReplies(placeBet(game, chanceAt(percent, questionOf(game))));
      assert.ok(closed.money >= 0);
      game = settle(closed);
      const { answer, you, polaris } = game.rounds.at(-1);
      const kept = total(closed.bets.map((bet) => bet.cost)) - closed.sold[answer ? 'yes' : 'no'];
      near(kept + profit(you) + profit(polaris), 0); // nobody's money appears from nowhere
      assert.ok(kept > -B * Math.LN2);
      near(game.money, START_MONEY + total(game.rounds.map((round) => profit(round.you))));
      game = nextQuestion(game);
    }
    assert.equal(game.rounds.length, GAME_LENGTH);
  }
});

// --- Keeping score ---

const round = (chance, answer) => ({ answer, you: { chance }, polaris: { chance: 0.5 } });

test('Brier scores match numbers worked out by hand', () => {
  // ((0.8 - 1)^2 + (0.3 - 0)^2) / 2 = (0.04 + 0.09) / 2
  near(brierScore([round(0.8, true), round(0.3, false)], 'you'), 0.065);
  near(brierScore([round(0.8, true), round(0.3, false)], 'polaris'), 0.25); // always 50%
  assert.equal(brierScore([round(1, true), round(0, false)], 'you'), 0); // perfect
});

test('the lower Brier score wins, as shown on the page', () => {
  assert.equal(winnerOf([round(0.8, true), round(0.3, false)]), 'you'); // 0.065 against 0.250
  assert.equal(winnerOf([round(0.2, true)]), 'polaris'); // 0.640 against 0.250
  assert.equal(winnerOf([round(0.5, true)]), null);
  assert.equal(winnerOf([round(0.5002, true)]), null); // 0.2498 is shown as 0.250 too
});

test('someone who is never wrong always wins, and agreeing with Polaris always ties', () => {
  const play = (seed, call) => {
    let game = newGame(questions, seed);
    while (game.state !== 'over') game = nextQuestion(playQuestion(game, call(questionOf(game))));
    return winnerOf(game.rounds);
  };
  for (let seed = 0; seed < 2000; seed++) {
    assert.equal(play(seed, ({ answer }) => (answer ? 0.99 : 0.01)), 'you');
    assert.equal(play(seed, ({ chance }) => chance), null);
  }
});

test('the words about your bet match the side you bought, and whether it paid', () => {
  for (const chance of [0.05, 0.3, 0.5, 0.8]) {
    for (const yours of [0.04, 0.2, 0.45, 0.6, 0.97]) {
      for (const answer of [true, false]) {
        const game = playQuestion(newGame(askAll(chance, answer), 1), yours);
        const { side } = game.bets.find(({ who }) => who === 'you');
        const [settled] = game.rounds;
        assert.ok(describeBet(settled).endsWith(`so you bet on ${side}.`));
        assert.equal(profit(settled.you) > 0, answer === (side === 'yes'));
      }
    }
  }
});

test('a call under 50% can still be a bet on yes', () => {
  // Polaris says 30%, you say 45%, and the answer is no: the right side of 50%, but a lost bet.
  const [settled] = playQuestion(newGame(askAll(0.3, false), 1), 0.45).rounds;
  assert.equal(describeBet(settled), 'You said more than Polaris, so you bet on yes.');
  assert.ok(profit(settled.you) < 0);
});

test('agreeing with Polaris is no bet, so there is nothing to explain', () => {
  assert.equal(describeBet(playQuestion(newGame(askAll(0.3, false), 1), 0.3).rounds[0]), '');
});

test('a streak counts right calls in a row and remembers the best', () => {
  let streak = { current: 0, best: 0 };
  const after = (chance, answer) => (streak = extendStreak(streak, round(chance, answer)));
  assert.deepEqual(after(0.51, true), { current: 1, best: 1 });
  assert.deepEqual(after(0.2, false), { current: 2, best: 2 });
  assert.deepEqual(after(0.9, false), { current: 0, best: 2 });
  assert.deepEqual(after(0.9, true), { current: 1, best: 2 });
});

test('a call of 50% picks no side, so it ends the streak whatever happens', () => {
  const streak = { current: 3, best: 4 };
  for (const answer of [true, false]) {
    assert.deepEqual(extendStreak(streak, round(0.5, answer)), { current: 0, best: 4 });
    // 49.6% and 50.4% are shown as 50%, so they count as 50% too.
    assert.deepEqual(extendStreak(streak, round(0.496, answer)), { current: 0, best: 4 });
    assert.deepEqual(extendStreak(streak, round(0.504, answer)), { current: 0, best: 4 });
  }
});

test('a saved streak comes back, and nonsense starts from zero', () => {
  assert.deepEqual(readStreak('{"current":3,"best":7}'), { current: 3, best: 7 });
  for (const text of [null, undefined, '', '{', 'null', '[]', '7', '{"current":"3","best":7}', '{"current":-1,"best":2}',
    '{"current":9,"best":7}', '{"current":1.5,"best":7}', '{"best":7}']) {
    assert.deepEqual(readStreak(text), { current: 0, best: 0 }, `${text}`);
  }
});

// --- The moon ---

test("the lit share of the moon's area is exactly the chance", () => {
  // The shape is half a circle plus or minus half an ellipse. Their areas are
  // pi * r * r / 2 and pi * r * width / 2, so together they should be share * pi * r * r.
  const r = 100;
  for (const share of [0, 0.011, 0.25, 0.5, 0.72, 0.989, 1]) {
    const [, limb, width, height, bulge] = litShape(share, r).match(/^M0 -100A100 100 0 0 (\d) 0 100A([\d.]+) (\d+) 0 0 (\d) 0 -100Z$/);
    assert.equal(limb, '0'); // the light starts at the left edge
    assert.equal(Number(height), r);
    const signedWidth = bulge === '0' ? Number(width) : -Number(width);
    near((Math.PI * r * r) / 2 + (Math.PI * r * signedWidth) / 2, share * Math.PI * r * r, `share ${share}`);
  }
});

// --- Reloading the page ---

test('a game that is reloaded after every step ends the same as one that never is', () => {
  const reload = (game) => JSON.parse(JSON.stringify(game)); // how the browser keeps it
  for (let seed = 0; seed < 40; seed++) {
    const random = seededRandom(seed);
    let game = newGame(questions, seed);
    let reloaded = reload(game);
    const step = (move) => {
      game = move(game);
      reloaded = reload(move(reloaded));
      assert.deepEqual(reloaded, game);
    };
    while (game.state !== 'over') {
      step(polarisOpens);
      const { lowest, highest } = reachOf(game);
      const chance = chanceAt(Math.round(lowest + random() * (highest - lowest)), questionOf(game));
      [(now) => placeBet(now, chance), polarisReplies, settle, nextQuestion].forEach(step);
    }
    assert.equal(winnerOf(reloaded.rounds), winnerOf(game.rounds));
  }
});
