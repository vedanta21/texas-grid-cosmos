// The prediction game: five yes or no questions about hidden past days. You say how sure you
// are, then Polaris says its own chance, and then the answer comes.
//
// The rules and all the arithmetic are in market.js. This file shows them.

import { formatDay, loadIndex, loadQuestions } from '../js/data.js';
import { isWhole, keepWhenHidden, recall } from '../js/keep.js';
import { whenLeaving } from '../js/leaving.js';
import { POLARIS } from '../js/polaris.js';
import { onPress } from '../js/press.js';
import { formatPrice } from '../js/scale.js';
import { breathe, hushSky } from '../sky/sky.js';
import { createDayChart, loadDay } from './day.js';
import {
  brierScore, newGame, nextQuestion, placeBet, polarisBets, questionOf, settle, totalMade, winnerOf, yourStakes,
} from './market.js';
import { DIAL, createDial, smallMoon } from './moon.js';
import { addCall, isSaved, loadRecord, saveRecord } from './record.js';
import { CONTEST, HIDDEN_DAY, describeCloser, describeLesson, teachShares } from './words.js';

const PAGE = /* html */ `
  <section class="play">
    <div class="read">
      <div class="where"><span>${HIDDEN_DAY}</span><ol class="progress"></ol></div>
      <h1 id="predict-question"></h1>
      <dl class="clues figures" id="predict-clues"></dl>
    </div>

    <div class="act">
      <div class="sight">${DIAL}</div>
      <button class="action" type="button"></button>
    </div>

    <figure class="day">
      <h2></h2>
      <p class="date small"></p>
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

    <details class="more">
      <summary>More</summary>
      <p class="in-full"></p>
      <p class="small"></p>
    </details>
  </section>

  <section class="over" hidden>
    <h1 tabindex="-1"></h1>
    <p class="lede"></p>
    <button class="action" type="button">Try it in another game</button>
    <details class="more">
      <summary>More</summary>
      <div class="pages">
        <section>
          <h2>The score</h2>
          <table class="score">
            <thead><tr><td></td><th scope="col">You</th><th scope="col">${POLARIS}</th></tr></thead>
            <tbody></tbody>
          </table>
          <p>The Brier score is how far each call was from what happened, squared, then averaged. 0 is perfect, always
          saying 50% scores 0.250, and the lower score wins.</p>
          <p>Five questions are mostly luck, so one game can't tell you who's better.</p>
        </section>
        <section class="list">
          <h2>The five days</h2>
          <ol class="days"></ol>
        </section>
        <section>
          <h2>All your calls so far</h2>
          <table class="record">
            <thead><tr><th scope="col">You said about</th><th scope="col">Came true</th></tr></thead>
            <tbody></tbody>
          </table>
          <p>A good forecaster's 70% happens about 7 times in 10. Saying 30% yes counts as 70% no.
          <span class="unsaved" hidden>This browser won't save these after you close the page.</span></p>
        </section>
        <section>
          <h2>How the odds move</h2>
          <p>A yes share pays $1 if the answer is yes, so its price is the market's chance of yes. Every day opens at
          50 cents. Buying shares pushes their price up, so the further you go, the more the next one costs.</p>
          <p>Your bet moved the odds from 50% to your call, and Polaris's bet moved them on to its own. It's paid only for
          what it adds to your call. That's why the profits don't decide who wins.</p>
        </section>
      </div>
      <p class="small">
        Play money, real days. Polaris worked out its chances afterward, using only what was known by 10 AM Texas time
        the day before, like your clues. Questions it was over 85% sure about are left out, because they're no contest.
      </p>
    </details>
  </section>

  <p class="spoken" role="status"></p>
`;

const GLIDE = 1000; // milliseconds for a light or a star to settle

let visit = null; // set while the game is on screen

// Kept here, so coming back from another section picks up where you left. So does reloading
// the page. percent is where your light is now. learned is true once you've placed a bet and
// seen how it went, and then the hints stay away.
const KEPT_AS = 'texas-grid-cosmos-predict-2'; // give it a new number if a game's parts ever change
let { game, percent, learned } = recall(KEPT_AS) ?? { game: null, percent: 50, learned: false };
keepWhenHidden(KEPT_AS, () => ({ game, percent, learned }));

export function unmount() {
  visit.abort();
}

