// The Desk: replay a real, hidden day of power prices, and trade it with play money.
//
// engine.js decides what happens, chart.js draws it, and this file runs the clock between
// them. Nothing on this page looks further ahead than whatIsKnown() does.

import { formatDay, loadDesk, loadDeskDay, loadIndex } from '../js/data.js';
import { keepWhenHidden, recall } from '../js/keep.js';
import { whenLeaving } from '../js/leaving.js';
import { closePopover, openPopover } from '../js/popovers.js';
import { onPress } from '../js/press.js';
import { keepWhole } from '../js/scale.js';
import { TRUTH } from '../play/truth.js';
import { breathe, hushSky } from '../sky/sky.js';
import { showBriefing } from './briefing.js';
import { accountWorth, act, advance, averageEntry, isFar, ladder, marginUsed, openDesk, openProfit, priceNow, problemWith, replay, skip, START, waitingOrders } from './engine.js';
import { opensAt, QUARTER, reveal, whatIsKnown } from './known.js';
import { explain, standsOut } from './moves.js';
import { makePanels } from './panels.js';
import { headline, lessonOf, profitOf, whatMattered } from './story.js';
import { makeTicket } from './ticket.js';
import { aboutMargin, colorOf, dollars, GOAL, moveText, newsOf, orderText, positionText, price, problemText, signed, signedPrice, timeAt, WELCOME } from './words.js';

const PACE = 3.6; // market minutes a second at 1x, so the 18 hours take 5 minutes
const LONGEST_FRAME = 250; // milliseconds. A browser that stalls doesn't make the day jump.
const REPLAY = 7000; // milliseconds to watch your trades again
const STEPS = 4; // rows of the order book on each side
const HUSH = 0.6; // how far the sky dims behind the chart
const TOGETHER = 15; // market minutes. Two pieces of news this close stay up side by side.
const OLD_NEWS = 60; // market minutes until a newcomer sees the first words again

const PAGE = /* html */ `
  <p class="goal">${GOAL}</p>
  <div class="top">
    <div class="quote"><h1></h1><p class="now"><span class="price"></span> <span class="change"></span></p></div>
    <p class="hint"></p>
  </div>
  <div class="bar">
    <div class="time">
      <button class="go" type="button"></button>
      <div class="speeds" role="group" aria-label="Speed"><button type="button" data-speed="1">1x</button><button type="button" data-speed="5">5x</button><button type="button" data-speed="20">20x</button></div>
      <button class="quiet skip" type="button"><span class="wide">Skip to the next big move</span><span class="narrow">Next big move</span></button>
    </div>
    <div class="drawers">
      <button type="button" data-side="sell" popovertarget="desk-ticket">Sell <span></span></button>
      <button type="button" data-side="buy" popovertarget="desk-ticket">Buy <span></span></button>
      <button class="quiet" type="button" popovertarget="desk-conditions">Conditions</button>
    </div>
    <p class="truth small">${TRUTH}</p>
  </div>
  <aside class="conditions" id="desk-conditions" popover aria-label="Conditions"></aside>
  <div class="middle">
    <div class="candles" role="group" aria-label="Candle size"><button type="button" data-size="5">5 min</button><button type="button" data-size="15">15 min</button><button type="button" data-size="60">1 hour</button></div>
    <div class="chart"></div>
    <section class="briefing" aria-label="Before the open"></section>
    <section class="account" aria-label="Your account">
      <dl>
        <div><dt>Account</dt><dd class="worth"></dd></div>
        <div class="during"><dt>Open profit</dt><dd class="open"></dd></div>
        <div><dt class="closed-name"></dt><dd class="closed"></dd></div>
        <div class="during"><dt>Margin used</dt><dd class="margin"></dd></div>
        <div class="after"><dt>Fees</dt><dd class="fees"></dd></div>
      </dl>
      <p class="holding"><span></span> <button class="quiet close" type="button">Close it now</button></p>
      <p class="about-margin small"></p>
      <ul class="orders"></ul>
    </section>
  </div>
  <div class="side">
    <section class="ending" hidden>
      <p class="mattered"></p>
      <p class="lesson"></p>
      <div><button class="action again" type="button">Play another day</button><button class="quiet watch" type="button">Watch my trades</button></div>
    </section>
    <section class="ticket" id="desk-ticket" popover aria-label="New order"></section>
    <section class="book">
      <h2>Order book</h2>
      <table><thead class="spoken"><tr><th>Price</th><th>Contracts</th></tr></thead><tbody></tbody></table>
      <p class="small">Simulated. The best price trades first, then the earliest order.</p>
    </section>
  </div>
  <p class="spoken" role="status"></p>
`;

