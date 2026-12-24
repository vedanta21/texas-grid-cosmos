// The Prediction Market section: five yes or no questions about hidden past days,
// and play money to bet on your own answers.
//
// The rules and all the arithmetic are in market.js. This file shows them.

import { formatDay, loadQuestions } from '../js/data.js';
import { isWhole, keepWhenHidden, recall } from '../js/keep.js';
import { whenLeaving } from '../js/leaving.js';
import { POLARIS, STAR } from '../js/polaris.js';
import { formatPrice } from '../js/scale.js';
import { breathe, hushSky } from '../sky/sky.js';
import { createDayChart, loadDay } from './day.js';
import {
  START_MONEY, betTo, brierScore, chanceAt, extendStreak, newGame, nextQuestion, percentOf, placeBet, polarisOpens,
  polarisReplies, questionOf, reachOf, readStreak, settle, winnerOf,
} from './market.js';
import { DIAL, createDial, smallMoon } from './moon.js';
import { describeBet } from './words.js';

const PAGE = /* html */ `
  <section class="play">
    <div class="read">
      <ol class="progress"></ol>
      <p class="when">On a hidden day in the past year:</p>
      <h1 id="predict-question"></h1>
      <div class="facts">
        <ul class="clues" id="predict-clues"></ul>
        <div class="result"><h2></h2><p class="small"></p></div>
      </div>
    </div>

    <div class="act">
      <div class="sight">${DIAL}</div>
      <div class="words">
        <p class="offer"></p>
        <dl class="figures"></dl>
      </div>
      <div class="go"><button class="action" type="button"></button><p class="small"></p></div>
    </div>

    <figure class="day">
      <figcaption class="small">
        <span class="caption">What each hour cost that day</span>
        <span class="reading"></span>
      </figcaption>
      <div class="hours">
        <div class="drawing"></div>
        <span class="real-name">Real price</span>
        <span class="forecast-name">${POLARIS}</span>
        <input type="range" min="0" aria-label="Hour of the day">
      </div>
      <p class="problem-here"></p>
    </figure>
  </section>

  <section class="over" hidden>
    <div>
      <h1 tabindex="-1"></h1>
      <table>
        <thead><tr><td></td><th scope="col">You</th><th scope="col">${POLARIS}</th></tr></thead>
        <tbody></tbody>
      </table>
      <p class="small">The Brier score is the average of how far each chance was from what happened, squared. 0 is perfect, always saying 50% scores 0.25, and the lower score wins.</p>
      <p class="small">Profit isn't the contest, because Polaris always bets first. Each bet moves the odds by a logarithmic market scoring rule: the further you push them, the more it costs.</p>
      <p class="streak"></p>
      <button class="action" type="button">Play again</button>
    </div>
    <ol class="days"></ol>
  </section>

  <p class="fine-print small">
    Play money, real days: every question is about a day in the last 12 months, in one of Texas's 8 price zones. Prices are
    wholesale dollars per megawatt-hour, which most homes don't pay. Polaris forecast these days afterward, using only what
    was known by 10 AM the day before, just like your clues.
  </p>
  <p class="spoken" role="status"></p>
`;

const GLIDE = 1100; // milliseconds for the light to settle
const SAVED_AS = 'texas-grid-cosmos-streak';

let visit = null; // set while the market is on screen
let streak = null; // right calls in a row, and the best ever

// Kept here, so coming back from another section picks up where you left. So does
// reloading the page. The hints go away once you've learned: after your first bet.
const KEPT_AS = 'texas-grid-cosmos-predict-1'; // give it a new number if a game's parts ever change
let { game, learned } = recall(KEPT_AS) ?? { game: null, learned: false };
keepWhenHidden(KEPT_AS, () => ({ game, learned }));

export function unmount() {
  visit.abort();
}

