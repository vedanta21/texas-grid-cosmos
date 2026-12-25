// The frame around every section. The address picks which one is on screen:
// #/about opens about/about.js. An address can also name one of a section's own
// pages, like Make a Market in #/play/trade.
//
// Each section is a file with two functions. mount(root, page) fills an empty box on
// the page and starts the section. unmount() stops everything mount started.
// Only one section runs at a time, and its files load when you first open it.

import { forgetFiles } from './data.js';
import { loadNow } from './now.js';
import { closePopover } from './popovers.js';
import { moodAt } from './scale.js';
import { setMood, setPlace, showSky, startSky } from '../sky/sky.js';

// Without 3D graphics the sky stays plain black, and everything else still works.
let sky = true;
try {
  startSky(document.querySelector('#sky'));
} catch (error) {
  console.error(error);
  sky = false;
}

// Behind most tabs the sky shows what power costs in Texas right now.
const showMood = () => loadNow().then(({ average }) => setMood(moodAt(average))).catch(() => {}); // the tab says what's wrong

// Cosmos sets the sky from the hour on its map, and Home brings it up out of the dark by itself.
function setSky(name) {
  if (!sky) return;
  setPlace(['home', 'cosmos'].includes(name) ? name : 'pages');
  if (name !== 'home') showSky();
  if (name !== 'cosmos') showMood();
}

const main = document.querySelector('main');
const tabs = document.querySelector('nav');
const links = [...tabs.querySelectorAll('a')];

// Two games used to be tabs of their own, and people may have kept those links. The first one
// is Make a Market now, and the second is gone.
const MOVED = { trade: '#/play/trade', predict: '#/play/desk' };

let running = null; // the section on screen
let first = true; // until a section has opened

async function openSection() {
  const [, name, page] = window.location.hash.split('/');
  const link = links.find((other) => other.hash === `#/${name}`);
  if (!link) {
    window.location.replace(MOVED[name] ?? links[0].hash); // the address changes, so this runs again
    return;
  }

  running?.unmount();
  running = null;
  const root = document.createElement('div');
  main.replaceChildren(root);
  window.scrollTo(0, 0);
  closePopover(tabs); // the phone's menu
  document.title = `${link.textContent} | Texas Grid Cosmos`;
  for (const other of links) other.setAttribute('aria-current', other === link ? 'page' : 'false');

  setSky(name);
  const arriving = !first;
  const focused = document.activeElement; // the link you used, or the page itself if the link is gone
  first = false;
  try {
    const section = await import(`../${name}/${name}.js`);
    if (!root.isConnected) return; // you left while it was loading
    running = section;
    await section.mount(root, page);
    if (arriving && document.activeElement === focused) goToTitle(root);
  } catch (error) {
    if (!root.isConnected) return;
    console.error(error);
    running?.unmount();
    running = null;
    const problem = document.createElement('p');
    problem.className = 'problem';
    problem.textContent = `This section didn't open. ${error.message}`;
    main.replaceChildren(problem);
  }
}

// Bring the keyboard and screen readers along to the new section. They'd stay behind on the
// menu otherwise. A hidden title can't take focus, so the one on screen gets it.
function goToTitle(root) {
  for (const title of root.querySelectorAll('h1')) {
    title.tabIndex = -1; // it can take focus now, but the Tab key still skips it
    title.focus({ preventScroll: true });
  }
}

// The Tab key's first stop. It jumps over the menu to the page itself.
document.querySelector('.past-menu').addEventListener('click', () => main.focus({ preventScroll: true }));

// The page can stay open all day. When a new hour begins, "right now" means another price, and
// there may be newer files. So forget the old ones and tell the tab on screen. Browsers let
// timers sleep while a page is hidden, so look at the clock when you come back too.
const thisHour = () => Math.floor(Date.now() / 3600_000);
let hour = thisHour();

function checkHour() {
  if (document.hidden || hour === thisHour()) return;
  hour = thisHour();
  forgetFiles();
  if (sky && window.location.hash !== '#/cosmos') showMood();
  window.dispatchEvent(new Event('newhour'));
}
setInterval(checkHour, 60_000);
document.addEventListener('visibilitychange', checkHour);

window.addEventListener('hashchange', openSection);
openSection();
