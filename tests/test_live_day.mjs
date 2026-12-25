// Checks Live Day, the Daily Challenge and the spread game: what they know, what they say, and
// where the money came from. The market itself is checked in test_market.mjs and test_day.mjs.
// Run with: node --test "tests/*.mjs"
//
// Prices from the data files are in dollars. Money in a game is in whole cents.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { seededRandom } from '../site/js/random.js';
import { squeeze } from '../site/js/scale.js';
import { openDay, realAverage, seenBy, whatIsKnown } from '../site/market/day.js';
import { addUpEveryone, HIGHEST, LIMIT, LOWEST, playOut } from '../site/market/market.js';
import { pricesFrom, RIVALS } from '../site/market/rules.js';
import { namesAt, seedOf, sumUp, TABLE, YOU } from '../site/market/year.js';
import { LABELS, roundPrices } from '../site/trade/chart.js';
import { cardOf, challengeOf, keepTry, keptTry, numberOf, todayInTexas } from '../site/trade/daily.js';
import {
  biggestMoment, isOver, knownNow, knownSoFar, marksOf, newGame, packed, playTurn, standings, startingPrices, turnsOver,
  unpacked, whereItCameFrom, worthNow,
} from '../site/trade/game.js';
import { fitPrices, typePrice } from '../site/trade/handles.js';
import {
  accountOf, describeTurn, endOf, hoursOf, lessonFrom, linesNow, momentOf, openingLines, readPrice, resultOf, revealOf, signed,
  signedWhole, spreadLesson, styleOf,
} from '../site/trade/words.js';
import { flat, noisy, pretend, pretendDays } from './pretend_days.mjs';

const read = (name) => JSON.parse(readFileSync(new URL(`../site/data/${name}.json`, import.meta.url), 'utf8'));
const hasDays = existsSync(new URL('../site/data/play.json', import.meta.url));
const needsDays = { skip: !hasDays };

const sum = (numbers) => numbers.reduce((total, number) => total + number, 0);
const TOWN = { city: 'Dallas' };
const NOBODY = { buy: LOWEST, sell: HIGHEST }; // nobody trades at these
const DAYS = pretendDays(60);

// Play on with a way of choosing prices, until the day is over or so many turns are.
function play(game, choose, until = Infinity) {
  while (!isOver(game) && turnsOver(game) < until) game = playTurn(game, choose(game));
  return game;
}

const around = (share) => (game) => {
  const known = knownNow(game);
  const middle = (known.low + known.high) * 50;
  const half = Math.max(1, Math.round(known.size * 100 * share));
  return { buy: Math.round(middle) - half, sell: Math.round(middle) + half };
};

// --- One game small enough to check by hand ---
//
// The auction says $20 for every hour, so a contract looks worth $20. The first 3 hours really
// cost $28, and every later one $20. So after the first turn a contract is worth
// (3 x $28 + 21 x $20) / 24 = $21, and nothing changes after that.
//
// You post $19 and $22 while it's worth $20. Two visitors sell to you at $19 and one buys from
// you at $22. That's $1 + $1 + $2 = $4 from your gap. You hold one contract while its worth goes
// from $20 to $21, which makes $1 more. So you end with $5: you paid 2 x $19, got $22, and your
// last contract pays $21.
const TINY = pretend({ real: [28, 28, 28, ...flat(20, 21)] });

function tinyGame() {
  const game = newGame(TINY, { rivals: [] });
  const values = [1500, 1500, 3000]; // in cents. Everyone after them thinks it's worth $20.
  const visitors = game.market.visitors.map((visitor, i) => ({ ...visitor, informed: i === 2, value: values[i] ?? 2000 }));
  return { ...game, market: { ...game.market, visitors } };
}

