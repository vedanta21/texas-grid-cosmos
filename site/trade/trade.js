// Make a Market: trade one contract that pays a hidden day's average price, while the day plays
// out in turns. The same page runs the Daily Challenge and the spread game.
//
// The rules are in game.js and ../market/. This file shows them and passes on your moves.

import { loadIndex, loadPlayDays, loadSpreadDays } from '../js/data.js';
import { keepWhenHidden, recall } from '../js/keep.js';
import { whenLeaving } from '../js/leaving.js';
import { onPress } from '../js/press.js';
import { ask } from '../market/ask.js';
import { expected, TURNS } from '../market/day.js';
import { keepLastGame } from '../market/last_game.js';
import { RIVALS } from '../market/rules.js';
import { measureStyle } from '../market/style.js';
import { TABLE, YOU } from '../market/year.js';
import { TRUTH } from '../play/truth.js';
import { breathe } from '../sky/sky.js';
import { createChart } from './chart.js';
import { cardOf, challengeOf, keepTry, keptTry, todayInTexas } from './daily.js';
import { isOver, knownNow, knownSoFar, newGame, packed, playTurn, standings, startingPrices, turnsOver, unpacked, worthNow } from './game.js';
import { createHandles } from './handles.js';
import { playBack } from './replay.js';
import { signFor } from './signs.js';
import { createTable } from './table.js';
import {
  accountOf, colorOf, describeStart, describeTurn, endOf, introduce, lessonFrom, linesNow, money, openingLines, resultOf, revealOf, signed,
  spreadLesson, styleOf,
} from './words.js';

const TURN = 2200; // milliseconds for 3 hours to pass

const PAGE = /* html */ `
  <div class="words">
    <h1></h1>
    <p class="hint"></p>
  </div>
  <div class="chart"></div>
  <div class="ending" hidden>
    <p class="moment"></p>
    <p class="lesson"></p>
    <div class="card" hidden><pre></pre><button class="action copy" type="button">Copy my result</button></div>
  </div>
  <div class="foot">
    <div class="do">
      <button class="action" type="button"></button>
      <button class="quiet center" type="button">Center on the light</button>
    </div>
    <div class="next" hidden>
      <a class="action test" href="#/play/lab"></a>
      <button class="again" type="button"></button>
      <button class="quiet watch" type="button">Watch again</button>
    </div>
    <ol class="players" aria-label="Everyone at the table, best first"></ol>
  </div>
  <p class="truth small">${TRUTH}</p>
  <details class="more">
    <summary>More</summary>
    <div class="account"></div>
    <section class="rivals"></section>
    <section class="rules">
      <h2>How it works</h2>
      <p class="pays"></p>
      <p>Everyone posts two prices at the same moment, and each visitor takes the best one. A wide gap earns more from each trade and wins fewer of them. You can own or owe up to 10 contracts.</p>
      <p>About 1 visitor in 5 is better informed, and nearly knows how the day will end. The others guess around the point of light. The bar at midnight is where the average should land 8 times in 10, judging by the 90 days before.</p>
      <p>To make a market is to offer both at once, a price to buy at and a price to sell at. On the chart, a rival's two prices are the ends of a thin bar, and each dot is a visitor it won.</p>
      <p class="small">Real prices, play money. The hidden days run from December 24, 2024 to December 23, 2025, in dollars per megawatt-hour. Polaris's settings were chosen on that year too, so it may do a little better here than on new days. Nothing here says what real trading would earn.</p>
    </section>
  </details>
  <p class="spoken" role="status"></p>
`;

const ABOUT = {
  zone: 'A contract pays the average of the real-time prices in one zone, over one day. The faint line is the auction from the day before, the market\'s own best guess at each hour. Real prices land on it as stars.',
  spread: 'A spread is the difference between two prices. This contract pays West Texas\'s real-time price minus Houston\'s, averaged over one day. When West Texas has more wind than its power lines can carry away, power there gets cheaper than in Houston, and the spread drops below $0.',
};

