// The map section. It keeps every part showing the same hour.

import { clockHour, dayOf, formatDay, formatHour, loadIndex, loadMonth, loadTexas, monthAfter, monthOf } from '../js/data.js';
import { createLabels } from './labels.js';
import { watchSize, whenLeaving } from '../js/leaving.js';
import { drawLegend } from './legend.js';
import { createPanel } from './panel.js';
import { formatPrice } from '../js/scale.js';
import { createScene } from './scene.js';
import { createTimeline } from './timeline.js';
import { TAP_WOBBLE } from './view.js';

const PAGE = /* html */ `
  <canvas id="sky" tabindex="0" role="application" aria-label="Map of Texas. Arrow keys move it, plus and minus zoom."></canvas>
  <div id="labels" role="group" aria-label="Load zones"></div>

  <header id="top">
    <p id="day">Loading prices</p>
    <p id="hour"><span id="clock"></span> <span class="unit">Day-ahead power prices in $/MWh</span></p>
  </header>

  <details id="key">
    <summary>How to read the stars</summary>
    <div id="magnitudes"></div>
    <p>
      A higher price makes a star taller, brighter and warmer. Below zero, it sinks under the map.
      The scale is squeezed, so each step up is a bigger jump in price.
    </p>
    <p>
      Each star stands in for a wide region. It sits at one city, but its price is for a whole load
      zone, one of 8 areas of the power market.
    </p>
    <div id="gap-key">
      <span>$10 gap</span><i></i><span>$200 or more</span>
    </div>
    <p>
      A line lights up when two zones' prices split apart. It shows a price gap, not a real power
      line.
    </p>
  </details>

  <aside id="panel" aria-labelledby="zone" hidden>
    <button id="close" type="button" aria-label="Close">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
    </button>
    <h2 id="zone"></h2>
    <p id="stands-for"></p>
    <dl id="readings"></dl>
    <p id="no-guess">There's no price at this hour one week earlier, so there's no simple guess.</p>
    <h3 id="chart-title"></h3>
    <div id="plot">
      <div id="chart"></div>
      <div id="tip" hidden></div>
    </div>
    <p class="note">
      Prices are in $/MWh. The simple guess is the price at the same hour one week earlier.
    </p>
    <details>
      <summary>Show the numbers</summary>
      <table id="numbers"></table>
    </details>
  </aside>

  <footer id="controls">
    <p id="message" role="status"></p>
    <div class="row">
      <div class="buttons">
        <button id="back" type="button" aria-label="Back one hour">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>
        </button>
        <button id="play" type="button" aria-label="Play">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path class="play-shape" d="M8 5l11 7-11 7z"/><path class="pause-shape" d="M8 5v14M16 5v14"/>
          </svg>
        </button>
        <button id="forward" type="button" aria-label="Forward one hour">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
        </button>
      </div>
      <label><span>Date</span> <input id="date" type="date" required></label>
      <label><span>Speed</span> <select id="speed"></select></label>
      <button id="reset" type="button">Reset view</button>
      <div id="jumps" role="group" aria-label="Jump to a day with very high prices"></div>
    </div>

    <div id="horizon">
      <canvas id="skyline" aria-hidden="true"></canvas>
      <input id="slider" type="range" min="0" max="1" value="0" step="1" aria-label="Hour of the month">
      <div id="days" aria-hidden="true"></div>
    </div>
  </footer>
`;

const SPEEDS = [2, 6, 24]; // hours of prices for each second of playing
const CALM_SPEEDS = [1, 2, 4];

let visit = null; // set while the section is on screen
let lastHour = null; // so coming back from another section keeps your place

export function unmount() {
  visit.abort();
}

