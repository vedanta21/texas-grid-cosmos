// The Trading Floor section: run a tiny market for a hidden day, against Polaris.
//
// The rules are in market.js. This file picks a day, passes your moves to the
// rules, and shows what happened.

import { formatDay, loadIndex, loadTradingDays } from '../js/data.js';
import { isWhole, keepWhenHidden, recall } from '../js/keep.js';
import { POLARIS } from '../js/polaris.js';
import { breathe, hushSky } from '../sky/sky.js';
import {
  explainProfit, lookBack, nextVisitor, openForTrading, playPolaris, reveal, ROUNDS, startGame, startingPrices, toCents,
} from './market.js';
import { createMarks } from './marks.js';
import { createRuler } from './ruler.js';
import {
  colorOf, describeAdvice, describePosition, describeRound, describeSettlement, describeTrades, describeWinner, money, nameClue,
  signed,
} from './words.js';

// data-in says which parts of the game show each piece.
const PAGE = /* html */ `
  <div class="words">
    <p class="where" data-in="play"></p>
    <h1 class="latest" tabindex="-1" aria-live="polite"></h1>
    <div class="pitch" data-in="start">
      <p class="lede">
        One day from the last 12 months is hidden, picked at random. A contract pays that day's average power price,
        and nobody knows it until the end.
      </p>
      <p class="lede">
        For ${ROUNDS} rounds, set a price to buy at and a price to sell at. Visitors take whichever suits them, and some
        nearly know the answer. End with more money than ${POLARIS}, the bot, and you win.
      </p>
    </div>
    <p class="earlier" data-in="play"></p>
    <div class="guide" data-in="play" role="status" hidden>
      <p></p>
      <button class="next-tip quiet" type="button">Next</button>
      <button class="skip quiet" type="button">Skip the guide</button>
    </div>
    <p class="outcome" data-in="end"></p>
  </div>

  <div class="scale">
    <div class="marks">
      <i class="line buy"></i>
      <i class="line sell"></i>
      <label class="buy"><span>Buy at</span><input name="buy" role="spinbutton" inputmode="decimal" autocomplete="off" spellcheck="false"></label>
      <div class="both" role="slider" tabindex="0" aria-label="Move both prices"></div>
      <label class="sell"><span>Sell at</span><input name="sell" role="spinbutton" inputmode="decimal" autocomplete="off" spellcheck="false"></label>
    </div>
  </div>

  <p class="key small" data-in="end">
    Each row is a round, from the real price to yours. Green made money and red lost it. Stars are better-informed
    traders.
  </p>
  <div class="scores" data-in="end">
    <dl class="figures">
      <div><dt>you</dt><dd class="yours"></dd></div>
      <div><dt>${POLARIS}</dt><dd class="polaris-profit"></dd></div>
    </dl>
    <p class="verdict"><strong></strong><br><span></span></p>
  </div>

  <div class="do">
    <button class="action" type="button"></button>
    <p class="news" role="status"></p>
  </div>

  <div class="account" data-in="play">
    <dl class="figures">
      <div><dt>cash</dt><dd class="cash"></dd></div>
      <div><dt>contracts</dt><dd class="contracts"></dd></div>
      <div><dt>trades</dt><dd class="trades"></dd></div>
      <div><dt>locked in</dt><dd class="locked"></dd></div>
    </dl>
    <p class="position"></p>
  </div>

  <div class="reasons" data-in="end">
    <dl class="figures"></dl>
    <p>Better-informed traders nearly know the real price, so they only trade when yours is wrong.</p>
  </div>
  <p class="strategy" data-in="end"></p>
  <p class="advice" data-in="end"></p>
  <details data-in="end">
    <summary>Show the numbers</summary>
    <table>
      <thead>
        <tr><th scope="col">Round</th><th scope="col">You bought</th><th scope="col">You sold</th><th scope="col">Made</th></tr>
      </thead>
      <tbody></tbody>
    </table>
  </details>

  <p class="fine-print small" data-in="start">
    Prices are wholesale, in dollars per megawatt-hour (MWh). Most homes don't pay them.
  </p>
`;

// What the guide says in round 1, and what each step lights up.
const GUIDE = [
  { about: 'clue', text: 'This is your first clue. You get a new one every round.' },
  { about: 'buy', text: 'The green line is what you pay for a contract. Drag it a bit below your best guess of the average, or type a price.' },
  { about: 'sell', text: 'The red line is what you charge for one. Drag it a bit above your guess. The gap between them is how you earn.' },
  { about: 'open', text: 'Now open for trading. If most visitors sell to you, your prices may be too high. If most buy, too low.' },
];