let visit = null; // set while the page is on screen

// Games wait here while you're on another page, and through a reload.
const KEPT_AS = 'texas-grid-cosmos-live-day-1'; // give it a new number if a game's parts ever change
const RIVALS_AS = 'texas-grid-cosmos-rivals';
const kept = recall(KEPT_AS) ?? {};
const games = {}; // by page: trade, daily and spread
keepWhenHidden(KEPT_AS, () => ({ ...kept, ...Object.fromEntries(Object.entries(games).map(([name, game]) => [name, packed(game)])) }));

export function unmount() {
  visit.abort();
}

export async function mount(root, page) {
  visit = new AbortController();
  const { signal } = visit;
  root.className = 'page trade';
  root.innerHTML = PAGE;
  root.dataset.stage = 'loading';
  const find = (selector) => root.querySelector(selector);
  const on = (target, event, action) => target.addEventListener(event, action, { signal });

  const isSpread = page === 'spread';
  const isDaily = page === 'daily';
  const turns = isSpread ? 4 : TURNS;
  const [days, { zones }] = await Promise.all([isSpread ? loadSpreadDays() : loadPlayDays(), loadIndex()]);
  if (signal.aborted) return; // you left while the days were loading
  const placeOf = ({ zone }) => (isSpread ? { spread: true } : zones.find(({ id }) => id === zone));

  const date = todayInTexas();
  const challenge = isDaily ? challengeOf(date, days) : null;
  let counts = isDaily; // is this the one daily try that counts?
  let game = null;
  let place = null;
  let chart = null;
  let handles = null;
  let table = null;
  let stop = null; // stops the chart of the game before
  whenLeaving(signal, () => stop?.abort());

  find('.pays').textContent = isSpread ? ABOUT.spread : ABOUT.zone;
  setUpRivals();

  // --- Starting ---

  function begin(fresh) {
    stop?.abort();
    stop = new AbortController();
    game = fresh;
    place = placeOf(game.day);

    const holder = find('.chart');
    holder.replaceChildren();
    chart = createChart(holder, { day: game.day, turns, side: (width) => (width < 560 ? 84 : 120), rivals: game.rivals, signal: stop.signal });
    handles = createHandles(holder, chart, {
      signal: stop.signal,
      onChange(yours) {
        chart.show({ yours });
        markCenter();
      },
    });
    table = createTable(find('.players'), game.rivals, watchRival, stop.signal);
    find('.rivals .small').hidden = true; // whoever you chose is at the table now

    const posted = game.market.prices.at(-1);
    handles.fitTo(knownSoFar(game)[0].size);
    chart.jump(turnsOver(game));
    handles.set(posted ? posted[YOU] : startingPrices(game.day, turns));
    if (isOver(game)) showEnd(false);
    else showTurn();
    find('.spoken').textContent = turnsOver(game) === 0 ? describeStart(game, handles.prices()) : describeTurn(game, place);
  }

  function pickDay() {
    const others = days.filter((day) => day !== game?.day);
    return others[Math.floor(Math.random() * others.length)];
  }

  // Your place in the game, kept in the one place it belongs
  function keep() {
    if (isDaily && counts) keepTry(date, packed(game));
    else games[page] = game;
  }

  // --- A turn ---

  function showTurn() {
    root.dataset.stage = 'pricing';
    const turn = turnsOver(game);
    const [title, hint] = turn === 0 ? openingLines(place, isDaily && counts) : linesNow(game, place);
    say(title, hint);
    find('.do .action').textContent = `Open until ${endOf(turn, turns)}`;
    find('.do').hidden = false;
    find('.next').hidden = find('.ending').hidden = true;
    find('.moment').replaceChildren();
    find('.account').replaceChildren();
    chart.onDrawn(() => handles.place());
    chart.show({ knowns: knownSoFar(game), market: game.market, yours: handles.prices(), lines: true, mark: null });
    handles.show(true);
    handles.lock(false);
    table.show(standings(game), turn > 0);
    markCenter();
  }

  function say(title, hint) {
    find('h1').textContent = title;
    find('.hint').textContent = hint;
  }

  // Is there anything for "Center on the light" to do? A button that's really disabled would
  // drop the keyboard's focus, so this one only says so.
  function markCenter() {
    if (!game || isOver(game)) return;
    const { buy, sell } = handles.prices();
    find('.center').ariaDisabled = Math.abs((buy + sell) / 2 - middle()) < 1;
  }
  const middle = () => Math.round(expected(knownNow(game)) * 100);

  function open() {
    if (chart.isRunning()) {
      chart.hurry(); // you're ready before the hours are over
      return;
    }
    game = playTurn(game, handles.prices());
    keep();
    root.dataset.stage = 'trading';
    handles.lock(true);
    find('.center').ariaDisabled = true; // your prices are posted now
    chart.show({ knowns: knownSoFar(game), market: game.market, lines: false });
    chart.run(turnsOver(game), TURN, () => {
      find('.spoken').textContent = describeTurn(game, place);
      if (isOver(game)) showEnd(true);
      else showTurn();
    });
  }

  function watchRival(trader) {
    chart.show({ watched: trader });
    const id = game.rivals[trader - 1];
    if (isOver(game)) return;
    const [, hint] = turnsOver(game) === 0 ? openingLines(place, isDaily && counts) : linesNow(game, place);
    find('.hint').textContent = trader === null ? hint : `${RIVALS[id].name}: ${introduce(id)}`;
    find('.spoken').textContent = trader === null ? '' : find('.hint').textContent;
  }

  // --- The end ---

  function showEnd(isFresh) {
    root.dataset.stage = 'over';
    handles.show(false);
    find('.do').hidden = true;
    find('.next').hidden = find('.ending').hidden = false;
    say(resultOf(game), revealOf(game, place));
    table.show(standings(game), true);
    const profit = worthNow(game);
    if (isFresh && profit !== 0) breathe(profit > 0 ? 'up' : 'down');

    find('.card').hidden = !(isDaily && counts);
    find('.chart').classList.toggle('with-card', isDaily && counts);
    if (isDaily && counts) find('.card pre').textContent = cardOf(date, game);
    const again = find('.again');
    again.textContent = isDaily ? 'Play it again for practice' : isSpread ? 'Play another spread' : 'Play another day';
    again.className = `again ${isSpread ? 'action' : 'quiet'}`;
    find('.test').hidden = isSpread;
    find('.test').textContent = 'Test my style on a year';
    find('.test').className = `test ${isDaily && counts ? 'quiet' : 'action'}`;
    find('.lesson').textContent = isSpread ? spreadLesson() : '';
    if (!isSpread) learn(game, profit);
    explain(profit);
    playBack(chart, game, find('.moment'));
    if (isFresh) goToTitle();
  }

  // The button you pressed is gone, so bring the keyboard and screen readers to the new words.
  function goToTitle() {
    find('h1').tabIndex = -1;
    find('h1').focus({ preventScroll: true });
  }

  // Measure the way you played, and try one change at a time over the whole year.
  async function learn(finished, profit) {
    const rule = measureStyle(finished.market, finished.day);
    const practice = await loadPlayDays();
    const result = await ask('improve', practice, { rule }).catch((error) => {
      console.error(error);
      return null;
    });
    if (result === null || signal.aborted || game !== finished) return;
    const { before, change } = result;
    find('.lesson').textContent = lessonFrom(result, rule, finished);
    find('.test').textContent = change ? 'Try it on a year' : 'Test my style on a year';
    const style = document.createElement('p');
    style.textContent =
      `Your style, measured from this game: ${styleOf(rule)}. Over ${before.games} past days it averages ${signed(Math.round(before.average))} a game, ` +
      `give or take ${money(Math.round(before.luck))} of luck, and its worst day is ${signed(before.worst)}.`;
    find('.account').append(style);
    keepLastGame({ day: finished.day.day, zone: finished.day.zone, profit, rule, change: change?.rule ?? null });
  }

  function explain(profit) {
    const { gap, move, informed } = accountOf(game);
    const row = (name, cents) => `<div><dt>${name}</dt><dd class="${colorOf(cents)}">${signed(cents)}</dd></div>`;
    find('.account').innerHTML = `
      <h2>Where the money came from</h2>
      <dl class="figures">${row('Earned by your gap', gap)}${row('Prices moving while you held contracts', move)}${row('Your profit', profit)}</dl>
      <p>${informed.trades ? `Better-informed visitors made ${informed.trades} of your trades, and those came to ${signed(informed.gain)}.` : 'No better-informed visitor traded with you.'}</p>`;
  }

  // --- Who plays ---

  function setUpRivals() {
    const box = find('.rivals');
    box.innerHTML = `<h2>${isDaily ? 'Your rivals' : 'Choose up to 3 rivals'}</h2>`;
    for (const [id, { name, says }] of Object.entries(RIVALS)) {
      if (isDaily && !TABLE.includes(id)) continue;
      const line = document.createElement(isDaily ? 'p' : 'label');
      line.className = 'rival';
      line.innerHTML = `${isDaily ? '' : `<input type="checkbox" value="${id}">`}${signFor(id)}<span><strong>${name}</strong> ${says}</span>`;
      box.append(line);
    }
    box.insertAdjacentHTML('beforeend', '<p class="small" hidden>They join your next game.</p><p>One rival alone makes an easy table: careful prices win most games.</p>');
    const boxes = [...box.querySelectorAll('input')];
    const chosen = () => boxes.filter(({ checked }) => checked).map(({ value }) => value);
    const update = () => boxes.forEach((one) => (one.disabled = !one.checked && chosen().length === 3));
    for (const one of boxes) one.checked = rivalsWanted().includes(one.value);
    update();
    on(box, 'change', () => {
      update();
      try {
        localStorage.setItem(RIVALS_AS, JSON.stringify(chosen()));
      } catch {
        // It can't be kept, so the usual three come back next time.
      }
      // Before the first turn nothing has happened yet, so they can sit down right away.
      if (turnsOver(game) === 0) {
        begin(newGame(game.day, { turns, rivals: chosen() }));
        keep();
      } else find('.rivals .small').hidden = false;
    });
  }

  function rivalsWanted() {
    if (isDaily) return TABLE;
    try {
      const wanted = JSON.parse(localStorage.getItem(RIVALS_AS));
      return Array.isArray(wanted) && wanted.length <= 3 && wanted.every((id) => id in RIVALS) ? wanted : TABLE;
    } catch {
      return TABLE;
    }
  }

  // --- Your moves ---

  onPress(find('.do .action'), root, open, signal);
  on(find('.center'), 'click', () => {
    if (find('.center').ariaDisabled !== 'true') handles.centerOn(middle());
  });
  on(find('.watch'), 'click', () => playBack(chart, game, find('.moment')));
  onPress(find('.again'), root, () => {
    if (isDaily) {
      counts = false;
      begin(newGame(challenge.day, { seed: challenge.seed }));
    } else {
      begin(newGame(pickDay(), { turns, rivals: rivalsWanted() }));
    }
    keep();
    goToTitle();
  }, signal);
  on(find('.copy'), 'click', async () => {
    const button = find('.copy');
    try {
      await navigator.clipboard.writeText(find('.card pre').textContent);
      button.textContent = 'Copied';
    } catch {
      window.getSelection().selectAllChildren(find('.card pre'));
      button.textContent = 'Selected, now copy it';
    }
  });

  if (isDaily) {
    const before = keptTry(date);
    begin((before && unpacked(before, days)) ?? newGame(challenge.day, { seed: challenge.seed }));
  } else {
    begin(games[page] ?? (kept[page] && unpacked(kept[page], days)) ?? newGame(pickDay(), { turns, rivals: rivalsWanted() }));
    keep();
  }
}
