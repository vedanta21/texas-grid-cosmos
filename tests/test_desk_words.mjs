// Tests for what the Desk says: its words, the prices you type, and the story at the end.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { act, advance, openDesk, problemWith, waitingOrders } from '../site/desk/engine.js';
import { minutesIn } from '../site/desk/known.js';
import { costsOf, decisions, headline, lessonOf, profitOf, whatMattered } from '../site/desk/story.js';
import { readPrice } from '../site/desk/ticket.js';
import { clockLine, compared, FORECAST_NOTE, GOAL, GOING_SHORT, GRID_NOTE, newsOf, orderText, playbookText, positionText, problemText, setupRecord, timeAt, WEATHER_CREDIT, WELCOME } from '../site/desk/words.js';
import { seededRandom } from '../site/js/random.js';
import { TRUTH } from '../site/play/truth.js';
import { flat, gap, pretend, steps, strange } from './pretend_desk.mjs';

const COSTS = { halfGap: 10, fee: 20 };
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const place = (side, size, more = {}) => ({ do: 'place', side, type: 'market', size, ...more });

// Play a day from 6 AM: each step is an action, or a number of minutes to wait. Then on to midnight.
function play(day, ...moves) {
  const game = moves.reduce((now, move) => (typeof move === 'number' ? advance(now, day, move) : act(now, move)), openDesk(day, 7));
  return advance(game, day, minutesIn(day));
}

const lesson = (game) => lessonOf(game, { opened: 3000, usualMove: 460 });
const codeOf = (name) => readFileSync(new URL(`../site/desk/${name}`, import.meta.url), 'utf8');

test('a beginner reads at most 30 words before the first trade', () => {
  const small = [...codeOf('ticket.js').matchAll(/<span class="small">([^<]+)<\/span>/g)].map(([, text]) => text);
  const words = [GOAL, WELCOME, GOING_SHORT, ...small].join(' ').split(/\s+/);
  assert.equal(small.length, 2);
  assert.ok(words.length <= 30, `${words.length} words`);
});