test('a tiny game, by hand', () => {
  const first = playTurn(tinyGame(), { buy: 1900, sell: 2200 });
  assert.equal(worthNow(first), 500);
  assert.deepEqual(first.market.traders[YOU], { name: 'You', cash: -1600, contracts: 1, openCost: 1900, closedGain: 300 });

  const end = play(first, () => NOBODY);
  assert.equal(end.market.real, 2100);
  assert.equal(worthNow(end), 500);
  const { turns, gap, move } = whereItCameFrom(end);
  assert.deepEqual(turns[0], { turn: 0, trades: 3, gap: 400, held: 1, moved: 100, move: 100 });
  assert.deepEqual([gap, move], [400, 100]);
  assert.deepEqual(marksOf(end), [1, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(accountOf(end), { gap: 400, move: 100, profit: 500, informed: { trades: 1, gain: 100 } });

  const moment = momentOf(end);
  assert.equal(`${moment.text} ${moment.amount}`, 'Midnight to 3 AM: your gap earned the most, from 3 trades. +$4.00');
  assert.equal(resultOf(end), 'You finished with +$5.00');
  assert.equal(revealOf(end, TOWN), 'It was Thursday, April 3, 2025, and power averaged $21.00.');
});

// --- Money ---

test('the gap and the moves add up to the profit, to the cent, for everyone in every game', () => {
  const random = seededRandom(5);
  let trades = 0;
  for (let i = 0; i < 300; i++) {
    const day = noisy(i, [24, 23, 25][i % 3]);
    const turns = i % 2 ? 8 : 4;
    const choose = around(0.05 + random() * 0.4);
    let game = newGame(day, { seed: i, turns });
    while (!isOver(game)) {
      game = playTurn(game, choose(game));
      game.market.traders.forEach((_, trader) => {
        const { gap, move } = whereItCameFrom(game, trader);
        assert.equal(gap + move, worthNow(game, trader));
      });
      const { cash, contracts } = addUpEveryone(game.market);
      assert.deepEqual([cash, contracts], [0, 0]);
    }
    for (const [trader, { profit }] of game.market.traders.entries()) {
      assert.equal(worthNow(game, trader), profit);
      assert.equal(sum(whereItCameFrom(game, trader).turns.map((turn) => turn.gap + turn.move)), profit);
    }
    assert.equal(game.market.real, realAverage(day));
    trades += game.market.visits.filter(({ trader }) => trader === YOU).length;
  }
  assert.ok(trades > 1500, `${trades} trades`); // enough for the check to mean something
});

test('a game with no trades ends at exactly $0, and still says something true', () => {
  const end = play(newGame(DAYS[0]), () => NOBODY);
  assert.equal(worthNow(end), 0);
  assert.equal(biggestMoment(end), null);
  assert.equal(momentOf(end), null);
  assert.deepEqual(marksOf(end), flat(0, 8));
  assert.deepEqual(accountOf(end), { gap: 0, move: 0, profit: 0, informed: { trades: 0, gain: 0 } });
  assert.match(resultOf(end), /with\s\$0\.00$/);
  const halfway = play(newGame(DAYS[0]), () => NOBODY, 4);
  assert.equal(linesNow(halfway, TOWN)[0], 'Nobody took your prices. Try a smaller gap.');
  assert.match(describeTurn(halfway, TOWN), /^No visitor traded with you\./);
});

test('nobody passes the limit, and the page says so when you reach it', () => {
  const greedy = play(newGame(TINY, { rivals: [] }), () => ({ buy: 9000, sell: 9001 }), 3);
  assert.equal(greedy.market.traders[YOU].contracts, LIMIT);
  assert.equal(linesNow(greedy, TOWN)[0], 'You own 10, the most you can. Lower your prices.');
  const generous = play(newGame(TINY, { rivals: [] }), () => ({ buy: -9001, sell: -9000 }), 3);
  assert.equal(generous.market.traders[YOU].contracts, -LIMIT);
  assert.equal(linesNow(generous, TOWN)[0], 'You owe 10, the most you can. Raise your prices.');
});

// --- What you can see ---

test('no peeking: everything on the screen is the same whatever the later prices are', () => {
  // Better-informed visitors do know the later prices, and they're the only ones allowed to. So
  // both games get the same visitors here, and then nothing at all may differ.
  const values = [1000, 9000, 1500, 1500, 1200, 4000, 1100];
  const withVisitors = (game) => ({
    ...game,
    market: { ...game.market, visitors: game.market.visitors.map((one, i) => ({ ...one, informed: i % 3 === 0, value: values[i % values.length] })) },
  });
  const everythingShown = (game) => ({
    knowns: knownSoFar(game), lines: turnsOver(game) > 0 && linesNow(game, TOWN), spoken: turnsOver(game) > 0 && describeTurn(game, TOWN),
    order: standings(game), account: whereItCameFrom(game), prices: game.market.prices, visits: game.market.visits,
  });
  let held = 0;
  for (const [seed, hours] of [[1, 24], [2, 23], [3, 25], [4, 24]]) {
    const day = noisy(seed, hours);
    for (const turns of [8, 4]) {
      for (let turn = 0; turn < turns; turn++) {
        const over = whatIsKnown(day, turn, turns).finished.length;
        const later = { ...day, real: day.real.map((price, hour) => (hour < over ? price : price * -3 + 900)) };
        const [honest, changed] = [day, later].map((one) => play(withVisitors(newGame(one, { turns })), around(0.1), turn));
        assert.deepEqual(everythingShown(changed), everythingShown(honest));
        held += Math.abs(honest.market.traders[YOU].contracts);
      }
      assert.deepEqual(startingPrices({ ...day, real: flat(999, hours) }, turns), startingPrices(day, turns));
    }
  }
  assert.ok(held > 40, `${held} contracts were held along the way`); // or there'd be nothing to give a later price away
});

test('each turn adds its own hours, and the last one leaves nothing to guess', () => {
  for (const hours of [23, 24, 25]) {
    const day = noisy(hours, hours);
    const end = play(newGame(day), around(0.2));
    const knowns = knownSoFar(end);
    assert.equal(knowns.length, 9);
    assert.deepEqual(knowns[0].finished, []);
    assert.deepEqual(knowns.flatMap(({ newest }) => newest), day.real); // every hour once, in order
    assert.deepEqual(knowns.at(-1).finished, day.real);
    assert.equal(knowns.at(-1).low, realAverage(day) / 100);
    assert.equal(knowns.at(-1).high, realAverage(day) / 100);
  }
});

// --- Words ---

const wordsIn = (lines) => lines.join(' ').split(/\s+/).filter(Boolean).length;

test('at most 25 words come before your first move', () => {
  const places = [{ city: 'Corpus Christi' }, { spread: true }];
  if (hasDays) places.push(...read('index').zones);
  for (const place of places) {
    for (const isDaily of [false, true]) {
      const lines = [...openingLines(place, isDaily), ...Object.values(LABELS)];
      assert.ok(wordsIn(lines) <= 25, `${wordsIn(lines)} words: ${lines.join(' / ')}`);
    }
  }
});

test('the first line says which way you want the price to go', () => {
  const holding = (contracts, visits = [{ trader: YOU }]) => {
    const game = play(newGame(DAYS[1], { rivals: [] }), () => NOBODY, 1);
    const traders = [{ ...game.market.traders[YOU], contracts }];
    return linesNow({ ...game, market: { ...game.market, traders, visits } }, TOWN)[0];
  };
  assert.equal(holding(4), 'You own 4, so you want the price to rise.');
  assert.equal(holding(-4), 'You owe 4, so you want the price to fall.');
  assert.equal(holding(0), "You own none and owe none, so you're safe.");
  assert.equal(holding(0, []), 'Nobody took your prices. Try a smaller gap.');
});

test('the second line compares the newest hours with the auction, and points out the dearest ones', () => {
  // The auction's dearest hour starts at 7 PM.
  const auction = flat(20).map((price, hour) => (hour === 19 ? 90 : price));
  const after = (turn, changes) => linesNow(play(newGame(pretend({ auction, ...changes })), () => NOBODY, turn), TOWN)[1];
  assert.equal(after(1, { real: flat(32.4) }), "Midnight to 3 AM came in $12 above the auction's guess.");
  assert.equal(after(2, { real: flat(12.5) }), "3 to 6 AM came in $7.50 below the auction's guess.");
  assert.equal(after(1, { real: flat(20.2) }), 'Midnight to 3 AM went about as the auction guessed.');
  assert.match(after(6, {}), / The dearest hours come next, so leave room\.$/);
  assert.match(after(7, {}), / The dearest hours are over, so you can tighten up\.$/);
  // The spread has no dearest hours to point at.
  const spread = play(newGame(pretend({ auction, size: 20, peak: 90 }), { turns: 4 }), () => NOBODY, 3);
  assert.doesNotMatch(linesNow(spread, { spread: true })[1], /dearest/);
});

test('hours read like speech', () => {
  assert.deepEqual([0, 1, 3, 4, 7].map((turn) => hoursOf(turn, 8)), ['midnight to 3 AM', '3 to 6 AM', '9 AM to noon', 'noon to 3 PM', '9 PM to midnight']);
  assert.deepEqual([0, 1, 2, 3].map((turn) => hoursOf(turn, 4)), ['midnight to 6 AM', '6 AM to noon', 'noon to 6 PM', '6 PM to midnight']);
  assert.deepEqual([endOf(0, 8), endOf(3, 8), endOf(7, 8)], ['3 AM', 'noon', 'midnight']);
});

// A finished game where everyone ended with a chosen amount
function endedWith(...amounts) {
  const end = play(newGame(DAYS[2], { rivals: TABLE.slice(0, amounts.length - 1) }), () => NOBODY);
  const traders = end.market.traders.map((trader, i) => ({ ...trader, cash: amounts[i], contracts: 0 }));
  return { ...end, market: { ...end.market, traders } };
}

test('the result says your place, and ties share one', () => {
  assert.equal(resultOf(endedWith(5000, 100, -200, 300)), 'You won, with +$50.00');
  assert.equal(resultOf(endedWith(-100, -300, -200)), 'You won, with \u2212$1.00');
  assert.equal(resultOf(endedWith(200, 300, 100, 0)), 'You came 2nd of\u00a04, with\u00a0+$2.00');
  assert.equal(resultOf(endedWith(-900, 300, 100, 0)), 'You came 4th of\u00a04, with\u00a0\u2212$9.00');
  assert.equal(resultOf(endedWith(300, 300, 100)), 'You tied for 1st, with +$3.00');
  assert.equal(resultOf(endedWith(100, 300, 100, 0)), 'You came joint 2nd of\u00a04, with\u00a0+$1.00');
  assert.deepEqual(standings(endedWith(100, 300, 100, 0)).map(({ trader, place }) => [trader, place]), [[1, 1], [0, 2], [2, 2], [3, 4]]);
});

test('the biggest moment names its hours, what happened, and how much', () => {
  // Everyone sells to you at $19 while it's worth $20. Then 6 AM to 9 AM costs $4 an hour.
  const fall = pretend({ real: flat(20).map((price, hour) => (hour >= 6 && hour < 9 ? 4 : price)) });
  const open = newGame(fall, { rivals: [] });
  const sellers = { ...open, market: { ...open.market, visitors: open.market.visitors.map((one) => ({ ...one, value: 1000 })) } };
  const owner = play(sellers, () => ({ buy: 1900, sell: 9000 }));
  const moment = momentOf(owner);
  assert.equal(`${moment.text} ${moment.amount}`, '6 to 9 AM: the price fell while you owned 10. \u2212$20.00');
  // Paying $25 for something worth $20 loses at once.
  const careless = momentOf(play(sellers, () => ({ buy: 2500, sell: 9000 })));
  assert.equal(`${careless.text} ${careless.amount}`, 'Midnight to 3 AM: your prices were behind the light, and visitors took them. \u2212$40.00');
});

test('the lesson is one sentence, about the one change that helped', () => {
  const rule = { start: 'yesterday', gap: 0.22, narrow: false, lean: 'none', storm: 'same' };
  const before = { games: 362 };
  const say = (part, change, from = rule) => lessonFrom({ before, change: { part, rule: { ...from, ...change }, more: { average: 1234.4 } } }, from);
  assert.equal(
    say('lean', { lean: 'little' }),
    'Lower both prices when you own too many, and raise them when you owe: over 362 past days, that adds $12.34 a game to your style.',
  );
  assert.match(say('gap', { gap: 0.3 }), /^Leave a wider gap: /);
  assert.match(say('gap', { gap: 0.15 }), /^Leave a smaller gap: /);
  assert.match(say('narrow', { narrow: true }), /^Tighten your gap as the light narrows: /);
  assert.match(say('narrow', { narrow: false }, { ...rule, narrow: true }), /^Keep your gap as wide at night as in the morning: /);
  assert.match(say('lean', { lean: 'little' }, { ...rule, lean: 'lot' }), /^Move your prices less when you hold contracts: /);
  assert.match(say('start', { start: 'auction' }), /^Start from the auction, and correct it with the hours that are over: /);
  assert.match(say('storm', { storm: 'double' }), /^Double your gap on stormy days: /);
  assert.equal(lessonFrom({ before, change: null }, rule), 'Your style holds up: over 362 past days, no single change clearly beats it.');
  for (const text of [say('lean', { lean: 'little' }), lessonFrom({ before, change: null }, rule), spreadLesson()]) {
    assert.equal(text.match(/[.!?](\s|$)/g).length, 1, text);
  }
  assert.equal(styleOf(rule), "from yesterday's prices, 22% gap, never leaning");
  assert.equal(styleOf({ ...rule, start: 'auction', narrow: true, lean: 'little' }), 'from the auction, 22% gap that narrows with the day, leaning a little');
});

test('gains carry a sign, in cents and in whole dollars', () => {
  assert.deepEqual([signed(800), signed(-320), signed(0)], ['+$8.00', '\u2212$3.20', '$0.00']);
  assert.deepEqual([signedWhole(849), signedWhole(-1250), signedWhole(20), signedWhole(-20)], ['+$8', '\u2212$13', '$0', '$0']);
});

test('a turn is told in full for people who listen to the page', () => {
  const said = describeTurn(playTurn(tinyGame(), { buy: 1900, sell: 2200 }), TOWN);
  assert.equal(
    said,
    'You bought 2 at $19.00. You sold 1 at $22.00. New prices, midnight to 3 AM: $28.00, $28.00, $28.00. ' +
      'A contract is worth about $21.00 now, and will likely pay from $11.00 to $29.00. You own 1, so you want the price to rise. ' +
      'In order: You +$5.00.',
  );
});

// --- Your two prices ---

test('typed prices are read as cents', () => {
  assert.deepEqual(['27', '$27.50', ' 1,250.5 ', '-5', '\u2212$5.25', '0'].map(readPrice), [2700, 2750, 125050, -500, -525, 0]);
  for (const nonsense of ['', '  ', '$', 'abc', '12abc', '1.2.3', '1,250,50']) assert.ok(Number.isNaN(readPrice(nonsense)));
});

test('cents after a comma are cents, and a comma before three digits marks thousands', () => {
  assert.deepEqual(['20,50', '20,5', '-3,25', '1.250,50', '$0,99'].map(readPrice), [2050, 2050, -325, 125050, 99]);
  assert.deepEqual(['1,250', '12,250.5', '1,250,000'].map(readPrice), [125000, 1225050, 125000000]);
});

test('your buy price always stays below your sell price, and both stay inside the limits', () => {
  assert.deepEqual(fitPrices({ buy: 2000, sell: 3000 }, 'buy'), { buy: 2000, sell: 3000 });
  assert.deepEqual(fitPrices({ buy: 3200, sell: 3000 }, 'buy', 25), { buy: 3200, sell: 3225 }); // the moved one wins
  assert.deepEqual(fitPrices({ buy: 2000, sell: 1500 }, 'sell', 25), { buy: 1475, sell: 1500 });
  // Typing past the other one takes it along, with the same gap.
  assert.deepEqual(typePrice({ buy: 2000, sell: 3000 }, 'buy', 7000), { buy: 7000, sell: 8000 });
  assert.deepEqual(typePrice({ buy: 2000, sell: 3000 }, 'sell', 2500), { buy: 2000, sell: 2500 });
  const random = seededRandom(3);
  for (let i = 0; i < 2000; i++) {
    const anywhere = () => Math.round((random() - 0.5) * 4 * HIGHEST);
    for (const moved of ['buy', 'sell', undefined]) {
      const { buy, sell } = fitPrices({ buy: anywhere(), sell: anywhere() }, moved, 1 + Math.floor(random() * 500));
      assert.ok(buy < sell && buy >= LOWEST && sell <= HIGHEST, `${buy} and ${sell}`);
    }
  }
});

test('the first prices sit 10% either side of what the auction expects', () => {
  assert.deepEqual(startingPrices(pretend()), { buy: 1800, sell: 2200 });
  assert.deepEqual(startingPrices(pretend({ auction: flat(-3) })), { buy: -400, sell: -200 }); // sized as if it were $10
});

test('price labels are round, never too close, and always include $0 when it fits', () => {
  const ranges = [[18, 41], [-30, 12], [3, 900], [-250, 5000], [22, 24]];
  for (const [low, high] of ranges) {
    const view = [squeeze(low), squeeze(high)];
    const put = (price) => ((squeeze(price) - view[0]) / (view[1] - view[0])) * 250;
    const labels = roundPrices(view, put, 30);
    assert.ok(labels.length >= 2, `${low} to ${high}: ${labels}`);
    for (const price of labels) assert.ok(Number.isInteger(price) && price >= low - 1e-9 && price <= high + 1e-9);
    const places = labels.map(put).sort((a, b) => a - b);
    for (let i = 1; i < places.length; i++) assert.ok(places[i] - places[i - 1] >= 30);
    if (low <= 0 && high >= 0) assert.ok(labels.includes(0));
  }
});

// --- Keeping a game ---

test('a kept game comes back exactly, at every step', () => {
  for (const [i, day] of DAYS.slice(0, 12).entries()) {
    const settings = { seed: 100 + i, turns: i % 2 ? 8 : 4, rivals: [[], ['saturn'], TABLE][i % 3] };
    let game = newGame(day, settings);
    while (true) {
      assert.deepEqual(unpacked(JSON.parse(JSON.stringify(packed(game))), DAYS), game);
      if (isOver(game)) break;
      game = playTurn(game, around(0.1)(game));
    }
  }
});

test('a kept game that no longer fits is dropped', () => {
  const kept = packed(play(newGame(DAYS[3]), around(0.1), 3));
  assert.ok(unpacked(kept, DAYS));
  const broken = [null, undefined, {}, 'game', { ...kept, day: '1999-01-01' }, { ...kept, rivals: ['nobody'] }, { ...kept, prices: [{ buy: 5, sell: 1 }] }, { ...kept, prices: Array(9).fill(kept.prices[0]) }];
  for (const one of broken) assert.equal(unpacked(one, DAYS), null);
});

// --- The Daily Challenge ---

test('the date is the one in Texas, in winter and in summer', () => {
  const at = (moment) => todayInTexas(new Date(moment));
  assert.deepEqual([at('2026-12-25T05:59:00Z'), at('2026-12-25T06:00:00Z')], ['2026-12-24', '2026-12-25']);
  assert.deepEqual([at('2027-07-01T04:59:00Z'), at('2027-07-01T05:00:00Z')], ['2027-06-30', '2027-07-01']);
  assert.deepEqual(['2026-12-24', '2027-01-01', '2028-12-24'].map(numberOf), [1, 9, 732]);
});

test('everyone gets the same day and visitors on a date, and no day repeats until all have been used', () => {
  const dateAfter = (count) => new Date(Date.UTC(2026, 11, 24 + count)).toISOString().slice(0, 10);
  assert.deepEqual(challengeOf('2027-02-14', DAYS), challengeOf('2027-02-14', structuredClone(DAYS)));
  const round = Array.from({ length: DAYS.length }, (_, i) => challengeOf(dateAfter(i), DAYS));
  assert.equal(new Set(round.map(({ day }) => day.day)).size, DAYS.length);
  assert.equal(new Set(round.map(({ seed }) => seed)).size, DAYS.length);
  assert.notDeepEqual(round.map(({ day }) => day.day), DAYS.map(({ day }) => day)); // shuffled
  const again = challengeOf(dateAfter(DAYS.length), DAYS);
  assert.equal(again.day.day, round[0].day.day);
  assert.notEqual(again.seed, round[0].seed); // the same day, with other visitors
  assert.ok(challengeOf('2020-01-01', DAYS).day); // a computer whose clock is wrong still gets one
});

test('the scored try is kept for its own date only', () => {
  const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const use = (storage) => Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  const kept = {};
  try {
    use({ getItem: (name) => kept[name] ?? null, setItem: (name, value) => (kept[name] = value) });
    assert.equal(keptTry('2026-12-24'), null);
    const { day, seed } = challengeOf('2026-12-24', DAYS);
    const game = play(newGame(day, { seed }), around(0.1), 5);
    keepTry('2026-12-24', packed(game));
    assert.deepEqual(unpacked(keptTry('2026-12-24'), DAYS), game);
    assert.equal(keptTry('2026-12-25'), null);
    // A browser that refuses to store anything doesn't stop the game.
    use({ getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); } });
    keepTry('2026-12-24', packed(game));
    assert.equal(keptTry('2026-12-24'), null);
  } finally {
    if (real) Object.defineProperty(globalThis, 'localStorage', real);
    else delete globalThis.localStorage;
  }
});

