// Checks the rules of Predict. Run with: node --test "tests/*.mjs"

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { formatPrice } from '../site/js/scale.js';
import { seededRandom } from '../site/js/random.js';
import { askedIn } from '../site/predict/day.js';
import {
  B, GAME_LENGTH, betTo, brierScore, closerOf, cost, missOf, newGame, nextQuestion, oddsOfYes, placeBet, polarisBets,
  questionOf, settle, totalMade, winnerOf, yourStakes,
} from '../site/predict/market.js';
import { litShape } from '../site/predict/moon.js';
import { addCall, isSaved, LEVELS, loadRecord, readRecord, saveRecord } from '../site/predict/record.js';
import { describeCloser, describeLesson, HIDDEN_DAY, HINT, NO, teachShares, YES } from '../site/predict/words.js';

const NOTHING_SOLD = { yes: 0, no: 0 };
const at = (name) => new URL(`../site/data/${name}.json`, import.meta.url);
const loadFile = (name) => JSON.parse(readFileSync(at(name)));

// The real questions are exported from the downloads, so they're not in the repo.
const hasQuestions = existsSync(at('questions'));
const { questions } = hasQuestions ? loadFile('questions') : { questions: [] };
const needsQuestions = { skip: !hasQuestions };

const near = (actual, expected, message) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, message ?? `${actual} should be ${expected}`);
const total = (numbers) => numbers.reduce((sum, number) => sum + number, 0);
const PERCENTS = Array.from({ length: 99 }, (_, i) => i + 1);

// Questions made up for these tests, all with the same chance and answer
const askAll = (chance, answer) => Array.from({ length: 60 }, (_, place) => ({ place, chance, answer, before: null }));

// One question, from your call to its answer
const playQuestion = (game, percent) => settle(polarisBets(placeBet(game, percent)));
const playOne = (yours, chance, answer) => playQuestion(newGame(askAll(chance, answer), 1), yours).rounds[0];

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

// --- One question ---

test('a whole question matches numbers worked out by hand', () => {
  // You say 80%. If yes, you make 20 * ln(0.8 / 0.5) = $9.40. If no, 20 * ln(0.2 / 0.5) = -$18.33.
  // Polaris says 90%, so it only adds 20 * ln(0.9 / 0.8) = $2.36, or 20 * ln(0.1 / 0.2) = -$13.86.
  assert.deepEqual(playOne(80, 0.9, true), { answer: true, you: { percent: 80, made: 940 }, polaris: { percent: 90, made: 236 } });
  assert.deepEqual(playOne(80, 0.9, false), { answer: false, you: { percent: 80, made: -1833 }, polaris: { percent: 90, made: -1386 } });
  // If it says 50% instead, it undoes your whole bet, so it loses exactly what you win.
  assert.deepEqual(playOne(80, 0.5, true).polaris, { percent: 50, made: -940 });
  assert.deepEqual(playOne(80, 0.5, false).polaris, { percent: 50, made: 1833 });
});

test('a call of 50% is no bet, and neither is agreeing with you', () => {
  for (const answer of [true, false]) {
    for (const chance of [0.011, 0.5, 0.989]) assert.equal(playOne(50, chance, answer).you.made, 0);
    for (const percent of [1, 19, 50, 99]) assert.equal(playOne(percent, percent / 100, answer).polaris.made, 0);
  }
});

test("what you make never depends on Polaris's call, and it's what the page said before you locked in", () => {
  for (const percent of PERCENTS) {
    const { ifYes, ifNo } = yourStakes(percent);
    for (const chance of CHANCES) {
      assert.equal(playOne(percent, chance, true).you.made, ifYes);
      assert.equal(playOne(percent, chance, false).you.made, ifNo);
    }
  }
});

