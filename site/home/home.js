// The home page: what this is, how the bot does, and the ways in. Behind the words,
// Texas hangs in space as a constellation of its 8 zones at this hour's real prices.

import { formatClock, clockHour, formatDay, dayOf, loadBot } from '../js/data.js';
import { watchSize } from '../js/leaving.js';
import { loadNow } from '../js/now.js';
import { formatPrice, moodAt } from '../js/scale.js';
import { dimSky, showSky, stage } from '../sky/sky.js';
import { openTexas } from '../texas/texas.js';
import { playOpening } from './opening.js';
import { PAGE } from './page.js';
import { showSteps } from './steps.js';

const MENU_HEIGHT = 52; // pixels, the site's menu at the top

let visit = null; // set while the page is on screen
let opened = false; // the opening plays once per visit to the site

export function unmount() {
  visit.abort();
}

export async function mount(root) {
  visit = new AbortController();
  const { signal } = visit;
  root.className = 'home-page';
  root.innerHTML = PAGE;
  const find = (selector) => root.querySelector(selector);

  find('.new-here').addEventListener('click', () => {
    const heading = find('.how h2');
    heading.scrollIntoView({ behavior: stage.motion.reduced ? 'auto' : 'smooth' });
    heading.focus({ preventScroll: true });
  }, { signal });

  // Each part stands on its own: if one can't load, the others still show, and the
  // line under the numbers says what went wrong.
  const attempt = (part) => part.catch((error) => {
    if (signal.aborted) return;
    console.error(error);
    find('.tested').textContent = `Part of this page didn't load. ${error.message}`;
  });
  await Promise.all([
    attempt(showScore(find)),
    attempt(showNow(find)),
    attempt(showTexas(root, signal)),
    attempt(showSteps(find('.how'), signal)),
  ]);
}

async function showScore(find) {
  const { test } = await loadBot();
  const { bot, last_week: simpleGuess } = test.scores.all;
  const date = (day) => formatDay(day, { month: 'short', day: 'numeric', year: 'numeric' });
  find('.bot-miss').textContent = formatPrice(bot);
  find('.guess-miss').textContent = formatPrice(simpleGuess);
  find('.tested').textContent =
    `In dollars per megawatt-hour. The bot was replayed from ${date(test.first)} to ${date(test.last)}. The simple guess is last week's price.`;
}

async function showNow(find) {
  const { code, average, current } = await loadNow();
  const when = current ? 'now' : `at ${formatClock(clockHour(code))} on ${formatDay(dayOf(code), { month: 'short', day: 'numeric' })}`;
  find('.now-label').textContent = `Average price ${when}`;
  find('.now-price').textContent = formatPrice(average);
}

// What the picture behind the words means, at this hour's prices.
function describeSky(average) {
  const mood = moodAt(average);
  const stars = 'The 8 stars are the zones of the Texas market, and lines join the ones whose prices match most often.';
  if (mood < 0.2) return `${stars} The sky is emerald because power is cheap. It turns crimson as prices climb.`;
  if (mood < 0.8) return `${stars} Crimson is spreading through the sky because power is getting expensive.`;
  return `${stars} The sky burns crimson because power is very expensive. It\u2019s emerald when power is cheap.`;
}

async function showTexas(root, signal) {
  const hero = root.querySelector('.hero');
  const words = root.querySelector('.words');
  const [texas, { prices, average }] = await Promise.all([openTexas(), loadNow()]).catch((error) => {
    showSky(); // the sky can still come up without Texas
    throw error;
  });
  if (signal.aborted) return;
  const { view } = texas;
  texas.show('constellation', signal);
  view.useHome();
  texas.setPrices(prices);
  root.querySelector('.caption').textContent = describeSky(average);

  // Texas goes beside the words, or above them on a narrow screen.
  function measure() {
    const beside = words.offsetWidth < hero.clientWidth * 0.75;
    view.setInsets({
      top: MENU_HEIGHT,
      right: 0,
      bottom: beside ? 0 : window.innerHeight - words.offsetTop + 8,
      left: beside ? words.offsetLeft + words.offsetWidth - 24 : 0,
    });
  }
  watchSize(root, measure, signal);
  measure();

  // Texas scrolls away with the first screen, and the sky dims behind the rest.
  function scroll() {
    const share = Math.min(1, window.scrollY / (window.innerHeight * 0.7));
    root.classList.toggle('scrolled', window.scrollY > 8);
    view.setScroll(window.scrollY);
    texas.fade(1 - share);
    dimSky(share);
  }
  window.addEventListener('scroll', scroll, { signal, passive: true });
  scroll();

  if (opened || stage.motion.reduced) showSky();
  else playOpening(texas, prices, signal);
  opened = true;
}
