// The battery game: run a giant battery for one real, hidden day, and race Polaris.
//
// round.js decides what happens, timeline.js draws the day, and this file runs the clock between
// them. Nothing here looks further ahead than whatIsKnown() does, until the day is over.

import { formatDay, loadGameDay, loadGameDays, loadIndex } from '../js/data.js';
import { keepWhenHidden, recall } from '../js/keep.js';
import { whenLeaving } from '../js/leaving.js';
import { POLARIS } from '../js/polaris.js';
import { CHARGE, FULL, HOLD, play, SELL, turn } from './battery.js';
import { priceCss } from './colors.js';
import { advance, canDo, choose, isOver, minutesToGo, openRound, score } from './round.js';
import { makeTimeline } from './timeline.js';
import { CLUE, compareLeft, doing, dollars, FAIRNESS, gigawatts, GOAL, KEYS_AFTER, KINDS, LEAVES_OUT, LEFT_OVER, megawattHours, NAMES, raceText, RIVAL, shareText, signed, timeAt, TRUTH, verdict, welcome } from './words.js';

const PACE = 8; // minutes of the day in a second at 1x, so a whole day takes 3 minutes
const LONGEST_FRAME = 250; // milliseconds. A browser that stalls doesn't make the day jump.
const KEYS = { c: CHARGE, h: HOLD, s: SELL };
const button = (move, letter) => `<button type="button" data-move="${move}" aria-pressed="false" aria-keyshortcuts="${letter}"><b>${NAMES[move]}</b><span></span></button>`;

const PAGE = /* html */ `
  <section class="start" aria-label="Before you start">
    <h1>${GOAL.map((words) => `<span>${words}</span>`).join(' ')}</h1>
    <p class="welcome"></p>
    <p>${CLUE}</p>
    <p class="about-rival">${POLARIS} ${RIVAL}</p>
    <label class="field"><span>What kind of day?</span><select>${Object.entries(KINDS).map(([kind, name]) => `<option value="${kind}">${name}</option>`).join('')}</select></label>
    <button class="action begin" type="button">Start the day</button>
  </section>
  <section class="clock" aria-label="Clock">
    <p class="time"></p>
    <div class="pace"><button class="pause" type="button"></button><div class="speeds" role="group" aria-label="Speed"><button type="button" data-speed="1">1x</button><button type="button" data-speed="2">2x</button><button type="button" data-speed="4">4x</button></div></div>
  </section>
  <section class="race" aria-label="Money so far">
    <dl><div class="you"><dt>You</dt><dd></dd></div><div class="polaris-money"><dt>${POLARIS}</dt><dd></dd></div></dl>
  </section>
  <div class="timeline"></div>
  <section class="battery" aria-label="Your battery">
    <div class="gauge"><div class="cell"><i></i></div><p><b></b> <span></span></p></div>
    <div class="moves" role="group" aria-label="What your battery does">${button(CHARGE, 'c')}${button(HOLD, 'h')}${button(SELL, 's')}</div>
    <p class="doing"></p>
  </section>
  <section class="end" aria-label="How it went">
    <h1 class="verdict"></h1>
    <p class="share"></p>
    <p class="which"></p>
    <ol class="table"></ol>
    <button class="action again" type="button">Play another day</button>
    <p class="small">${FAIRNESS}</p>
    <p class="small">${LEAVES_OUT}</p>
  </section>
  <p class="trouble" hidden></p>
  <p class="truth small">${TRUTH}</p>
  <p class="spoken" role="status"></p>
`;

let visit = null; // set while the page is on screen