test('on average, you make the most by saying what you really think', () => {
  for (const truth of PERCENTS) {
    const average = (percent) => (truth * yourStakes(percent).ifYes + (100 - truth) * yourStakes(percent).ifNo) / 100;
    const best = PERCENTS.reduce((most, percent) => (average(percent) > average(most) ? percent : most));
    // Money comes in whole cents, so a call 1 or 2 away can win by a fraction of one.
    assert.ok(Math.abs(best - truth) <= 2, `${truth}% true, but ${best}% makes the most`);
    assert.ok(average(best) - average(truth) < 1);
  }
});

test('Polaris is paid when it was closer than you, and pays when you were', () => {
  for (const percent of PERCENTS) {
    for (const its of PERCENTS) {
      for (const answer of [true, false]) {
        const round = playOne(percent, its / 100, answer);
        const closer = closerOf(round);
        const expected = { you: -1, polaris: 1 }[closer] ?? 0;
        assert.equal(Math.sign(round.polaris.made), expected, `you ${percent}%, Polaris ${its}%, ${answer}`);
        assert.equal(describeCloser(round), { you: 'You were closer.', polaris: 'Polaris was closer.' }[closer] ?? 'You were equally close.');
      }
    }
  }
});

// --- Moves ---

test('a move leaves the old game as it was', needsQuestions, () => {
  const game = newGame(questions, 5);
  const before = structuredClone(game);
  nextQuestion(playQuestion(game, 60));
  assert.deepEqual(game, before);
});