let visit = null; // set while the trading floor is on screen

// The game in progress. It's kept here, so coming back from another section
// brings back the same round. So does reloading the page.
const KEPT_AS = 'texas-grid-cosmos-trade-1'; // give it a new number if a game's parts ever change
const NEW = { game: null, seed: 0, yours: null, started: false }; // yours: your two prices, in cents
let { game, seed, yours, started } = recall(KEPT_AS) ?? NEW;
keepWhenHidden(KEPT_AS, () => ({ game, seed, yours, started }));

export function unmount() {
  visit.abort();
}

export async function mount(root) {
  visit = new AbortController();
  const { signal } = visit;
  root.className = 'page trade';
  root.innerHTML = PAGE;
  const find = (selector) => root.querySelector(selector);
  const on = (target, event, action) => target.addEventListener(event, action, { signal });

  const [days, { zones }] = await Promise.all([loadTradingDays(), loadIndex()]);
  if (signal.aborted) return; // you left while the days were loading
  const canGoOn = yours && isWhole(game, startGame(days[0], 0)) && isWhole(game.day, days[0]);
  if (!canGoOn) ({ game, seed, yours, started } = NEW);

  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  const ruler = createRuler(find('.scale'), { rounds: ROUNDS, calm, signal });
  const marks = createMarks(find('.scale'), ruler, {
    onChange: pricesChanged,
    onEnter() {
      if (tip !== null) moveGuide(GUIDE.length - 1);
      find('.action').focus();
    },
    signal,
  });
  ruler.onDraw(marks.place);

  // Pick a day and a seed by luck. Everything after this follows from the two.
  function pickGame() {
    const others = days.filter(({ day }) => day !== game?.day.day); // not the same day twice in a row
    seed = Math.floor(Math.random() * 2 ** 31);
    game = startGame(others[Math.floor(Math.random() * others.length)], seed);
    yours = startingPrices(game.day);
    marks.set(yours);
    ruler.startOver();
  }

  // --- Showing the game ---

  const partNow = () => (game.state === 'revealed' ? 'end' : started ? 'play' : 'start');
  const cluesSoFar = () => (started ? game.day.clues.slice(0, game.round) : []);

  function zoneName() {
    const { name, city } = zones.find(({ id }) => id === game.day.zone);
    return name === city ? `${name} zone` : `${name} zone (${city})`;
  }

  function show() {
    const part = partNow();
    root.dataset.part = part;
    find('.scale').inert = part !== 'play';
    // An iPhone's number pad has no minus sign, so near $0 ask for the full keyboard.
    for (const name of ['buy', 'sell']) find(`[name=${name}]`).inputMode = game.day.public < 15 ? 'text' : 'decimal';
    if (part === 'start') showStart();
    if (part === 'play') showRound();
    if (part === 'end') showEnd();
    hushSky(part === 'end' ? 0.7 : 0); // the end is a page to read
    showNews();
    return showScale();
  }

  function showStart() {
    setTitle('Set two prices. Beat the bot.');
    find('.action').textContent = 'Start round 1';
  }

  function showRound() {
    const clues = cluesSoFar();
    find('.where').textContent = `Round ${game.round} of ${ROUNDS}, ${zoneName()}`;
    setTitle(clues.at(-1).text);
    // Earlier clues with a price stay on the scale. The rest stay here, in words.
    find('.earlier').textContent = clues.slice(0, -1).filter(({ price }) => price === null).map(({ text }) => text).join(' ');
    find('.action').textContent = game.state === 'closed' ? 'Reveal the hidden day' : 'Open for trading';
    showAccount();
  }

  function setTitle(text) {
    const title = find('h1');
    if (title.textContent === text) return;
    title.textContent = text;
    if (!calm.matches) title.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250, easing: 'ease-out' });
  }

  function showAccount() {
    const { cash, contracts, closedGain } = game.you;
    find('.cash').textContent = money(cash);
    find('.contracts').textContent = contracts === 0 ? '0' : `${Math.abs(contracts)} ${contracts > 0 ? 'owned' : 'owed'}`;
    find('.trades').textContent = game.visits.filter(({ side }) => side !== 0).length;
    find('.locked').textContent = signed(closedGain);
    find('.locked').className = `locked ${colorOf(closedGain)}`;
    find('.position').textContent = describePosition(contracts);
  }

  function showScale() {
    // Last week's average is public, so it's on the scale from the start.
    const clues = [{ name: 'Last 7 days', price: toCents(game.day.public) }];
    for (const { text, price } of cluesSoFar()) if (price !== null) clues.push({ name: nameClue(text), price: toCents(price) });
    const gains = game.state === 'revealed' ? explainProfit(game).rounds : [];
    const rounds = game.prices.map((prices, i) => ({
      prices,
      visits: game.visits.filter(({ round }) => round === i + 1),
      gain: gains[i]?.gain,
    }));
    return ruler.show({ part: partNow(), clues, yours: game.state === 'revealed' ? [] : [yours.buy, yours.sell], rounds, real: game.real });
  }

  // The line beside the button: what the last round's visitors did, or what's
  // wrong with your prices.
  function showNews() {
    const visits = latestVisits();
    if (!started) say(describeRecord());
    else if (yours.buy >= yours.sell) say('Your buy price has to be below your sell price.');
    else if (visits.length === 0) say('');
    else if (game.state !== 'trading') say(describeRound(visits), lockedIn(visits));
  }

  // Everyone who has come by since you last opened for trading.
  const latestVisits = () => game.visits.filter(({ round }) => round === game.prices.length);
  const lockedIn = (visits) => visits.reduce((total, { closed }) => total + (closed ?? 0), 0);

  function say(text, gain = 0) {
    const news = find('.news');
    const ending = gain === 0 ? '' : ` That locked in ${signed(gain)}.`;
    if (news.textContent === text + ending) return; // it's there already, so don't have it read out again
    news.textContent = text;
    if (gain === 0) return;
    const amount = document.createElement('strong');
    amount.className = colorOf(gain);
    amount.textContent = signed(gain);
    news.append(' That locked in ', amount, '.');
  }

  // --- Playing ---

  function pricesChanged(which, how) {
    yours = marks.prices();
    showNews();
    showScale();
    if (GUIDE[tip]?.about === which && how !== 'key') moveGuide(tip + 1);
  }

  on(find('.action'), 'keydown', (event) => event.repeat && event.preventDefault()); // a held key is one press
  on(find('.action'), 'click', (event) => {
    if (event.detail > 1) return; // the second half of a double-click
    if (!started) begin();
    else if (game.state === 'pricing') openFloor();
    else if (game.state === 'closed') revealDay();
    else if (game.state === 'revealed') {
      pickGame();
      begin();
    }
  });

  function begin() {
    started = true;
    root.classList.remove('hushed', 'landing');
    show();
    moveGuide(record.games === 0 ? 0 : null); // you only need it once
    lookAtTitle();
  }

  // Send the keyboard, and people using a screen reader, to the newest words.
  function lookAtTitle() {
    window.scrollTo(0, 0);
    find('h1').focus({ preventScroll: true });
  }

  function openFloor() {
    try {
      game = openForTrading(game, yours);
    } catch (error) {
      say(error.message);
      return;
    }
    moveGuide(null);
    welcomeVisitors();
  }

  async function welcomeVisitors() {
    find('.action').setAttribute('aria-disabled', 'true');
    while (game.state === 'trading') {
      game = nextVisitor(game);
      const latest = game.visits.at(-1);
      await ruler.welcome(latest, game.prices.at(-1));
      if (signal.aborted) return; // the rest arrive when you come back
      showScale();
      showAccount();
      if (latest.closed) ruler.announce(lockedIn(latestVisits()), latest.round);
    }
    find('.action').removeAttribute('aria-disabled');
    const gain = lockedIn(latestVisits());
    if (gain !== 0) breathe(gain > 0 ? 'up' : 'down');
    show();
  }

  async function revealDay() {
    game = reveal(game);
    const { profit } = playPolaris(game.day, seed);
    record.games += 1;
    if (game.profit > profit) record.wins += 1;
    saveRecord();
    root.classList.add('hushed');
    lookAtTitle();
    await show(); // the scale may have to slide to make room for the real price
    if (signal.aborted) return;
    root.classList.remove('hushed');
    root.classList.toggle('landing', !calm.matches);
    ruler.land();
    if (game.settlement !== 0) breathe(game.settlement > 0 ? 'up' : 'down');
  }

  // --- The end ---

  function showEnd() {
    const polaris = playPolaris(game.day, seed).profit;
    setTitle(formatDay(game.day.day).replace(/ (\d+),/, '\u00a0$1,')); // keep "January 13" together
    find('.outcome').textContent = `That day, power in the ${zoneName()} averaged ${money(game.real)} per MWh. ${describeSettlement(game)}`;
    showGain(find('.yours'), game.profit);
    showGain(find('.polaris-profit'), polaris);
    find('.verdict strong').textContent = `${describeWinner(game.profit, polaris)}.`;
    find('.verdict span').textContent = describeRecord();
    find('.action').textContent = 'Play another day';

    const { rounds, random, informed, best, worst } = explainProfit(game);
    const count = ({ trades }) => `${trades} ${trades === 1 ? 'trade' : 'trades'}`;
    const figures = [
      [random.gain, `from random traders (${count(random)})`],
      [informed.gain, `from better-informed ones (${count(informed)})`],
    ];
    if (best) figures.push([best.gain, `best round (round ${best.round})`]);
    if (worst) figures.push([worst.gain, `worst round (round ${worst.round})`]);
    find('.reasons dl').replaceChildren(...figures.map(([gain, label]) => figure(gain, label)));
    find('.strategy').innerHTML =
      `${POLARIS} priced around its own forecast of ${money(toCents(game.day.forecast))}, with a wider gap after ` +
      'bigger misses, and moved both prices down as it bought and up as it sold.';
    find('.advice').textContent = describeAdvice(lookBack(game, seed));
    // The last chart, as numbers
    find('tbody').innerHTML = rounds
      .map(({ round, bought, buy, sold, sell, gain }) => `<tr><th scope="row">${round}</th>
        <td>${describeTrades(bought, buy)}</td><td>${describeTrades(sold, sell)}</td>
        <td class="${colorOf(gain)}">${signed(gain)}</td></tr>`)
      .join('');
  }

  function showGain(element, gain) {
    element.textContent = signed(gain);
    element.classList.remove('up', 'down');
    if (gain !== 0) element.classList.add(colorOf(gain));
  }

  function figure(gain, label) {
    const row = document.createElement('div');
    const name = document.createElement('dt');
    name.textContent = label;
    const value = document.createElement('dd');
    showGain(value, gain);
    row.append(name, value);
    return row;
  }

  // --- The guide ---

  let tip = null; // the step on show, or null

  function moveGuide(step) {
    const hadFocus = find('.guide').contains(document.activeElement);
    tip = step !== null && step < GUIDE.length ? step : null;
    find('.guide').hidden = tip === null;
    if (tip === null) delete root.dataset.guide;
    else {
      root.dataset.guide = GUIDE[tip].about;
      find('.guide p').textContent = GUIDE[tip].text;
    }
    const isLast = tip === GUIDE.length - 1;
    find('.next-tip').hidden = isLast;
    find('.skip').hidden = isLast;
    if (hadFocus && (tip === null || isLast)) find('.action').focus();
  }
  on(find('.next-tip'), 'click', () => moveGuide(tip + 1));
  on(find('[name=sell]'), 'focus', () => tip !== null && GUIDE[tip].about === 'buy' && moveGuide(tip + 1)); // you've moved on
  on(find('.skip'), 'click', () => moveGuide(null));

  // --- Coming in ---

  if (game === null) pickGame();
  else marks.set(yours);
  show();
  if (game.state === 'trading') welcomeVisitors();
  if (game.state === 'revealed') ruler.land();
}

// --- Your record against Polaris ---
//
// It's kept in this browser. Some browsers don't allow that, and then it only
// lasts until the page is closed.

const RECORD = 'trading-floor-record';
const record = loadRecord();

function loadRecord() {
  try {
    const { games, wins } = JSON.parse(localStorage.getItem(RECORD));
    if (Number.isInteger(games) && Number.isInteger(wins)) return { games, wins };
  } catch {
    // Nothing saved yet, or saving isn't allowed.
  }
  return { games: 0, wins: 0 };
}

function saveRecord() {
  try {
    localStorage.setItem(RECORD, JSON.stringify(record));
  } catch {
    // The count still works until the page is closed.
  }
}

function describeRecord() {
  if (record.games === 0) return '';
  return `You've beaten Polaris in ${record.wins} of ${record.games} ${record.games === 1 ? 'game' : 'games'}.`;
}
