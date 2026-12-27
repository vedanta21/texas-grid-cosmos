// The home page: what the bot says about tomorrow, how it does, and the ways in. Behind the
// words, Texas hangs in space as a constellation of its 8 zones at this hour's real prices.

import { isOldCopy, keepTogether, loadBot } from '../js/data.js';
import { watchSize } from '../js/leaving.js';
import { compare, readRecord, verdictHtml } from '../js/live.js';
import { loadNow } from '../js/now.js';
import { formatPrice, keepWhole } from '../js/scale.js';
import { dimSky, showSky, stage } from '../sky/sky.js';
import { openTexas } from '../texas/texas.js';
import { playOpening } from './opening.js';
import { PAGE } from './page.js';
import { showSteps } from './steps.js';
import { describeLatest, describeLiveSoFar, describeSky, describeTomorrow } from './words.js';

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
  // line under the buttons says what went wrong.
  const attempt = (part) => part.catch((error) => {
    if (signal.aborted) return;
    console.error(error);
    find('.updated').textContent = `Part of this page didn't load. ${error.message}`;
  });
  // "Tomorrow" is another day after midnight, and after 10 AM a forecast can't come anymore.
  window.addEventListener('newhour', () => attempt(showFacts(find)), { signal });
  await Promise.all([
    attempt(showFacts(find)),
    attempt(showTexas(root, signal)),
    attempt(showSteps(find('.how'), signal)),
  ]);
}

// Tomorrow's forecast, the latest graded day, and the 12-month test next to the live record.
async function showFacts(find) {
  const { updated, test, live } = await loadBot();
  const record = readRecord({ updated, live }, { isOld: isOldCopy('bot') });

  const { title, numbers, note } = describeTomorrow(record, live.newest);
  find('.tomorrow .title').textContent = title;
  find('.tomorrow .note').textContent = keepTogether(note);
  find('.figures').replaceChildren(...numbers.map(([number, name]) => {
    const figure = document.createElement('div');
    figure.innerHTML = `<dt>${keepTogether(name)}</dt><dd>${number}</dd>`;
    return figure;
  }));

  const latest = describeLatest(record);
  find('.latest .which').textContent = latest.title;
  showMisses(find('.latest'), latest.scores);
  showMisses(find('.replayed'), test.scores.all);
  find('.so-far').textContent = describeLiveSoFar(record.log);

  find('.updated').textContent = keepTogether(record.update.words);
  find('.updated').classList.toggle('late', record.update.late);
}

function showMisses(body, scores) {
  body.querySelector('.verdict').innerHTML = scores ? verdictHtml(compare(scores)) : '';
  const { bot, yesterday, last_week: lastWeek } = scores ?? {};
  [bot, yesterday, lastWeek].forEach((miss, i) => {
    body.querySelectorAll('td')[i].textContent = miss === undefined ? '' : formatPrice(miss);
  });
}

async function showTexas(root, signal) {
  const hero = root.querySelector('.hero');
  const words = root.querySelector('.words');
  const [texas, first] = await Promise.all([openTexas(), loadNow()]).catch((error) => {
    showSky(); // the sky can still come up without Texas
    throw error;
  });
  if (signal.aborted) return;
  const { view } = texas;
  texas.show('constellation', signal);
  view.useHome();
  let now = first; // what power costs right now
  function showNow() {
    texas.setPrices(now.prices);
    root.querySelector('.caption').textContent = keepWhole(describeSky(now));
  }
  showNow();
  window.addEventListener('newhour', async () => {
    const newer = await loadNow().catch(() => null);
    if (signal.aborted) return;
    now = newer ?? { ...now, current: false }; // without a newer price, say which hour this one is from
    showNow();
  }, { signal });

  // Texas goes beside the words, or above them on a narrow screen.
  function measure() {
    const beside = words.offsetWidth < hero.clientWidth * 0.75;
    view.setInsets({
      top: MENU_HEIGHT,
      right: 0,
      bottom: beside ? 0 : window.innerHeight - (hero.offsetTop + words.offsetTop) + 8,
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
  else playOpening(texas, now.prices, signal);
  opened = true;
}