test('every move is turned away in every state but its own', needsQuestions, () => {
  const asking = newGame(questions, 9);
  const placed = placeBet(asking, 40);
  const revealed = polarisBets(placed);
  const settled = settle(revealed);
  let over = settled;
  while (over.state !== 'over') {
    over = nextQuestion(over);
    if (over.state === 'asking') over = playQuestion(over, 50);
  }
  const states = { asking, placed, revealed, settled, over };
  const moves = { asking: (game) => placeBet(game, 40), placed: polarisBets, revealed: settle, settled: nextQuestion };
  for (const [state, game] of Object.entries(states)) {
    assert.equal(game.state, state);
    for (const [allowedIn, move] of Object.entries(moves)) {
      if (state === allowedIn) assert.doesNotThrow(() => move(game));
      else assert.throws(() => move(game), /You can't do that now\. .+/, `${allowedIn} move while ${state}`);
    }
  }
  assert.throws(() => polarisBets(asking), /your turn to answer/); // Polaris can't go first
  assert.throws(() => settle(placed), /Polaris hasn't said its chance/); // and the answer can't come before it
  assert.throws(() => placeBet(revealed, 40), /the next step is the answer/); // nor can you change your mind after it
  assert.throws(() => placeBet(over, 40), /game is over/);
});

test('nothing about Polaris is in the game until you have answered', needsQuestions, () => {
  const game = newGame(questions, 3);
  assert.deepEqual([game.bets, game.sold], [[], NOTHING_SOLD]);
  const placed = placeBet(game, 65);
  assert.equal(placed.bets.length, 1);
  near(oddsOfYes(placed.sold), 0.65);
  const revealed = polarisBets(placed);
  assert.equal(revealed.bets[1].percent, Math.round(questionOf(game).chance * 100));
  near(oddsOfYes(revealed.sold), revealed.bets[1].percent / 100);
});

test('a call has to be a whole percent from 1 to 99', needsQuestions, () => {
  const game = newGame(questions, 2);
  for (const percent of [0, 100, 0.5, 50.5, -5, NaN, Infinity, '50', null, undefined]) {
    assert.throws(() => placeBet(game, percent), /whole percent from 1 to 99/, `${percent}`);
  }
});

// --- Picking questions ---

const daysBetween = (a, b) => Math.abs(Date.parse(a.day) - Date.parse(b.day)) / 86400000;

test('a game has 5 different questions, and no two are within a week of each other', needsQuestions, () => {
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

test('the same seed gives the same game, and too few questions is an error', needsQuestions, () => {
  assert.deepEqual(newGame(questions, 77), newGame(questions, 77));
  assert.notDeepEqual(newGame(questions, 77).questions, newGame(questions, 78).questions);
  assert.throws(() => newGame(questions.slice(0, 20), 1), /5 questions from different weeks/);
});

// --- The real questions ---

const comparesDays = ({ question }) => question.startsWith('Will the average');

test('the real questions are in order, one a day at most, and Polaris is never sure of the answer', needsQuestions, () => {
  assert.ok(questions.length >= 300);
  questions.forEach((question, i) => {
    if (i > 0) assert.ok(question.day > questions[i - 1].day);
    assert.ok(question.chance >= 0.15 && question.chance <= 0.85);
    assert.equal(typeof question.answer, 'boolean');
    assert.equal(question.before === null, comparesDays(question));
    assert.equal(question.clues.length, 3);
    for (const { fact, name, more } of question.clues) assert.ok(fact && name && more.endsWith('.'));
  });
});

test('before your first move, no question puts more than 25 words on the screen', needsQuestions, () => {
  const wordsIn = (texts) => texts.join(' ').trim().split(/\s+/).length;
  assert.equal(wordsIn(['Will it', '5\u00a0PM?']), 4);
  for (const { question, clues } of questions) {
    const seen = [HIDDEN_DAY, question, ...clues.flatMap(({ fact, name }) => [fact, name]), HINT, NO, YES];
    assert.ok(wordsIn(seen) <= 25, `${wordsIn(seen)}: ${seen.join(' ')}`);
  }
});

test('the price and the hour in a question are read correctly', needsQuestions, () => {
  assert.deepEqual(askedIn('Will power ever cost over $70?'), { price: 70, hour: null });
  assert.deepEqual(askedIn('Will power ever cost under \u2212$5?'), { price: -5, hour: null });
  assert.deepEqual(askedIn("Will the average price beat the day before's $1,013.32?"), { price: 1013.32, hour: null });
  assert.deepEqual(askedIn('Will power cost over $18 at 2\u00a0PM?'), { price: 18, hour: 14 });
  assert.deepEqual(askedIn('Will prices peak before 5\u00a0PM?'), { price: null, hour: 17 });
});

// A day's 24 prices from the site's own monthly files
const months = new Map();
function pricesOn(day, zone, file = 'real') {
  const name = file === 'real' ? day.slice(0, 7) : `bot-${day.slice(0, 7)}`;
  if (!months.has(name)) months.set(name, loadFile(name));
  const month = months.get(name);
  const all = file === 'real' ? month.real[zone] : month.zones[zone].forecast;
  return all.filter((_, i) => month.hours[i].startsWith(day));
}
const dayBefore = (day) => new Date(Date.parse(day) - 86400000).toISOString().slice(0, 10);

// Answer a question again from its own words and a day's real prices.
function answerFrom({ question }, real) {
  const { price, hour } = askedIn(question);
  const [highest, lowest] = [Math.max(...real), Math.min(...real)];
  if (question.startsWith('Will the average')) return total(real) / 24 > price;
  if (question.startsWith('Will prices peak before')) return real.indexOf(highest) < hour;
  if (question.startsWith('Will power ever cost over')) return highest > price;
  if (question.startsWith('Will power ever cost under')) return lowest < price;
  assert.match(question, /^Will power cost over \S+ at /);
  return real[hour] > price;
}

test("every question settles on that day's real prices, and so does the day before's answer", needsQuestions, () => {
  for (const one of questions) {
    const { day, zone, question, answer, before } = one;
    const [real, earlier] = [day, dayBefore(day)].map((date) => pricesOn(date, zone));
    for (const prices of [real, earlier]) assert.ok(prices.length === 24 && prices.every(Number.isFinite));
    assert.equal(pricesOn(day, zone, 'forecast').length, 24);
    assert.equal(answerFrom(one, real), answer, `${day}: ${question}`);
    if (before !== null) assert.equal(answerFrom(one, earlier), before, `the day before ${day}: ${question}`);
  }
});

test("a clue about the day before is that day's real price", needsQuestions, () => {
  let checked = 0;
  for (const { day, zone, question, clues } of questions) {
    const [{ fact, name }] = clues;
    const earlier = pricesOn(dayBefore(day), zone);
    const { hour } = askedIn(question);
    const highest = Math.max(...earlier);
    const expected = {
      "day before's high": () => formatPrice(highest),
      "day before's low": () => formatPrice(Math.min(...earlier)),
      'day before': () => formatPrice(earlier[hour]),
      "day before's peak": () => clockName(earlier.indexOf(highest)),
    }[name];
    if (!expected) continue;
    assert.equal(fact, expected(), `${day}: ${name}`);
    checked += 1;
  }
  assert.equal(checked, questions.filter((question) => !comparesDays(question)).length);
});

const clockName = (hour) => ({ 0: 'midnight', 12: 'noon' })[hour] ?? `${hour % 12}\u00a0${hour < 12 ? 'AM' : 'PM'}`;

// --- Thousands of games ---

test('in 5,000 random games, the money always adds up', needsQuestions, () => {
  const random = seededRandom(12);
  for (let seed = 0; seed < 5000; seed++) {
    let game = newGame(questions, seed);
    while (game.state !== 'over') {
      const revealed = polarisBets(placeBet(game, 1 + Math.floor(random() * 99)));
      game = settle(revealed);
      const { answer, you, polaris } = game.rounds.at(-1);
      // The market maker sold these shares at these odds, so it kept b * ln(0.5 / odds of what happened).
      const odds = oddsOfYes(revealed.sold);
      const kept = B * Math.log(0.5 / (answer ? odds : 1 - odds)) * 100;
      assert.ok(Math.abs(you.made + polaris.made + kept) <= 1.001, 'nobody makes money from nowhere'); // two amounts, rounded to a cent
      assert.ok(Number.isInteger(you.made) && Number.isInteger(polaris.made));
      game = nextQuestion(game);
    }
    assert.equal(game.rounds.length, GAME_LENGTH);
    assert.equal(totalMade(game.rounds, 'you'), total(game.rounds.map((round) => round.you.made)));
  }
});

// --- Keeping score ---

const round = (yours, answer, its = 50) => ({ answer, you: { percent: yours, made: 0 }, polaris: { percent: its, made: 0 } });

test('Brier scores match numbers worked out by hand', () => {
  near(missOf(80, true), 0.04); // (0.8 - 1)^2
  near(missOf(30, false), 0.09); // (0.3 - 0)^2
  near(brierScore([round(80, true), round(30, false)], 'you'), 0.065); // their average
  near(brierScore([round(80, true), round(30, false)], 'polaris'), 0.25); // always 50%
  assert.equal(brierScore([round(100, true), round(0, false)], 'you'), 0); // perfect
});

test('the lower Brier score wins, as shown on the page', () => {
  assert.equal(winnerOf([round(80, true), round(30, false)]), 'you'); // 0.065 against 0.250
  assert.equal(winnerOf([round(20, true)]), 'polaris'); // 0.640 against 0.250
  assert.equal(winnerOf([round(50, true)]), null);
  assert.equal(winnerOf([round(50.02, true)]), null); // 0.2498 is shown as 0.250 too
});

test('someone who is never wrong always wins, and agreeing with Polaris always ties', needsQuestions, () => {
  const play = (seed, call) => {
    let game = newGame(questions, seed);
    while (game.state !== 'over') game = nextQuestion(playQuestion(game, call(questionOf(game))));
    return winnerOf(game.rounds);
  };
  for (let seed = 0; seed < 2000; seed++) {
    assert.equal(play(seed, ({ answer }) => (answer ? 99 : 1)), 'you');
    assert.equal(play(seed, ({ chance }) => Math.round(chance * 100)), null);
  }
});

// --- What to learn from a game ---

// A finished game from [your call, Polaris's call, the answer, the answer the day before]
const finished = (...calls) => ({
  rounds: calls.map(([yours, its, answer]) => round(yours, answer, its)),
  questions: calls.map(([, , , before = null]) => ({ before })),
});
const EVEN = [50, 50, true]; // you both shrugged
const lessonOf = (...calls) => describeLesson(finished(...calls));

test('a win points at the day that won it', () => {
  assert.equal(
    lessonOf(EVEN, [80, 60, true], [70, 65, true], EVEN, EVEN),
    'Keep reading clues the way you did on day 2: you said 80%, Polaris said 60%, and the answer was yes.',
  );
  // You never took a side, and won because Polaris was sure and wrong.
  assert.equal(
    lessonOf(EVEN, EVEN, [50, 90, false], EVEN, EVEN),
    "Stay near 50% when you aren't sure: on day 3 you said 50%, Polaris said 90%, and the answer was no.",
  );
});

test('a loss names the habit that would have helped the most, and the day it would have', () => {
  assert.equal(
    lessonOf(EVEN, [95, 60, false], EVEN, [80, 60, false], EVEN),
    'Save your surest calls for your strongest clues: on day 2 you said 95%, and the answer was no.',
  );
  assert.equal(
    lessonOf([55, 60, true], [55, 90, true], EVEN, [45, 20, false], EVEN),
    'Go further when the clues are strong: on day 2 you said 55%, Polaris said 90%, and the answer was yes.',
  );
  assert.equal(
    lessonOf(EVEN, EVEN, EVEN, [70, 40, false, false], EVEN),
    'Start from the day before: for day 4 that was a no, you said 70%, and it was no again.',
  );
  // Nothing would have helped much, so look at the biggest difference.
  assert.equal(
    lessonOf([45, 40, false], EVEN, EVEN, EVEN, EVEN),
    'Look where you and Polaris differ most: on day 1 you said 45%, Polaris said 40%, and the answer was no.',
  );
});

test('in 5,000 random games, the lesson is one sentence, and what it says about that day is true', needsQuestions, () => {
  const random = seededRandom(21);
  const starts = new Set();
  for (let seed = 0; seed < 5000; seed++) {
    let game = newGame(questions, seed);
    const spread = random() * 49; // some players stay near 50%, and some go all the way
    while (game.state !== 'over') game = nextQuestion(playQuestion(game, Math.round(50 + (random() * 2 - 1) * spread)));
    const lesson = describeLesson(game);
    assert.match(lesson, /^[A-Z][^.]+\.$/, lesson);
    assert.ok(lesson.split(' ').length <= 25 && !/NaN|undefined|null/.test(lesson), lesson);
    const day = Number(lesson.match(/day (\d)/)[1]) - 1;
    const { answer, you, polaris } = game.rounds[day];
    assert.ok(lesson.includes(`you said ${you.percent}%`), lesson);
    if (lesson.includes('Polaris said')) assert.ok(lesson.includes(`Polaris said ${polaris.percent}%`), lesson);
    assert.ok(lesson.endsWith(`was ${answer ? 'yes' : 'no'}.`) || lesson.endsWith(`was ${answer ? 'yes' : 'no'} again.`), lesson);
    if (lesson.endsWith('again.')) assert.equal(game.questions[day].before, answer);
    starts.add(lesson.split(/[:,]| the way| when/)[0]);
  }
  assert.equal(starts.size, 6, [...starts].join(' | ')); // every kind of lesson comes up
});

test('the first bet says what you are buying', () => {
  assert.equal(teachShares(51), "You're buying yes shares. Each pays $1 if it's yes.");
  assert.equal(teachShares(49), "You're buying no shares. Each pays $1 if it's no.");
});

// --- Your calls over many games ---

test('calls are counted by how sure they were, whichever side they took', () => {
  const nothing = readRecord(null);
  assert.deepEqual(nothing, LEVELS.map((level) => ({ level, calls: 0, happened: 0 })));
  const after = (...calls) => calls.reduce((record, [percent, answer]) => addCall(record, round(percent, answer)), nothing);
  const row = (record, level) => record.find((one) => one.level === level);
  assert.deepEqual(row(after([70, true]), 70), { level: 70, calls: 1, happened: 1 });
  assert.deepEqual(row(after([30, false]), 70), { level: 70, calls: 1, happened: 1 }); // 30% yes is 70% no
  assert.deepEqual(row(after([30, true], [72, false], [66, true]), 70), { level: 70, calls: 3, happened: 1 });
  assert.deepEqual(row(after([99, true], [2, true]), 90), { level: 90, calls: 2, happened: 1 }); // nothing goes past 90
  assert.deepEqual(after([50, true], [54, false], [46, true]), nothing); // hardly a call
  assert.deepEqual(row(after([55, true], [45, false]), 60), { level: 60, calls: 2, happened: 2 });
});

test('a saved record comes back, and nonsense starts from nothing', () => {
  const good = LEVELS.map((level) => ({ level, calls: 7, happened: 3 }));
  assert.deepEqual(readRecord(JSON.stringify(good)), good);
  const broken = (change) => JSON.stringify(good.map((row, i) => (i === 1 ? { ...row, ...change } : row)));
  for (const text of [null, undefined, '', '{', 'null', '[]', '7', '{"level":60}', JSON.stringify(good.slice(1)),
    JSON.stringify([...good, good[0]]), broken({ level: 65 }), broken({ calls: '7' }), broken({ calls: -1 }),
    broken({ happened: 8 }), broken({ happened: 1.5 }), broken({ calls: null })]) {
    assert.ok(readRecord(text).every(({ calls }) => calls === 0), `${text}`);
  }
});

test('if the browser refuses to store anything, your calls last until the page closes', () => {
  const kept = new Map();
  globalThis.localStorage = { getItem: (name) => kept.get(name) ?? null, setItem: (name, text) => kept.set(name, text) };
  const once = addCall(loadRecord(), round(80, true));
  saveRecord(once);
  assert.deepEqual(loadRecord(), once);
  assert.ok(isSaved());
  const refuse = () => {
    throw new Error('storage is off');
  };
  globalThis.localStorage = { getItem: refuse, setItem: refuse };
  const twice = addCall(once, round(80, true));
  saveRecord(twice);
  assert.deepEqual(loadRecord(), twice);
  assert.ok(!isSaved());
  delete globalThis.localStorage;
});

// --- The moon ---

test("the lit share of the moon's area is exactly the chance", () => {
  // The shape is half a circle plus or minus half an ellipse. Their areas are
  // pi * r * r / 2 and pi * r * width / 2, so together they should be share * pi * r * r.
  const r = 100;
  for (const share of [0, 0.011, 0.25, 0.5, 0.72, 0.989, 1]) {
    const [, width, height, bulge] = litShape(share, r).match(/^M0 -100A([\d.]+) (\d+) 0 0 (\d) 0 100A100 100 0 0 1 0 -100Z$/);
    assert.equal(Number(height), r);
    const signedWidth = bulge === '1' ? Number(width) : -Number(width); // 1 curves out to the right, past the middle
    near((Math.PI * r * r) / 2 + (Math.PI * r * signedWidth) / 2, share * Math.PI * r * r, `share ${share}`);
  }
});

// --- Reloading the page ---

test('a game that is reloaded after every step ends the same as one that never is', needsQuestions, () => {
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
      const percent = 1 + Math.floor(random() * 99);
      [(now) => placeBet(now, percent), polarisBets, settle, nextQuestion].forEach(step);
    }
    assert.equal(winnerOf(reloaded.rounds), winnerOf(game.rounds));
    assert.equal(describeLesson(reloaded), describeLesson(game));
  }
});