export async function mount(root) {
  visit = new AbortController();
  const { signal } = visit;
  root.className = 'page predict';
  root.innerHTML = PAGE;
  const find = (selector) => root.querySelector(selector);

  const [questions, { zones }] = await Promise.all([loadQuestions(), loadIndex()]);
  if (signal.aborted) return; // you left while the questions were loading
  if (!isWhole(game, newGame(questions, 0))) game = null;

  const zoneOf = ({ zone }) => zones.find(({ id }) => id === zone).name;
  const play = find('.play');
  const action = find('.play .action');
  const dial = createDial(find('.sight'), slide, signal);
  const chart = createDayChart(find('.day'), signal);
  let day = null; // the hidden day's prices, on their way

  // --- Moving a light or a star ---

  let gliding = null; // the next frame, while something is moving
  whenLeaving(signal, () => cancelAnimationFrame(gliding));

  // Ease from one percent to another, or jump there if motion is reduced.
  function glide(from, to, draw, done) {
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

  function ask() {
    percent = 50;
    showQuestion();
  }

  // The stage says which part of a question is on the screen. The stylesheet shows its pieces.
  function setStage(stage, label) {
    play.dataset.stage = stage;
    action.textContent = label;
    showProgress();
  }

  function showQuestion() {
    const question = questionOf(game);
    day = loadDay(question);
    day.catch(() => {}); // a problem is shown with the answer, not now

    find('.over').hidden = true;
    play.hidden = false;
    play.classList.toggle('first', !learned);
    find('h1').textContent = question.question;
    find('.clues').replaceChildren(...question.clues.map(clueBox));
    find('.in-full').textContent = question.clues.map(({ more }) => more).join(' ');
    find('.play .more .small').textContent =
      `Wind farms have no fuel to buy, so windy days tend to be cheaper. This is a real day from the last 12 months, picked ` +
      `at random. Prices are the day-ahead auction's for the whole ${zoneOf(question)} zone, in dollars per megawatt-hour. ` +
      `They're wholesale, so most homes don't pay them. The clues were all known by 10 AM Texas time the day before.`;
    find('.its span').innerHTML = learned ? `${POLARIS} says` : `${POLARIS}, the bot, says`;
    dial.slider.disabled = game.state !== 'asking';
    dial.setYours(percent);
    play.classList.toggle('moved', percent !== 50);
    showCall();
  }

  function slide(newPercent) {
    percent = newPercent;
    dial.setYours(percent);
    play.classList.add('moved');
    showCall();
  }

  // Your call so far, and what you'd win or lose with it. At 50% there's no bet.
  function showCall() {
    const { ifYes, ifNo } = yourStakes(percent);
    const bet = percent !== 50;
    setStage('asking', bet ? `Lock in ${percent}%` : 'Stay at 50%');
    showMoney(find('.end.no strong'), bet ? ifNo : null);
    showMoney(find('.end.yes strong'), bet ? ifYes : null);
    find('.lesson').textContent = bet && !learned ? teachShares(percent) : '';
    dial.slider.setAttribute(
      'aria-valuetext',
      bet ? `${percent}%. ${signed(ifYes)} if it's yes, ${signed(ifNo)} if it's no.` : '50%. No bet.',
    );
  }

  // Polaris answers. Its star leaves your dot and settles on its own chance.
  function lockIn() {
    game = polarisBets(placeBet(game, percent));
    dial.slider.disabled = true;
    setStage('revealing', 'See the answer');
    glide(percent, itsPercent(), dial.setIts, showReveal);
  }

  const itsPercent = () => game.bets[1].percent;

  function showReveal() {
    setStage('revealed', 'See the answer');
    say(`You said ${percent}%. Polaris says ${itsPercent()}%.`);
  }

  // The moon fills up for a yes, or goes dark for a no.
  function answer() {
    game = settle(game);
    const round = game.rounds.at(-1);
    saveRecord(addCall(loadRecord(), round));
    setStage('answering', nextLabel());
    glide(percent, round.answer ? 100 : 0, dial.light, () => {
      showAnswer();
      if (round.you.made !== 0) breathe(round.you.made > 0 ? 'up' : 'down');
    });
  }

  const nextLabel = () => (game.at + 1 < game.questions.length ? 'Next question' : 'See who won');

  function showAnswer() {
    const question = questionOf(game);
    const round = game.rounds.at(-1);
    const word = round.answer ? 'Yes' : 'No';
    play.dataset.answer = word.toLowerCase();
    setStage('settled', nextLabel());
    find('.answer strong').textContent = word;
    find('.closer').textContent = describeCloser(round);
    find('.contest').textContent = learned ? '' : CONTEST;
    find('.day h2').textContent = question.result;
    find('.date').textContent = `${formatDay(question.day)}, in the ${zoneOf(question)} zone`;
    const money = sayMoney(round.you.made);
    say([`The answer is ${word}.`, question.result, describeCloser(round), money, learned ? '' : CONTEST].filter(Boolean).join(' '));
    showDay();
  }

  async function showDay() {
    const mine = day;
    const figure = find('.day');
    try {
      const loaded = await mine;
      if (signal.aborted || mine !== day) return; // you've moved on
      figure.classList.remove('failed');
      chart.show(loaded);
    } catch (error) {
      if (signal.aborted || mine !== day) return;
      figure.classList.add('failed');
      find('.problem-here').textContent = `The day's prices didn't load. ${error.message}`;
    }
  }

  // The five days: a full or a dark moon for an answer, a half moon for now, and a dot for later.
  function showProgress() {
    const done = play.dataset.stage === 'settled' ? game.rounds : game.rounds.slice(0, game.at);
    find('.progress').innerHTML = game.questions
      .map((_, i) => {
        const place = `Day ${i + 1} of ${game.questions.length}`;
        if (done[i]) return item('', smallMoon(done[i].answer ? 1 : 0), `${place}: ${done[i].answer ? 'yes' : 'no'}`);
        if (i === game.at) return item('now', smallMoon(0.5), `${place}, now`);
        return item('later', '<svg class="moon" viewBox="-11 -11 22 22" aria-hidden="true"><circle r="2.5"/></svg>', `${place}, not yet`);
      })
      .join('');
  }

  const say = (text) => (find('[role=status]').textContent = text);

  // --- The end ---

  function showEnd() {
    const winner = winnerOf(game.rounds);
    play.hidden = true;
    find('.over').hidden = false;
    find('.over h1').innerHTML = !winner
      ? `You tied with ${POLARIS}`
      : winner === 'you' ? `You beat ${POLARIS}` : `${POLARIS} beat you`;
    find('.over .lede').textContent = describeLesson(game);

    const both = ['you', 'polaris'];
    const row = (name, cells) => `<tr><th scope="row">${name}</th>${cells.join('')}</tr>`;
    find('.score tbody').innerHTML =
      row('Brier score', both.map((who) => `<td>${brierScore(game.rounds, who).toFixed(3)}</td>`)) +
      row('Profit', both.map((who) => totalMade(game.rounds, who)).map((made) => `<td class="${colorOf(made)}">${signed(made)}</td>`));
    find('.record tbody').innerHTML = loadRecord()
      .map(({ level, calls, happened }) => row(`${level}%`, [`<td>${calls ? `${happened} of ${calls}` : 'no calls yet'}</td>`]))
      .join('');
    find('.unsaved').hidden = isSaved();
    find('.days').innerHTML = game.rounds
      .map(({ answer: yes, you, polaris }, i) => {
        const { question, day: date } = game.questions[i];
        return `<li>${smallMoon(yes ? 1 : 0)}
          <p>${question} ${yes ? 'Yes' : 'No'}.
          <span class="small">Day ${i + 1}, ${formatDay(date, { month: 'long', day: 'numeric', year: 'numeric' })}, in the
          ${zoneOf(game.questions[i])} zone. You said ${you.percent}%, Polaris ${polaris.percent}%.</span></p>
          <strong class="${colorOf(you.made)}">${signed(you.made)}</strong></li>`;
      })
      .join('');
  }

  // --- The buttons ---

  function takeStep() {
    if (gliding !== null) return false; // something is still settling
    if (game.state === 'asking') return lockIn();
    if (game.state === 'revealed') return answer();
    learned ||= percent !== 50;
    game = nextQuestion(game);
    window.scrollTo(0, 0);
    if (game.state === 'over') {
      showEnd();
      find('.over h1').focus({ preventScroll: true });
    } else {
      ask();
      dial.slider.focus({ preventScroll: true });
    }
  }
  function playAgain() {
    window.scrollTo(0, 0);
    find('.over .more').open = false;
    start();
    dial.slider.focus({ preventScroll: true });
  }
  onPress(action, root, takeStep, signal);
  onPress(find('.over .action'), root, playAgain, signal);
  // The list of days needs a darker sky behind it.
  find('.over .more').addEventListener('toggle', ({ target }) => hushSky(target.open ? 0.7 : 0), { signal });

  // Pick up where you left, or start a new game.
  if (!game) start();
  else if (game.state === 'over') showEnd();
  else {
    showQuestion();
    if (game.state !== 'asking') dial.setIts(itsPercent());
    if (game.state === 'revealed') showReveal();
    if (game.state === 'settled') {
      dial.light(game.rounds.at(-1).answer ? 100 : 0);
      showAnswer();
    }
  }
}

// --- Small pieces ---

// Money is in whole cents. A gain or a loss always shows its sign, next to its color.
const signed = (cents) => (cents > 0 ? '+' : '') + formatPrice(cents / 100);
const colorOf = (cents) => (cents > 0 ? 'up' : cents < 0 ? 'down' : '');
const sayMoney = (cents) => (cents === 0 ? '' : `You ${cents > 0 ? 'made' : 'lost'} ${formatPrice(Math.abs(cents) / 100)}.`);

function showMoney(element, cents) {
  element.textContent = cents === null ? '' : signed(cents);
  element.className = cents === null ? '' : colorOf(cents);
}

const item = (look, picture, words) => `<li class="${look}">${picture}<span class="spoken">${words}</span></li>`;

function clueBox({ name, fact }) {
  const box = document.createElement('div');
  for (const [tag, text] of [['dt', name], ['dd', fact]]) {
    const element = document.createElement(tag);
    element.textContent = text;
    box.append(element);
  }
  return box;
}
