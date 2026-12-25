// The Strategy Lab: turn a way of playing into a rule, and play it on a whole year at once.
//
// The rule is a sentence you can change. Every change plays the practice year again, in the
// background, and the stars glide to where the new games ended.

import { formatDay, loadIndex, loadPlayDays } from '../js/data.js';
import { keepWhenHidden, recall } from '../js/keep.js';
import { newestOnly } from '../market/ask.js';
import { whatIsKnown } from '../market/day.js';
import { lastGame } from '../market/last_game.js';
import { isRule } from '../market/rules.js';
import { compare, playDay, sumUp } from '../market/year.js';
import { createConstellation } from './constellation.js';
import { createLessons } from './lessons-panel.js';
import { createMore } from './more.js';
import { keyOf, openYear, sameRule } from './practice.js';
import { createRacePanel } from './race-panel.js';
import { createSealPanel } from './seal-panel.js';
import { createSentence } from './sentence.js';
import { read, write } from './storage.js';
import { colorOf, describeChange, describeScore, HINTS, longDate, money, sayScore, shortDate, signed } from './words.js';

const PAGE = /* html */ `
  <h1 class="spoken">Strategy Lab</h1>
  <div class="top">
    <p class="note" role="status"></p>
    <p class="own"></p>
  </div>
  <div class="sentence" role="group" aria-label="Your rule"></div>

  <div class="year">
    <figure class="constellation"></figure>
    <section class="game" hidden>
      <div class="head"><h2 tabindex="-1"></h2><button class="back quiet" type="button">Back to the year</button></div>
      <div class="film"></div>
    </section>
    <div class="side">
      <p class="heads small" aria-hidden="true"><span>Practice</span><span>Sealed</span></p>
      <dl>
        <div class="average"><dt>average profit a game</dt><dd></dd></div>
        <div class="won"><dt>of games made money</dt><dd></dd></div>
        <div class="worst"><dt>worst day</dt><dd><button class="quiet" type="button"></button></dd></div>
        <div class="luck"><dt>could be luck</dt><dd></dd></div>
        <div class="games"><dt class="spoken">games played</dt><dd></dd></div>
      </dl>
      <div class="seal"></div>
    </div>
  </div>
  <p class="summary spoken" role="status"></p>

  <details class="more"></details>
  <section class="lessons"></section>
  <section class="races"></section>
  <p class="ways">
    <span>A good rule earns a little on most days and survives the worst one.</span>
    <a class="quiet" href="#/play/trade">Play a day with yours</a>
    <a class="quiet" href="#/play/paper">Or test one simple idea in the Paper Trader</a>
  </p>
`;

const FIRST_RULE = { start: 'auction', gap: 0.22, narrow: true, lean: 'little', storm: 'double' };
const SEEN = 'texas-grid-cosmos-lab-seen'; // the last game this page has already started from
const REST = 300; // milliseconds without a change, and then a rule has settled

let visit = null; // set while the Lab is on screen
let year = null; // the practice year, and every rule that has played it
let rule = recall('lab'); // the one on the page. It's still here when you come back.
if (!isRule(rule)) rule = FIRST_RULE;
keepWhenHidden('lab', () => rule);

export function unmount() {
  visit.abort();
}