test('the page begins with the goal, word for word', () => {
  assert.equal(GOAL, "Will today's average power price end higher or lower than the market thinks?");
  assert.match(codeOf('desk.js'), /const PAGE = [^`]*`\s*<p class="goal">\$\{GOAL\}<\/p>/);
});

test('the page says what is real at every stage', () => {
  assert.equal(TRUTH, 'Real power prices. Simulated trading.');
  // It's the last line of the bar, which stays on the screen. So nothing may hide the line or the bar.
  assert.match(codeOf('desk.js'), /<p class="truth small">\$\{TRUTH\}<\/p>\s*<\/div>\s*<aside/);
  const hides = [...codeOf('desk.css').matchAll(/([^{}]+)\{[^{}]*(?:display: none|visibility: hidden)[^{}]*\}/g)].map(([, what]) => what);
  assert.ok(hides.length > 3);
  for (const what of hides) assert.doesNotMatch(what, /\.truth|\.bar(?! \.)/);
});

test('a link to Open-Meteo stands next to its weather, in the briefing and in the panel', () => {
  assert.equal(WEATHER_CREDIT, '<a href="https://open-meteo.com/">Weather data by Open-Meteo.com</a>'); // the same on every day
  assert.match(codeOf('briefing.js'), /<div class="outlook"><\/div>[^`]*<p class="small">\$\{WEATHER_CREDIT\}<\/p>/);
  assert.match(codeOf('panels.js'), /<section class="weather">(?:(?!<\/section>).)*<p class="small">\$\{WEATHER_CREDIT\}<\/p><\/section>/);
});

test('the conditions show evidence, and never tell anyone to buy or sell', () => {
  const lines = HOURS.flatMap((hour) => [17, 19, 21].map((dark) => clockLine(hour, dark)));
  const setup = { won: 0.6, average: 120, worst: -4000, days: 40 };
  for (const line of [...lines, FORECAST_NOTE, GRID_NOTE, playbookText({ names: ['Calm wind', 'Sunset squeeze', 'Fading a jump'], days: 278 }), setupRecord(setup)]) {
    assert.ok(line.length > 10 && !/\b(buy|sell|short)/i.test(line), line);
  }
  assert.equal(setupRecord(setup), 'Won on 60% of 40 days, +$120 on average, \u2212$4,000 at worst.');
  assert.deepEqual([60, 90, 100, 110, 140].map((value) => compared(value, 100)), ['far below usual', 'below usual', 'about usual', 'above usual', 'far above usual']);
  assert.equal(compared(5, 1, 1000), 'about usual'); // solar power at night
});

test('times follow the clock, even on the two days it changes', () => {
  assert.equal(timeAt(390, HOURS), '6:30 AM');
  assert.equal(timeAt(720, HOURS), '12 PM');
  assert.equal(timeAt(1440, HOURS), 'midnight');
  assert.equal(timeAt(120, HOURS.filter((hour) => hour !== 2)), '3 AM');
  assert.deepEqual([60, 120, 180].map((minute) => timeAt(minute, [0, 1, ...HOURS.slice(1)])), ['1 AM', '1 AM', '2 AM']);
});

test('a price you type becomes whole steps of 5 cents', () => {
  assert.deepEqual(['31.75', '$31.77', ' 1,250.5 ', '-5', '\u22125'].map(readPrice), [3175, 3175, 125050, -500, -500]);
  assert.deepEqual(['', '-', 'abc', '3.1.4'].map(readPrice), [null, null, null, null]);
});

test('the news says what happened, for how much, and why', () => {
  const day = gap(2500, { terms: COSTS });
  const opened = openDesk(day, 7);
  const bought = act(opened, place('buy', 1, { loss: 2950 }));
  assert.equal(newsOf(bought, bought.fills, []), 'Bought 1 at $30.10, for a fee of $20.');
  assert.equal(positionText(bought, 3010), 'Own 1 contract from $30.10.');
  assert.equal(positionText({ position: -2 }, 3010), 'Short 2 contracts from $30.10.');
  assert.equal(positionText({ position: 0 }, null), 'You have no contracts.');
  assert.equal(orderText(waitingOrders(bought)[0]), 'Stop-loss: sell 1 at $29.50');
  const over = advance(bought, day, minutesIn(day));
  assert.match(newsOf(over, over.fills.slice(1), over.events), /^Stop-loss: sold 1 at \$2[45]\.\d\d, for a fee of \$20\.$/); // it jumped past $29.50

  const waits = act(opened, place('sell', 3, { type: 'limit', price: 3200 }));
  assert.equal(orderText(waitingOrders(waits)[0]), 'Sell 3 at $32.00');
  const canceled = act(waits, { do: 'cancel', id: 1 });
  assert.equal(newsOf(canceled, [], canceled.events), 'Order canceled.');
  for (const problem of ['size', 'step', 'stop', 'take', 'loss', 'money', 'over']) {
    for (const side of ['buy', 'sell']) assert.match(problemText(problem, { side, room: 2, margin: 1000 }), /^[A-Z].+\.$/);
  }
});

test('the headline says what the day paid and what you made', () => {
  const up = pretend({ prices: steps([3000, 40], [3400, 56]), quarters: flat(3400), terms: COSTS });
  assert.equal(headline(play(up)), 'The day paid $34.00. You sat this one out.');
  // Bought at $30.10 and paid $34.00, for 100 MWh, minus the fee now and at midnight
  assert.equal(headline(play(up, place('buy', 1))), 'The day paid $34.00. You made $350.');
  assert.equal(headline(play(up, place('sell', 1))), 'The day paid $34.00. You lost $450.');
});

test('each decision gets its own share of the profit, and the shares add up to all of it', () => {
  let traded = 0;
  for (let seed = 1; seed <= 150; seed++) {
    const random = seededRandom(seed);
    const day = strange(seed, [92, 96, 100][seed % 3]);
    let game = openDesk(day, seed);
    while (!game.over) {
      const side = random() < 0.5 ? 'buy' : 'sell';
      const at = Math.round(game.prices.at(-1) / 5) * 5 + Math.round((random() - 0.5) * 40) * 5;
      const type = ['market', 'limit', 'stop'][Math.floor(random() * 3)];
      const action = random() < 0.15 ? { do: 'close' } : place(side, 1 + Math.floor(random() * 6), { type, price: type === 'market' ? null : at });
      if (!problemWith(game, action)) game = act(game, action);
      game = advance(game, day, 1 + Math.floor(random() * 90));
    }
    const shares = decisions(game);
    traded += shares.length;
    assert.ok(Math.abs(shares.reduce((sum, { share }) => sum + share, 0) - profitOf(game)) < 1e-6, `seed ${seed}`);
    assert.ok(costsOf(game) >= game.fees && !/NaN|undefined|Infinity/.test(`${headline(game)} ${whatMattered(game, HOURS)} ${lesson(game)}`));
  }
  assert.ok(traded > 1000, `only ${traded} orders filled`);
});

test('what mattered most is the decision with the biggest share', () => {
  const up = pretend({ prices: steps([3000, 40], [3400, 56]), quarters: flat(3400), terms: COSTS });
  const held = play(up, place('sell', 1), 60, place('buy', 6)); // short by mistake, then the right way
  assert.equal(whatMattered(play(up), HOURS), null);
  assert.match(whatMattered(held, HOURS), /^What mattered most: buying back 6 contracts at \$30\.\d\d at 7 AM\./);
  const early = play(up, place('buy', 5), 30, { do: 'close' }, 60);
  assert.match(whatMattered(early, HOURS), /5 contracts at \$\d\d\.\d\d at 6(:30)? AM/);
  // Bought at $30.10 and paid $34.00, minus two fees. The second one was sold again before midnight.
  assert.equal(whatMattered(play(up, place('buy', 1)), HOURS), 'What mattered most: buying 1 contract at $30.10 at 6 AM. That alone made $350.');
  assert.match(whatMattered(play(up, place('buy', 2), 300, place('sell', 1)), HOURS), /^What mattered most: buying 2 contracts at \$30\.10 at 6 AM\. Held to midnight, that alone would have made \$700\.$/);
});

test('the lesson fits what happened', () => {
  const crash = gap(2500, { terms: COSTS });
  assert.match(lesson(play(crash)), /^One contract bought at 6 AM would have ended \u2212\$500 before costs, and one sold \+\$500\./);
  assert.match(lesson(play(crash, place('buy', 1, { loss: 2950 }))), /^Your stop-loss waited at \$29\.50 but closed at \$2/);
  const cappedAt = /^Your take-profit closed at \$27\.50, but the price had jumped on to \$2[45]\.\d\d\. It fills at its own price, so it caps a win\./;
  assert.match(lesson(play(crash, place('sell', 1, { take: 2750 }))), cappedAt);
  assert.match(lesson(play(crash, place('buy', 1))), /^You traded without a stop-loss/);
  assert.match(lesson(play(gap(2300, { terms: COSTS }), place('buy', 9))), /^You held 9 contracts, so each dollar of price moved your account by \$900\./);
  assert.match(lesson(play(gap(9000, { terms: COSTS }), place('sell', 9))), /^You lost more than the \$10,000 you started with\./);
  assert.match(lesson(play(crash, place('sell', 1))), /^Half of all days end more than \$4\.60/);
  const often = Array.from({ length: 6 }, (_, i) => [place(i % 2 ? 'sell' : 'buy', 1), 20]).flat();
  assert.match(lesson(play(pretend({ terms: COSTS }), ...often)), /^Trading cost you \$\d+ in fees and gaps\./);
});