export async function mount(root) {
  visit = new AbortController();
  const { signal } = visit;
  root.className = 'cosmos';
  root.innerHTML = PAGE;
  const find = (id) => root.querySelector(`#${id}`);
  const on = (target, event, action) => target.addEventListener(event, action, { signal });
  const message = (text) => (find('message').textContent = text);

  // Some people get dizzy from movement and ask their device to reduce it.
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const motion = { reduced: reduceMotion.matches };

  const [index, texas] = await Promise.all([loadIndex(), loadTexas()]).catch((error) => {
    throw new Error(`${error.message}. Run export_site_data.py, then reload.`, { cause: error });
  });
  if (signal.aborted) return; // you left while the files were loading
  const { zones } = index;

  const scene = createScene(find('sky'), zones, texas, motion, signal);
  const labels = createLabels(find('labels'), zones, (i) => choose(i === chosen ? null : i), signal);
  scene.onDraw(labels.place);
  drawLegend(find('magnitudes'));
  find('key').open = window.innerWidth >= 900 && window.innerHeight >= 700;

  // --- The hour on show ---

  let month = null; // the loaded month
  let at = 0; // which hour of that month
  let latestRequest = 0;

  const timeline = createTimeline(
    { slider: find('slider'), skyline: find('skyline'), days: find('days') },
    (i) => {
      pause();
      show(month, i);
    },
    signal,
  );

  function show(nextMonth, i) {
    month = nextMonth;
    at = i;
    const code = month.hours[at];
    lastHour = code;
    const prices = zones.map((zone) => month.real[zone.id][at]);

    find('day').textContent = formatDay(dayOf(code));
    find('clock').textContent = formatHour(code);
    find('date').value = dayOf(code);
    scene.setPrices(prices, playing !== null);
    labels.setPrices(prices);
    timeline.show(month, at);
    if (chosen !== null) panel.show(zones[chosen], month, at);
  }

  // Load a month and show one of its hours. If someone asks for another month
  // before this one arrives, the older request is dropped.
  async function goTo(name, pickHour) {
    const request = ++latestRequest;
    try {
      const loaded = await loadMonth(name);
      if (signal.aborted || request !== latestRequest) return false;
      message('');
      show(loaded, pickHour(loaded.hours));
      return true;
    } catch (error) {
      if (!signal.aborted && request === latestRequest) {
        pause();
        message(`${error.message}. Check that start_site.py is still running.`);
      }
      return false;
    }
  }

  const goToHour = (code) => goTo(monthOf(code), (hours) => hours.indexOf(code));

  // Move one hour, crossing into the next or previous month when needed.
  async function step(direction) {
    const next = at + direction;
    if (next >= 0 && next < month.hours.length) {
      show(month, next);
      return true;
    }
    const name = monthOf(month.hours[at]);
    const neighbor = direction > 0 ? monthAfter(name) : index.months.find((other) => monthAfter(other) === name);
    if (!index.months.includes(neighbor)) return false;
    return goTo(neighbor, (hours) => (direction > 0 ? 0 : hours.length - 1));
  }

  // --- Playing ---

  let playing = null; // the waiting timer, or null when paused

  function speeds() {
    const choices = motion.reduced ? CALM_SPEEDS : SPEEDS;
    const name = (hours) => (hours === 24 ? '1 day' : hours === 1 ? '1 hour' : `${hours} hours`);
    find('speed').replaceChildren(...choices.map((hours) => new Option(`${name(hours)} a second`, hours)));
    find('speed').value = choices[1];
  }

  function play() {
    find('play').setAttribute('aria-label', 'Pause');
    find('play').classList.add('playing');
    playing = setTimeout(async function next() {
      const mine = playing;
      const moved = await step(1);
      if (playing !== mine) return; // paused while loading
      if (!moved) return pause();
      if (month.hours.length - at === 72) loadMonth(nextMonthName()).catch(() => {});
      playing = setTimeout(next, 1000 / Number(find('speed').value));
    }, 0);
  }

  function nextMonthName() {
    const name = monthAfter(monthOf(month.hours[at]));
    return index.months.includes(name) ? name : monthOf(month.hours[at]);
  }

  function pause() {
    clearTimeout(playing);
    playing = null;
    find('play').setAttribute('aria-label', 'Play');
    find('play').classList.remove('playing');
  }

  on(find('play'), 'click', () => (playing === null ? play() : pause()));
  on(find('back'), 'click', () => (pause(), step(-1)));
  on(find('forward'), 'click', () => (pause(), step(1)));
  whenLeaving(signal, pause);

  // --- Picking a date ---

  const lastDay = dayOf(index.lastHour);
  find('date').min = `${index.months[0]}-01`;
  find('date').max = lastDay;
  on(find('date'), 'change', () => {
    const day = find('date').value;
    if (!day) return;
    pause();
    if (!index.months.includes(monthOf(day)) || day > lastDay) {
      message(`No prices for that date. Pick a day in February 2021, or from January 1, 2024 to ${formatDay(lastDay, { month: 'long', day: 'numeric', year: 'numeric' })}.`);
      find('date').value = dayOf(month.hours[at]);
      return;
    }
    const wanted = clockHour(month.hours[at]);
    goTo(monthOf(day), (hours) => hours.findIndex((code) => dayOf(code) === day && clockHour(code) >= wanted));
  });

  // --- Jump buttons ---

  const jumps = [
    { name: 'Winter Storm Uri', ...index.uri },
    ...index.jumps.map((jump) => ({
      name: formatDay(dayOf(jump.hour), { month: 'short', day: 'numeric', year: 'numeric' }),
      ...jump,
    })),
  ];
  for (const { name, hour, price } of jumps) {
    const button = document.createElement('button');
    button.type = 'button';
    const peak = document.createElement('span');
    peak.textContent = `peak ${formatPrice(price)}`;
    button.append(name, ' ', peak);
    on(button, 'click', () => {
      pause();
      goToHour(hour);
    });
    find('jumps').append(button);
  }

  // --- Picking a star ---

  let chosen = null; // which star's panel is open

  const panel = createPanel(find, {
    onClose: closePanel,
    onPickHour(i) {
      pause();
      show(month, i);
    },
    signal,
  });

  function choose(i) {
    chosen = i;
    labels.choose(i);
    scene.choose(i);
    if (i === null) panel.hide();
    else panel.show(zones[i], month, at);
    measureEdges();
  }

  function closePanel() {
    const label = find('labels').children[chosen];
    choose(null);
    label.focus(); // so keyboard users keep their place
  }

  on(document, 'keydown', (event) => {
    if (event.key === 'Escape' && chosen !== null) closePanel();
  });

  // A tap picks a star. A drag moves the camera, so ignore those.
  let pressed = null;
  on(find('sky'), 'pointerdown', (event) => (pressed = event.isPrimary ? event : null));
  on(find('sky'), 'pointerup', (event) => {
    if (!pressed || Math.hypot(event.clientX - pressed.clientX, event.clientY - pressed.clientY) > TAP_WOBBLE) return;
    choose(scene.starNear(event.clientX, event.clientY));
  });
  on(find('sky'), 'pointermove', (event) => {
    if (event.buttons) return;
    find('sky').classList.toggle('over-star', scene.starNear(event.clientX, event.clientY) !== null);
  });

  // --- The view ---

  on(find('reset'), 'click', scene.goHome);

  function measureEdges() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const box = (id) => find(id).getBoundingClientRect();
    const controls = box('controls').height;
    document.body.style.setProperty('--controls', `${controls}px`);
    document.body.style.setProperty('--top', `${box('top').bottom}px`);

    // On a wide window the date and the key sit beside Texas, not above it. A
    // star's panel comes in from the side there, and from the bottom on a phone.
    const beside = width > height;
    const open = chosen !== null;
    const side = width >= 900;
    const key = side && find('key').open ? box('key').right : 0;
    const words = Math.max(key, beside && !side ? box('top').right : 0);

    const free = {
      // On a big window with no panel, the key can share the empty sky.
      left: open || width < 1200 ? words : words * 0.6,
      right: open && side ? find('panel').offsetWidth : 0,
      top: beside ? 12 : box('top').bottom,
      bottom: Math.max(controls, open && !side ? find('panel').offsetHeight : 0) + 18,
    };
    scene.setInsets(free);
    labels.setSpace(
      { left: 4, top: 4, right: width - free.right - 4, bottom: height - free.bottom },
      key ? [box('top'), box('key')] : [box('top')],
    );
  }
  for (const id of ['controls', 'top', 'panel']) watchSize(find(id), measureEdges, signal);
  on(find('key'), 'toggle', measureEdges);

  on(reduceMotion, 'change', () => {
    motion.reduced = reduceMotion.matches;
    speeds();
  });
  speeds();

  // Open on the newest day, at its most expensive hour.
  await goToHour(lastHour ?? index.newest.hour);
}