export async function mount(root) {
  visit = new AbortController();
  const { signal } = visit;
  root.className = 'page predict';
  root.innerHTML = PAGE;
  const find = (selector) => root.querySelector(selector);
  const on = (target, event, action) => target.addEventListener(event, action, { signal });

  const questions = await loadQuestions();
  if (signal.aborted) return; // you left while the questions were loading
  if (!isWhole(game, newGame(questions, 0))) game = null;
  streak ??= loadStreak();

  const play = find('.play');
  const action = find('.go .action');
  const dial = createDial(find('.sight'), slide, signal);
  const chart = createDayChart(find('.day'), signal);
  let day = null; // the hidden day's prices, on their way

  // --- Moving the light ---

  let gliding = null; // the next frame, while something is moving

  function stopGliding() {
    cancelAnimationFrame(gliding);
    gliding = null;
  }
  whenLeaving(signal, stopGliding);

  // Ease from one share of light to another, or jump there if motion is reduced.
  function glide(from, to, draw, done = () => {}) {
    stopGliding();
    const jump = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const start = performance.now();
    const step = (now) => {
      const time = jump ? 1 : Math.min(1, Math.max(0, now - start) / GLIDE);
      draw(from + (to - from) * (1 - (1 - time) ** 3)); // start fast, then settle
      gliding = time < 1 ? requestAnimationFrame(step) : null;
      if (time === 1) done();
    };
    step(start);
  }

  // --- One question ---

  function start() {
    game = newGame(questions, Math.floor(Math.random() * 2 ** 32));
    hushSky(0);
    ask();
  }

  // The odds open at 50%, and Polaris moves them to its own chance.
  function ask() {
    game = polarisOpens(game);
    showQuestion();
    glide(0.5, questionOf(game).chance, dial.setOdds);
  }

  function showQuestion() {
    const question = questionOf(game);
    day = loadDay(question);
    day.catch(() => {}); // a problem is shown with the answer, not now

    find('.over').hidden = true;
    play.hidden = false;
    play.dataset.stage = 'betting';
    play.classList.toggle('first', !learned);
    find('h1').textContent = question.question;
    find('.clues').replaceChildren(...question.clues.map((clue) => item(clue)));
    find('.its-star').innerHTML = STAR;
    find('.its-name').textContent = `Polaris ${percentOf(question.chance)}%`;
    find('.odds span').textContent = 'chance of yes';
    showProgress();
    if (game.state !== 'betting') return;
    dial.open(question.chance, reachOf(game));
    makeOffer(percentOf(question.chance));
  }

  function slide(percent) {
    stopGliding();
    dial.setOdds(chanceAt(percent, questionOf(game)));
    makeOffer(percent);
  }

  // Put the bet for this percent into words.
  function makeOffer(percent) {
    const { lowest, highest } = reachOf(game);
    const bet = betTo(chanceAt(percent, questionOf(game)), game.sold);
    const stopped = bet && ((percent === highest && highest < 99) || (percent === lowest && lowest > 1));
    const money = formatPrice(moneyShown());
    const cost = formatPrice(bet?.cost ?? 0);
    const pays = formatPrice(bet?.shares ?? 0);

    find('.offer').innerHTML = bet
      ? `You think ${percent}%. This bet costs <strong>${cost}</strong> and pays <strong>${pays}</strong> if it's ${bet.side}.
         If it's ${bet.side === 'yes' ? 'no' : 'yes'}, you lose the ${cost}.`
      : `${POLARIS}${learned ? '' : ', the bot,'}
         ${percent === 50 ? 'left the odds at 50%' : `bet first and moved the odds from 50% to ${percent}%`}.
         Slide the light if you disagree.`;
    dial.slider.setAttribute(
      'aria-valuetext',
      bet
        ? `${percent}%. Costs ${cost}, pays ${pays} if it's ${bet.side}.${stopped ? ' Your money stops here.' : ''}`
        : `${percent}%, the same as Polaris. No bet.`,
    );
    action.textContent = bet ? `Bet ${cost} on ${bet.side}` : 'Agree, no bet';
    find('.go p').textContent = stopped ? `That's as far as your ${money} goes` : `You have ${money} in play money`;
  }

  function bet() {
    const question = questionOf(game);
    const yours = chanceAt(Number(dial.slider.value), question);
    game = settle(polarisReplies(placeBet(game, yours)));
    streak = extendStreak(streak, game.rounds.at(-1));
    saveStreak();
    learned = true;
    dial.slider.disabled = true;
    play.classList.remove('first');
    play.dataset.stage = 'revealing';
    glide(yours, question.answer ? 1 : 0, dial.light, () => {
      showResult();
      const made = profitShown(game.rounds.at(-1).you);
      if (made !== 0) breathe(made > 0 ? 'up' : 'down');
    });
  }

  function showResult() {
    const question = questionOf(game);
    const round = game.rounds.at(-1);
    const { answer, you, polaris } = round;
    const agreed = you.cost === 0;
    play.dataset.stage = 'settled';
    find('.odds strong').textContent = answer ? 'Yes' : 'No';
    find('.odds span').textContent = ''; // the word says it all
    find('.result h2').textContent = question.result;
    find('.result p').textContent = formatDay(question.day);
    find('.figures').innerHTML =
      figure(agreed ? 'You agreed, so no bet' : `You said ${percentOf(you.chance)}%`, profitShown(you)) +
      figure(`${POLARIS} said ${percentOf(polaris.chance)}%`, profitShown(polaris));
    find('.go p').textContent = describeBet(round);
    action.textContent = game.at + 1 < game.questions.length ? 'Next question' : 'See how you did';
    showProgress();
    find('[role=status]').textContent =
      `The answer is ${answer ? 'yes' : 'no'}. ${question.result} ${describeBet(round)} ` +
      `You made ${signed(profitShown(you))}, and Polaris made ${signed(profitShown(polaris))}.`;
    showDay();
  }

  async function showDay() {
    const mine = day;
    const figureBox = find('.day');
    try {
      const loaded = await mine;
      if (signal.aborted || mine !== day) return; // you've moved on
      figureBox.classList.remove('failed');
      chart.show(loaded);
    } catch (error) {
      if (signal.aborted || mine !== day) return;
      figureBox.classList.add('failed');
      find('.problem-here').textContent = `The day's prices didn't load. ${error.message}`;
    }
  }

  // Five small moons: the ones that are done show their answer and what you made.
  function showProgress() {
    const settledNow = play.dataset.stage === 'settled';
    const done = settledNow ? game.rounds : game.rounds.slice(0, game.at);
    find('.progress').innerHTML = game.questions
      .map((_, i) => {
        const place = `${i + 1} of ${game.questions.length}`;
        if (done[i]) {
          const made = profitShown(done[i].you);
          return `<li>${smallMoon(done[i].answer ? 1 : 0)}
            <span class="${colorOf(made)}"><span class="spoken">Question ${place}: </span>${signed(made, Math.abs(made) >= 1)}</span></li>`;
        }
        if (i === game.at) return `<li class="now">${smallMoon(0.5)}<span>${place}</span></li>`;
        return `<li class="later">${smallMoon(0)}<span class="spoken">${place}, not yet</span></li>`;
      })
      .join('');
  }

  // Money on screen is always in whole cents, so what you see adds up exactly.
  const moneyShown = () => START_MONEY + total(game.rounds.slice(0, game.at), 'you');

  // --- The end ---

  function showEnd() {
    const both = ['you', 'polaris'];
    const profits = both.map((who) => total(game.rounds, who));
    const scores = both.map((who) => brierScore(game.rounds, who).toFixed(3));
    const winner = winnerOf(game.rounds);
    play.hidden = true;
    find('.over').hidden = false;
    hushSky(0.7); // so nothing glows behind the list
    const title = find('.over h1');
    title.innerHTML = !winner
      ? `You tied with ${POLARIS}`
      : winner === 'you' ? `You beat ${POLARIS}` : `${POLARIS} beat you`;
    find('tbody').innerHTML = `
      <tr><th scope="row">Profit</th>${profits.map((made) => `<td class="${colorOf(made)}">${signed(made)}</td>`).join('')}</tr>
      <tr><th scope="row">Brier score</th>${scores.map((score) => `<td>${score}</td>`).join('')}</tr>`;
    find('.streak').textContent =
      `Streak: ${streak.current} ${streak.current === 1 ? 'call' : 'calls in a row'} on the right side of 50%. Your best is ${streak.best}.` +
      (streak.saved === false ? " This browser won't save it after you close the page." : '');
    find('.days').innerHTML = game.rounds
      .map(({ answer, you, polaris }, i) => {
        const made = profitShown(you);
        return `<li>${smallMoon(answer ? 1 : 0)}
          <p><span class="asked"></span><span class="small">${answer ? 'Yes' : 'No'}, on ${formatDay(game.questions[i].day, { month: 'long', day: 'numeric', year: 'numeric' })}.
          You said ${percentOf(you.chance)}%, Polaris ${percentOf(polaris.chance)}%.</span></p>
          <strong class="${colorOf(made)}">${signed(made)}</strong></li>`;
      })
      .join('');
    root.querySelectorAll('.days .asked').forEach((asked, i) => (asked.textContent = game.questions[i].question));
  }

  // --- The buttons ---

  on(action, 'keydown', (event) => event.repeat && event.preventDefault()); // a held key is one press
  on(action, 'click', (event) => {
    if (gliding !== null && game.state !== 'betting') return; // the moon is still settling
    if (event.detail > 1) return; // the second half of a double-click
    if (game.state === 'betting') return bet();
    game = nextQuestion(game);
    window.scrollTo(0, 0);
    if (game.state === 'over') {
      showEnd();
      find('.over h1').focus({ preventScroll: true });
    } else {
      ask();
      dial.slider.focus({ preventScroll: true });
    }
  });
  on(find('.over .action'), 'click', () => {
    window.scrollTo(0, 0);
    start();
    dial.slider.focus({ preventScroll: true });
  });

  // Pick up where you left, or start a new game.
  if (!game) start();
  else if (game.state === 'over') showEnd();
  else {
    showQuestion();
    const { chance, answer } = questionOf(game);
    if (game.state === 'betting') dial.setOdds(chance);
    else {
      dial.open(chance, { lowest: 1, highest: 99 });
      dial.setOdds(game.rounds.at(-1).you.chance);
      dial.light(answer ? 1 : 0);
      dial.slider.disabled = true;
      showResult();
    }
  }
}

// --- Money ---

const cents = (dollars) => Math.round(dollars * 100);

// Rounding what a bet cost and what it paid before subtracting means the profit
// always matches the two numbers you saw.
const profitShown = ({ cost, paid }) => (cents(paid) - cents(cost)) / 100;

const total = (rounds, who) => rounds.reduce((sum, round) => sum + cents(profitShown(round[who])), 0) / 100;

const signed = (amount, whole) => (amount > 0 ? '+' : '') + formatPrice(amount, whole);

const colorOf = (amount) => (amount > 0 ? 'up' : amount < 0 ? 'down' : '');

const figure = (label, made) => `<div><dt>${label}</dt><dd class="${colorOf(made)}">${signed(made)}</dd></div>`;

function item(text) {
  const element = document.createElement('li');
  element.textContent = text;
  return element;
}

// --- The streak ---
//
// Some browsers refuse to store anything, and then even looking throws an error.
// The game works anyway, and the streak lasts until the page closes.

function loadStreak() {
  try {
    return readStreak(localStorage.getItem(SAVED_AS));
  } catch {
    return readStreak(null);
  }
}

function saveStreak() {
  try {
    localStorage.setItem(SAVED_AS, JSON.stringify(streak));
  } catch {
    streak.saved = false;
  }
}