test('the card has your score, whether you beat Polaris, and one mark for each turn', () => {
  const card = (...amounts) => cardOf('2026-12-24', endedWith(...amounts)).split('\n');
  assert.deepEqual(card(6102, 100, 0, 0), ['Texas Grid Cosmos, day 1', 'December 24, 2026: +$61.02 in play money', 'Beat Polaris, \u2013\u2013\u2013\u2013\u2013\u2013\u2013\u2013']);
  assert.match(card(-500, 100, 0, 0)[2], /^Polaris won, /);
  assert.match(card(100, 100, 0, 0)[2], /^Tied with Polaris, /);
  const { day, seed } = challengeOf('2026-12-30', DAYS);
  const [, , marks] = cardOf('2026-12-30', play(newGame(day, { seed }), around(0.1))).split('\n');
  assert.match(marks, /, [\u25b2\u25bc\u2013]{8}$/);
});

// --- Balance, on the real practice days ---

test('careful play pays, and no habit always wins, over 1,086 real games', needsDays, () => {
  const { days } = read('play');
  const careful = { start: 'auction', gap: 0.22, narrow: true, lean: 'little', storm: 'same' };
  const untouched = (known) => {
    const [middle, half] = [sum(known.auction) / known.auction.length, known.size / 10];
    return { buy: Math.round((middle - half) * 100), sell: Math.round((middle + half) * 100) };
  };
  const tally = (choose) => {
    let first = 0;
    const profits = [];
    for (const day of days) {
      for (const extra of [0, 1, 2]) {
        const rules = [choose, ...TABLE.map((rival) => pricesFrom(RIVALS[rival].rule))];
        const { traders } = playOut(openDay(day, seedOf(day) + extra * 1e8, namesAt(TABLE)), rules, seenBy(day), realAverage(day));
        const all = traders.map(({ profit }) => profit);
        const best = Math.max(...all);
        if (all[YOU] === best) first += 1 / all.filter((profit) => profit === best).length;
        profits.push(all[YOU]);
      }
    }
    return { ...sumUp(profits), first: first / profits.length };
  };
  const [good, tight, wide, still] = [pricesFrom(careful), pricesFrom({ ...careful, gap: 0.04 }), pricesFrom({ ...careful, gap: 0.8 }), untouched].map(tally);
  assert.ok(good.games >= 1000);
  assert.ok(good.average > good.luck, `careful play makes ${good.average} give or take ${good.luck}`);
  assert.ok(good.first > 0.45 && good.first < 0.65, `careful play is first in ${good.first}`);
  for (const [name, worse] of Object.entries({ tight, wide, still })) {
    assert.ok(worse.first < good.first - 0.15 && worse.average < good.average, `${name}: ${worse.first}, ${worse.average}`);
  }
});

test('every real hidden day opens and plays to the end, in both games', needsDays, () => {
  for (const [name, turns, place] of [['play', 8, TOWN], ['spread', 4, { spread: true }]]) {
    for (const day of read(name).days) {
      let game = newGame(day, { turns });
      const { buy, sell } = startingPrices(day, turns);
      assert.ok(buy < sell, day.day);
      while (!isOver(game)) {
        game = playTurn(game, { buy, sell });
        if (isOver(game)) break;
        const [mine, theirs] = linesNow(game, place);
        assert.ok(mine.length <= 56 && theirs.length <= 110, `${mine} / ${theirs}`);
      }
      assert.ok(resultOf(game).length <= 45 && !/NaN|undefined/.test(describeTurn(game, place) + revealOf(game, place)), day.day);
    }
  }
});