// A round waits here while you're on another page, and through a reload. The moves say it all.
const KEPT_AS = 'texas-grid-cosmos-battery-1'; // give it a new number if the days or the rules ever change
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
  root.className = 'game';
  root.innerHTML = PAGE;
  root.dataset.stage = 'loading';
  const find = (selector) => root.querySelector(selector);
  const on = (target, event, action) => target.addEventListener(event, action, { signal });
  const write = (selector, words) => {
    const element = find(selector);
    if (element.textContent !== words) element.textContent = words;
  };
  const say = (words) => write('.spoken', words);
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');

  const [days, { zones }] = await Promise.all([loadGameDays(), loadIndex()]);
  if (signal.aborted) return; // you left while it was loading

  const timeline = makeTimeline(find('.timeline'), { signal });
  let round = null;
  let number = null;
  let kind = 'any';
  let speed = 1;
  let city = '';
  let stage = 'loading'; // then ready, running, paused and over
  let asked = 0; // counts the days asked for, because an old one can arrive late
  let played = kept?.played ?? []; // the days you've finished, so a new one is really new

  packed = () => (round ? { number, played, kind, speed, moves: round.moves, minute: round.minute, move: round.move, begun: stage !== 'ready' } : kept);

  // --- A day begins ---

  async function open(next, saved = {}) {
    const mine = ++asked;
    const buttons = [find('.begin'), find('.again')];
    for (const one of buttons) one.disabled = true; // or you'd start the day that's on its way out
    let day;
    try {
      day = await loadGameDay(next);
    } catch (error) {
      if (signal.aborted || mine !== asked) return;
      console.error(error);
      find('.trouble').hidden = false;
      write('.trouble', error.message);
      for (const one of buttons) one.disabled = false;
      return;
    }
    if (signal.aborted || mine !== asked) return;
    find('.trouble').hidden = true;
    for (const one of buttons) one.disabled = false;
    number = next;
    round = openRound(day, saved);
    city = zones.find(({ id }) => id === day.zone).city;
    write('.welcome', welcome(city));
    timeline.restart();
    setStage(isOver(round) ? 'over' : saved.begun ? 'paused' : 'ready');
    showTurn();
    showClock();
  }

  // A hidden day of this kind that you haven't played. Once you've had them all, they start over.
  function pick() {
    const all = kind === 'any' ? days.hidden : days.kinds[kind];
    let fresh = all.filter((one) => !played.includes(one));
    if (!fresh.length) {
      played = played.filter((one) => !all.includes(one) || one === number);
      fresh = all.filter((one) => one !== number);
    }
    return fresh[Math.floor(Math.random() * fresh.length)];
  }

  function setStage(next) {
    stage = root.dataset.stage = next;
    write('.pause', stage === 'running' ? 'Pause' : 'Play');
  }

  // --- What's on screen ---

  // Whatever changes only when a turn ends, or when you flip the switch
  function showTurn() {
    const { known, me, moves, move } = round;
    const price = known.prices.at(-1);
    const over = stage === 'over';
    const cost = me.level ? (me.paid * 4) / (me.level * 5) : null; // for each megawatt-hour inside

    const early = price === undefined;
    timeline.name('price', over ? 'Price' : 'Price of power', over || early ? '' : dollars(price), over ? KEYS_AFTER.price : early ? 'The first one comes at 12:15 AM' : 'for a megawatt-hour', early ? '' : priceCss(price));
    timeline.name('left', 'Left over', over || !known.left.length ? '' : gigawatts(known.left.at(-1)), over || !known.left.length ? LEFT_OVER : compareLeft(known));
    timeline.name('battery', 'Your battery', '', over ? KEYS_AFTER.battery : '');

    timeline.draw({ known, levels: me.levels, moves, cost: over ? null : cost, hidden: over ? hiddenLines() : null, waiting: stage === 'ready' });

    find('.cell i').style.width = `${(me.level / FULL) * 100}%`;
    write('.gauge b', `${Math.round((me.level / FULL) * 100)}% full`);
    write('.gauge span', me.level && cost !== null ? `${megawattHours(me.level)} MWh at ${dollars(cost)} each` : '');
    write('.you dd', signed(me.profit));
    write('.polaris-money dd', signed(known.polaris));
    write('.doing', over ? '' : doing(round, minutesToGo(round)));
    for (const element of root.querySelectorAll('.moves button')) {
      const its = element.dataset.move;
      element.setAttribute('aria-pressed', String(its === move));
      element.disabled = !canDo(round, its) && its !== move;
      element.lastElementChild.textContent = under(its, element.disabled, price);
    }
  }

  // The words under a move: what this turn of it would come to at the last price. Near full or
  // near empty, only a part of a turn still fits.
  function under(move, off, price) {
    if (off) return move === CHARGE ? 'Full' : 'Empty';
    if (move === HOLD || price === undefined) return '';
    return `about ${signed(turn(round.me.level, move, price).cents)}`;
  }

  function showClock() {
    write('.time', timeAt(round.minute, round.known.clock));
    timeline.setMinute(still.matches ? round.known.turn * 15 : round.minute);
  }

  function hiddenLines() {
    const { auction, polaris, moves } = score(round);
    return { auction, polaris, levels: play(moves.polaris, round.known.prices).levels };
  }

  function finish() {
    setStage('over');
    if (!played.includes(number)) played.push(number);
    const result = score(round);
    write('.verdict', verdict(result));
    write('.share', `${shareText(result)} ${raceText(result)}`);
    write('.which', `It was ${formatDay(result.date)}, in ${city}. ${result.reason}`.trim());
    const rows = [['You', result.profit, 'you'], ['Knew every price', result.profits.best], ['Polaris', result.profits.polaris], ['The starter strategy', result.profits.strategy], ['Same hours every day', result.profits.same]]
      .filter(([, profit]) => profit !== undefined).sort(([, a], [, b]) => b - a);
    const most = Math.max(1, ...rows.map(([, profit]) => profit));
    find('.table').replaceChildren(...rows.map(([name, profit, mine]) => {
      const row = document.createElement('li');
      row.className = mine ?? '';
      row.innerHTML = '<span></span><i></i><b></b>';
      row.children[0].textContent = name;
      row.children[1].style.setProperty('--share', Math.max(profit / most, 0));
      row.children[2].textContent = dollars(profit);
      return row;
    }));
    showTurn();
    showClock();
    say(`The day is over. ${verdict(result)} ${raceText(result)}`);
  }

  // --- What you do ---

  function flip(move) {
    if (!['running', 'paused'].includes(stage) || !choose(round, move)) return;
    showTurn();
    say(doing(round, minutesToGo(round)));
  }

  const go = () => setStage(stage === 'running' ? 'paused' : 'running');

  function setSpeed(next) {
    speed = next;
    for (const element of root.querySelectorAll('[data-speed]')) element.setAttribute('aria-pressed', String(Number(element.dataset.speed) === speed));
  }

  on(find('.moves'), 'click', ({ target }) => flip(target.closest('button')?.dataset.move));
  on(find('.pause'), 'click', go);
  on(find('.speeds'), 'click', ({ target }) => target.dataset.speed && setSpeed(Number(target.dataset.speed)));
  on(find('.begin'), 'click', () => { if (stage === 'ready') { setStage('running'); find('.moves button').focus({ preventScroll: true }); } });
  on(find('select'), 'change', ({ target }) => { kind = target.value; open(pick()); });
  on(find('.again'), 'click', () => open(pick()));
  on(document, 'visibilitychange', () => document.hidden && stage === 'running' && setStage('paused'));
  on(window, 'keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.target.closest('select, input')) return;
    const move = KEYS[event.key.toLowerCase()];
    if (move) flip(move);
    if (event.key === ' ' && !event.target.closest('button, a') && ['running', 'paused'].includes(stage)) { event.preventDefault(); go(); }
  });

  // --- The clock ---

  let last = 0;
  let next = requestAnimationFrame(frame);
  whenLeaving(signal, () => cancelAnimationFrame(next));

  function frame(time) {
    const milliseconds = Math.min(time - last, LONGEST_FRAME);
    last = time;
    next = requestAnimationFrame(frame);
    if (!round) return;
    timeline.update(milliseconds / 1000, still.matches);
    if (stage !== 'running') return;
    const before = round.move;
    const ended = advance(round, (milliseconds / 1000) * PACE * speed);
    if (isOver(round)) return finish();
    if (ended) showTurn();
    showClock();
    if (round.move !== before) say(doing(round, minutesToGo(round))); // it's full or empty
  }

  // --- And go ---

  kind = kept?.kind in KINDS ? kept.kind : 'any';
  find('select').value = kind;
  setSpeed(kept?.speed ?? 1);
  const again = kept && days.hidden.includes(kept.number) ? kept : null;
  await open(again ? again.number : pick(), again ?? {});
  if (stage === 'over') finish();
}