export async function mount(root) {
  visit = new AbortController();
  const { signal } = visit;
  root.className = 'page lab';
  root.innerHTML = PAGE;
  const find = (selector) => root.querySelector(selector);
  const on = (target, event, action) => target.addEventListener(event, action, { signal });

  const [days, { zones }] = await Promise.all([loadPlayDays(), loadIndex()]);
  if (signal.aborted) return; // you left while the year was loading
  if (year?.days !== days) year = openYear(days);
  const isStormy = (day) => whatIsKnown(day, 0).stormy;
  const zoneOf = ({ zone }) => zones.find(({ id }) => id === zone).name;

  // --- The rule on the page ---

  const game = lastGame(); // the last one you played yourself, or null
  let mine = rule; // the last rule that was yours, to go back to after looking at another
  let shown = null; // { rule, profits, score } of the year on show

  const sentence = createSentence(find('.sentence'), {
    onChange(next) {
      mine = next;
      closeGame();
      put(next);
      introduce();
    },
    onVisit(name) {
      stars.explain(HINTS[name] ?? '');
      stars.showStorms(name === 'storm');
    },
    signal,
  });

  // Put a rule on the page and play the year with it.
  function put(next) {
    rule = next;
    sentence.show(rule);
    seal.clear();
    play(rule).catch(tellProblem);
  }

  const play = newestOnly(async (next) => {
    const profits = await year.profitsOf(next);
    if (!signal.aborted) showYear(next, profits);
  });

  function showYear(next, profits) {
    shown = { rule: next, profits, score: sumUp(profits) };
    stars.show(profits);
    writeScore('practice', shown.score);
    clearTimeout(resting);
    resting = setTimeout(settle, REST);
  }

  // Once a rule stops changing, everything else catches up with it.
  let resting = 0;
  function settle() {
    if (signal.aborted || !sameRule(shown.rule, rule)) return;
    find('.summary').textContent = sayScore(shown.score);
    seal.show(shown.rule, shown.score);
    more.show(shown.rule, shown.profits);
    races.show(shown.rule);
  }

  function tellProblem(error) {
    if (signal.aborted) return;
    console.error(error);
    tell(`The year didn't play. ${error.message}`);
  }

  // --- The line above the sentence ---

  // Say something, and offer one thing to do about it. Your own style waits on the right, unless
  // it's on the page already or something else is on offer.
  function tell(text, action) {
    find('.note').replaceChildren(text);
    find('.own').hidden = Boolean(action) || (game !== null && sameRule(rule, game.rule));
    if (!action) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'quiet';
    button.textContent = action.name;
    button.addEventListener('click', action.act, { signal });
    find('.note').append(' ', button);
  }

  const introduce = () =>
    tell(`This rule plays ${days.length} hidden days. Change any underlined part.`);

  // A rule from a lesson, a rival or your saved ones. It says whose it is, and yours is one press away.
  function borrow(next, text) {
    closeGame();
    put(next);
    tell(text, sameRule(next, mine) ? null : { name: 'Back to my rule', act: () => adopt(mine) });
    window.scrollTo({ top: 0, behavior: calm() ? 'instant' : 'smooth' });
  }

  // Make a rule yours. The button that did it is gone now, so the keyboard goes to the sentence.
  function adopt(next) {
    mine = next;
    closeGame();
    put(next);
    introduce();
    sentence.part('start').querySelector('select').focus({ preventScroll: true });
  }

  const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // --- Your own style ---

  const nameOf = (one) => `${one.day} ${one.profit} ${keyOf(one.rule)}`;

  function offerStyle() {
    const own = find('.own');
    if (game) {
      own.innerHTML = '<button class="quiet" type="button">Use my style</button>';
      on(own.firstChild, 'click', useStyle);
    } else {
      own.innerHTML = '<a href="#/play/trade">Play a day</a>, and the Lab can copy your style.';
    }
  }

  async function useStyle() {
    mine = game.rule;
    closeGame();
    put(game.rule);
    const text = `This is how you played ${longDate(game.day)}.`;
    tell(text);
    if (!game.change) return;
    const both = await Promise.all([game.change, game.rule].map(year.profitsOf));
    const { average, luck } = compare(...both);
    if (signal.aborted || !sameRule(rule, game.rule) || average <= 0) return;
    tell(`${text} ${describeChange(game.rule, game.change)}, and it makes ${money(average)} more a game, give or take ${money(luck)}.`, {
      name: 'Try it',
      act: () => adopt(game.change),
    });
  }

  // --- The numbers ---

  // Practice goes in each row's first cell, and the sealed year's score beside it.
  function writeScore(which, score) {
    const words = score && describeScore(score);
    for (const part of ['average', 'won', 'worst', 'luck', 'games']) {
      const row = find(`.side .${part}`);
      let cell = row.querySelector(which === 'practice' ? 'dd' : '.sealed');
      if (!score) {
        cell?.remove();
        continue;
      }
      if (!cell) {
        cell = document.createElement('dd');
        cell.className = 'sealed';
        row.append(cell);
      }
      const place = cell.querySelector('button') ?? cell;
      place.textContent = words[part];
      if (part === 'average' || part === 'worst') place.dataset.color = colorOf(score[part]);
    }
    find('.side').classList.toggle('graded', which === 'sealed' && Boolean(score));
  }

  on(find('.worst button'), 'click', ({ currentTarget }) => openGame(shown.profits.indexOf(shown.score.worst), currentTarget));

  // --- One game ---

  const figure = find('.constellation');
  const stars = createConstellation(figure, {
    days,
    isStormy,
    sayGame(i) {
      const [day, cents] = [days[i], shown.profits[i]];
      return {
        title: `${shortDate(day.day)}, ${zoneOf(day)}`,
        profit: signed(cents),
        color: colorOf(cents),
        aloud: `${longDate(day.day)}, ${zoneOf(day)}, ${isStormy(day) ? 'stormy, ' : ''}${signed(cents)}`,
      };
    },
    onOpen: (i) => openGame(i),
    signal,
  });

  let watching = null; // set while a game is open
  let opener = null; // what to go back to afterward

  async function openGame(i, from = null) {
    const day = days[i];
    const market = playDay(day, rule);
    watching?.abort();
    watching = new AbortController();
    opener = from ?? { focus: () => stars.focus(i) };
    const box = find('.film');
    const profit = document.createElement('strong');
    const cents = market.traders[0].profit;
    profit.className = colorOf(cents);
    profit.textContent = signed(cents);
    find('.game h2').replaceChildren(`${formatDay(day.day)}, ${zoneOf(day)}. Your rule: `, profit);
    box.replaceChildren();
    figure.hidden = true;
    find('.game').hidden = false;
    find('.game h2').focus({ preventScroll: true });
    const { signal: closed } = watching;
    try {
      const { showGame } = await import('../trade/replay.js');
      if (closed.aborted) return;
      showGame(box, { day, market }, closed);
      find('.game').scrollIntoView({ block: 'nearest', behavior: calm() ? 'instant' : 'smooth' });
    } catch (error) {
      if (closed.aborted) return;
      console.error(error);
      box.textContent = `This game didn't open. ${error.message}`;
    }
  }

  function closeGame() {
    if (!watching) return false;
    watching.abort();
    watching = null;
    find('.game').hidden = true;
    figure.hidden = false;
    find('.film').replaceChildren();
    return true;
  }

  const goBack = () => closeGame() && opener.focus({ preventScroll: true });
  on(find('.back'), 'click', goBack);
  on(find('.game'), 'keydown', ({ key }) => key === 'Escape' && goBack());
  signal.addEventListener('abort', closeGame, { once: true });

  // --- The rest of the page ---

  const seal = createSealPanel(find('.seal'), {
    onGrade: (score) => writeScore('sealed', score),
    onUse: (first) => borrow(first, 'This is the rule from your first look.'),
    page: root,
    signal,
  });
  const more = createMore(find('.more'), {
    days,
    isStormy,
    onUse: (theirs, name) => borrow(theirs, `This is how ${name} plays, in your seat.`),
    signal,
  });
  createLessons(find('.lessons'), { year, onOften: borrow, signal });
  const races = createRacePanel(find('.races'), {
    year,
    onUse(saved, name) {
      mine = saved;
      borrow(saved, `This is ${name}, one of your saved rules.`);
    },
    signal,
  });

  // The storm part also brings out the stormy days while the mouse is on it.
  const storms = sentence.part('storm');
  on(storms, 'pointerenter', () => stars.showStorms(true));
  on(storms, 'pointerleave', () => stars.showStorms(storms.contains(document.activeElement)));

  // --- Begin ---

  offerStyle();
  // Start from your last game, unless the Lab already did.
  if (game && nameOf(game) !== read(SEEN)) {
    write(SEEN, nameOf(game));
    await useStyle();
  } else {
    introduce();
    put(rule);
  }
  await year.profitsOf(rule); // so a year that can't be played says so
}