let visit = null; // set while the page is on screen

// A day waits here while you're on another page, and through a reload. The engine can play it
// again from its list of actions, so that's all that's kept.
const KEPT_AS = 'texas-grid-cosmos-desk-2'; // give it a new number if the engine's results or the days' prices ever change
const SEEN_AS = 'texas-grid-cosmos-desk-seen';
let kept = recall(KEPT_AS);
let packed = () => kept;
keepWhenHidden(KEPT_AS, () => packed());

export function unmount() {
  kept = packed();
  packed = () => kept;
  visit.abort();
}

export async function mount(root) {
  visit = new AbortController();
  const { signal } = visit;
  root.className = 'page desk';
  hushSky(HUSH); // until you leave for another page
  root.innerHTML = PAGE;
  root.dataset.stage = 'loading';
  const find = (selector) => root.querySelector(selector);
  const on = (target, event, action) => target.addEventListener(event, action, { signal });
  const write = (selector, words) => {
    const element = find(selector);
    const text = keepWhole(words);
    if (element.textContent !== text) element.textContent = text;
  };

  const [{ days, usualMove, tested }, { zones }, { makeChart }] = await Promise.all([loadDesk(), loadIndex(), import('./chart.js')]);
  if (signal.aborted) return; // you left while it was loading

  let day = null;
  let game = null;
  let session = null; // { number, seed }: which day this is, and which crowd
  let city = '';
  let chart = null;
  let panels = null;
  let stop = null; // stops the chart of the day before
  let stage = 'loading'; // then ready, running, paused and over
  let speed = 1;
  let size = 15; // minutes in a candle
  let traded = false;
  whenLeaving(signal, () => stop?.abort());

  const ticket = makeTicket(find('.ticket'), { signal, onPlace: place });
  packed = () => (game ? { ...session, minute: game.minute, log: game.log, speed, size } : kept);

  // --- A day begins ---

  async function begin({ number, seed, minute = null, log = [] }) {
    day = await loadDeskDay(number);
    if (signal.aborted) return;
    session = { number, seed };
    game = minute === null ? openDesk(day, seed) : replay(day, seed, log, minute);
    ({ city } = zones.find(({ id }) => id === day.zone));
    const known = whatIsKnown(day, game.minute);
    stop?.abort();
    stop = new AbortController();
    find('.chart').replaceChildren();
    panels = makePanels(find('.conditions'), { city, tested });
    chart = await makeChart(find('.chart'), { signal: stop.signal, clock: known.clock, minutes: known.minutes, usual: known.terms.usual, onDrag: drag, onCancel: cancel });
    if (signal.aborted) return;
    chart.setSize(size);
    chart.draw(game.prices, game.volumes);
    showBriefing(find('.briefing'), whatIsKnown(day, 0)); // at midnight, before the day has a price or a reading of its own
    traded = game.fills.length > 0 || waitingOrders(game).length > 0;
    said = {};
    find('.ending').hidden = true;
    setStage(game.over ? 'over' : log.length || minute > opensAt(day) ? 'paused' : 'ready');
    if (game.over) finish(false);
    else show();
  }

  // A day you haven't seen yet. Once you've seen them all, they start over.
  function deal() {
    let seen = [];
    try {
      seen = JSON.parse(localStorage.getItem(SEEN_AS)) ?? [];
    } catch {
      // Nothing is kept in this browser, so any day will do.
    }
    if (!Array.isArray(seen) || seen.length >= days) seen = [];
    const fresh = Array.from({ length: days }, (_, i) => i + 1).filter((number) => !seen.includes(number));
    const number = fresh[Math.floor(Math.random() * fresh.length)];
    try {
      localStorage.setItem(SEEN_AS, JSON.stringify([...seen, number]));
    } catch {
      // The same day may come up again, and that's fine.
    }
    return { number, seed: number };
  }

  // --- The clock ---

  let owed = 0; // market minutes that haven't been played yet
  let last = 0;

  function setStage(next) {
    stage = next;
    root.dataset.stage = next;
    const running = stage === 'running';
    write('.go', running ? 'Pause' : stage === 'ready' ? 'Start the day' : 'Continue');
    if (running) {
      owed = 0;
      last = performance.now();
      requestAnimationFrame(frame);
    }
  }

  function frame(time) {
    if (stage !== 'running' || signal.aborted) return;
    owed += (Math.min(Math.max(time - last, 0), LONGEST_FRAME) / 1000) * PACE * speed;
    last = time;
    const minutes = Math.floor(owed);
    if (minutes) {
      owed -= minutes;
      pass(advance(game, day, minutes));
    }
    requestAnimationFrame(frame);
  }

  // Take the next state of the game, and say what happened on the way: to you, and to the price.
  function pass(next, skipped = false) {
    const [fills, events] = [next.fills.slice(game.fills.length), next.events.slice(game.events.length)];
    const move = moveSince(game, next, skipped);
    game = next;
    tell(newsOf(game, fills, events), move);
    if (events.some(({ what }) => what === 'forced')) setStage('paused');
    chart.step(game.prices, game.volumes);
    if (game.over) finish(true);
    else show();
  }

  // The sentence about a big move. You always get one when you skip to it. While time runs, only a
  // jump that stands out brings one.
  function moveSince(before, now, skipped) {
    if (now.over) return '';
    const about = (known) => moveText(explain(known), known.clock);
    if (skipped) return isFar(before.fair, now.fair, now.terms) ? about(whatIsKnown(day, now.minute)) : '';
    // At 20x, a slow browser can pass two quarters at once.
    for (let quarter = Math.floor(now.minute / QUARTER); quarter > Math.floor(before.minute / QUARTER); quarter--) {
      const known = whatIsKnown(day, quarter * QUARTER);
      if (standsOut(known)) return about(known);
    }
    return '';
  }

  // What the page told you last about yourself (news) and about the price (move). If one comes right
  // after the other, both stay up. Screen readers only hear what's new.
  let said = {};

  function tell(news, move = '') {
    const fresh = Object.entries({ news, move }).filter(([, text]) => text);
    if (!fresh.length) return;
    for (const [about, text] of fresh) said[about] = { text, minute: game.minute };
    write('.spoken[role="status"]', fresh.map(([, text]) => text).join(' '));
    showHint();
  }

  function showHint() {
    const all = [said.news, said.move].filter(Boolean);
    const newest = Math.max(...all.map(({ minute }) => minute));
    const text = all.filter(({ minute }) => minute >= newest - TOGETHER).map((one) => one.text).join(' ');
    write('.hint', !traded && !(game.minute - newest < OLD_NEWS) ? WELCOME : text);
  }

  // --- What you do ---

  function attempt(action) {
    const problem = problemWith(game, action);
    if (problem) {
      const order = game.orders.find(({ id, role }) => id === action.id && !role);
      const side = action.side ?? order?.side ?? (game.position > 0 ? 'buy' : 'sell');
      tell(problemText(problem, { side, room: 0, margin: game.terms.margin }));
      show(); // puts a dragged line back
      return false;
    }
    traded = true;
    pass(act(game, action));
    return true;
  }

  function cancel(id) {
    attempt({ do: 'cancel', id });
    keepPlace();
  }

  // A button that goes away takes the keyboard's place on the page with it, so give it a new one.
  function keepPlace() {
    const at = document.activeElement;
    if (at === document.body || at.hidden) (find('.orders button') ?? find('.go')).focus({ preventScroll: true });
  }

  function place(order) {
    if (!attempt(order)) return;
    closePopover(find('.ticket'));
    if (order.type !== 'market') tell(`Waiting: ${orderText(waitingOrders(game).findLast(({ role }) => !role) ?? { ...order, left: order.size })}.`);
    if (stage !== 'over') setStage('running');
  }

  // Pulling a line away from your entry price sets a take-profit or a stop-loss.
  function drag(id, to, done) {
    if (!done) return;
    if (id !== 'entry') {
      if (game.orders.find((order) => order.id === id)?.price !== to) attempt({ do: 'move', id, price: to });
      return;
    }
    if (to === averageEntry(game)) return; // let go where it started, or put back with Escape
    const wins = Math.sign(game.position) * (to - priceNow(game)) > 0;
    attempt({ do: 'exits', ...game.exits, [wins ? 'take' : 'loss']: to });
  }

  onPress(find('.go'), find('.go'), () => setStage(stage === 'running' ? 'paused' : 'running'), signal);
  onPress(find('.skip'), find('.skip'), () => {
    setStage('paused');
    pass(skip(game, day), true);
  }, signal);
  onPress(find('.close'), find('.close'), () => {
    attempt({ do: 'close' });
    keepPlace();
  }, signal);
  onPress(find('.again'), root, async () => {
    await begin(deal());
    if (!signal.aborted) find('.go').focus({ preventScroll: true });
  }, signal);
  onPress(find('.watch'), root, watch, signal);

  on(find('.speeds'), 'click', ({ target }) => {
    if (target.dataset.speed) speed = Number(target.dataset.speed);
    show();
  });
  on(find('.candles'), 'click', ({ target }) => {
    if (!target.dataset.size) return;
    size = Number(target.dataset.size);
    chart.setSize(size);
    show();
  });
  on(find('.orders'), 'click', ({ target }) => target.dataset.id && cancel(Number(target.dataset.id)));
  on(find('.bar'), 'click', ({ target }) => {
    const { side } = target.closest('button')?.dataset ?? {};
    if (side) ticket.choose({ side });
  });
  on(document, 'visibilitychange', () => document.hidden && stage === 'running' && setStage('paused'));

  // On a phone the ticket and the conditions cover the chart, so time waits for you.
  let resume = false;
  for (const box of root.querySelectorAll('[popover]')) {
    on(box, 'toggle', ({ newState }) => {
      if (newState === 'open') {
        resume = stage === 'running';
        if (resume) setStage('paused');
      } else if (resume && stage === 'paused' && !openPopover(root)) setStage('running');
    });
  }

  // --- What you see ---

  function show() {
    const known = whatIsKnown(day, game.minute);
    const now = priceNow(game);
    const change = Math.round(now - game.prices[opensAt(day)]);
    write('h1', `Power around ${city}, ${timeAt(game.minute, known.clock)}`);
    write('.now .price', price(now));
    write('.change', change || traded ? `${signedPrice(change)} since 6 AM` : 'per megawatt-hour');
    find('.change').className = `change ${colorOf(change)}`;
    showHint();
    for (const button of root.querySelectorAll('[data-speed]')) button.setAttribute('aria-pressed', Number(button.dataset.speed) === speed);
    for (const button of root.querySelectorAll('[data-size]')) button.setAttribute('aria-pressed', Number(button.dataset.size) === size);
    for (const button of root.querySelectorAll('.bar [data-side]')) {
      const order = game.book[button.dataset.side === 'buy' ? 'sell' : 'buy'][0];
      button.querySelector('span').textContent = price(order?.price ?? now);
    }
    panels(known);
    ticket.show(game);
    showAccount();
    showBook();
    chart.lines(linesOf(game));
  }

  function showAccount() {
    const [open, closed] = [openProfit(game), game.cash - START];
    write('.worth', dollars(accountWorth(game)));
    write('.margin', dollars(marginUsed(game)));
    write('.fees', dollars(game.fees));
    write('.closed-name', game.over ? 'Profit' : 'Closed profit');
    for (const [selector, amount] of [['.open', open], ['.closed', closed]]) {
      write(selector, signed(amount));
      find(selector).className = `${selector.slice(1)} ${colorOf(amount)}`;
    }
    write('.holding span', positionText(game, averageEntry(game)));
    find('.close').hidden = !game.position;
    write('.about-margin', game.position ? aboutMargin(game.terms) : '');
    const orders = waitingOrders(game);
    const state = orders.map((order) => `${order.id} ${orderText(order)}`).join();
    if (find('.orders').dataset.state === state) return;
    find('.orders').dataset.state = state;
    find('.orders').replaceChildren(...orders.map((order) => {
      const row = document.createElement('li');
      const text = document.createElement('span');
      text.textContent = keepWhole(orderText(order));
      row.append(text);
      if (order.role !== 'forced') {
        const button = Object.assign(document.createElement('button'), { type: 'button', className: 'quiet', textContent: 'Cancel', ariaLabel: `Cancel: ${orderText(order)}` });
        button.dataset.id = order.id;
        row.append(' ', button);
      }
      return row;
    }));
  }

  function showBook() {
    const sells = ladder(game, 'sell', STEPS).reverse();
    const buys = ladder(game, 'buy', STEPS);
    const most = Math.max(...[...sells, ...buys].map(({ crowd, yours }) => crowd + yours), 1);
    const row = (side) => ({ price: at, crowd, yours }) =>
      `<tr class="${side}" style="--share: ${(crowd + yours) / most}"><td>${price(at)}</td><td>${crowd + yours}${yours ? ` <strong>(${yours} yours)</strong>` : ''}</td></tr>`;
    const gap = sells.length && buys.length ? sells.at(-1).price - buys[0].price : null;
    find('.book tbody').innerHTML = `${sells.map(row('sell')).join('')}<tr class="gap"><td colspan="2">${gap === null ? '' : `Gap ${price(gap)}`}</td></tr>${buys.map(row('buy')).join('')}`;
  }

  // --- The day is over ---

  function finish(fresh) {
    setStage('over');
    const { date } = reveal(day, game.minute);
    const { clock } = whatIsKnown(day, game.minute);
    const profit = profitOf(game);
    write('h1', headline(game));
    write('.hint', `This was ${formatDay(date)}, around ${city}.`);
    write('.spoken[role="status"]', headline(game));
    write('.mattered', whatMattered(game, clock) ?? '');
    write('.lesson', lessonOf(game, { opened: game.prices[opensAt(day)], usualMove }));
    find('.ending').hidden = false;
    find('.watch').hidden = !game.fills.length;
    showAccount();
    chart.lines([]);
    chart.draw(game.prices, game.volumes);
    chart.marks(marksOf(game));
    if (!fresh) return;
    if (root.contains(document.activeElement)) { // most buttons are gone now, so the keyboard goes to the result
      find('h1').tabIndex = -1;
      find('h1').focus({ preventScroll: true });
    }
    if (profit) breathe(Math.sign(profit));
    if (game.fills.length && !matchMedia('(prefers-reduced-motion: reduce)').matches) watch();
  }

  // Your trades again, in a few seconds
  let watching = 0;
  function watch() {
    const mine = ++watching;
    const from = opensAt(day);
    const started = performance.now();
    const all = marksOf(game);
    const whole = game;
    function next(time) {
      if (signal.aborted || mine !== watching || game !== whole) return;
      const share = Math.min(Math.max(time - started, 0) / REPLAY, 1);
      const minute = Math.round(from + share * (whole.minutes - from));
      chart.draw(whole.prices.slice(0, minute + 1), whole.volumes.slice(0, minute + 1));
      chart.marks(all.filter((mark) => mark.minute <= minute));
      if (share < 1) requestAnimationFrame(next);
    }
    requestAnimationFrame(next);
  }

  if (kept?.speed) ({ speed, size } = kept);
  try {
    await begin(kept?.number ? kept : deal());
  } catch (error) {
    if (!kept) throw error;
    console.error(error); // a day kept by an older version may not fit anymore
    kept = null;
    await begin(deal());
  }
}

// The lines on the chart: what you hold, and every order that waits at a price
function linesOf(game) {
  const { position } = game;
  const entry = averageEntry(game);
  const lines = position ? [{ id: 'entry', kind: 'entry', side: position > 0 ? 'buy' : 'sell', price: entry, text: `${position > 0 ? 'Own' : 'Short'} ${Math.abs(position)}`, amount: '', movable: true, cancelable: false }] : [];
  for (const { id, side, type, price: at, left, role } of waitingOrders(game)) {
    if (type === 'market') continue;
    const text = role ? { take: 'Take-profit', loss: 'Stop-loss' }[role] : `${side === 'buy' ? 'Buy' : 'Sell'} ${left}`;
    lines.push({ id, kind: role ?? type, side, price: at, text, amount: role ? signed(position * at - game.basis) : '', movable: true, cancelable: true });
  }
  return lines;
}

// One mark for each order that filled, at its average price
function marksOf({ fills }) {
  const marks = new Map();
  for (const { order, minute, side, size, price: at } of fills) {
    const mark = marks.get(order) ?? { minute, side, size: 0, money: 0 };
    marks.set(order, { ...mark, size: mark.size + size, money: mark.money + size * at });
  }
  return [...marks.values()].map(({ money, ...mark }) => ({ ...mark, price: money / mark.size, text: `${mark.side === 'buy' ? 'Bought' : 'Sold'} ${mark.size}` }));
}
