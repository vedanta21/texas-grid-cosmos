// Starts the page and keeps every part showing the same hour.

import { clockHour, dayOf, formatDay, formatHour, loadIndex, loadMonth, loadTexas, monthAfter, monthOf } from './data.js';
import { createLabels } from './labels.js';
import { drawLegend } from './legend.js';
import { createPanel } from './panel.js';
import { formatPrice } from './scale.js';
import { createScene } from './scene.js';
import { createTimeline } from './timeline.js';

const find = (id) => document.getElementById(id);
const message = (text) => (find('message').textContent = text);

// Some people get dizzy from movement and ask their device to reduce it.
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const motion = { reduced: reduceMotion.matches };

const SPEEDS = [2, 6, 24]; // hours of prices for each second of playing
const CALM_SPEEDS = [1, 2, 4];

start().catch((error) => {
  console.error(error);
  find('day').textContent = "The map couldn't start";
  message(
    hasWebGL()
      ? `${error.message}. Run export_site_data.py, then reload.`
      : 'This map needs WebGL, which draws 3D in the browser. Turn on hardware acceleration or try another browser.',
  );
});

async function start() {
  const [index, texas] = await Promise.all([loadIndex(), loadTexas()]);
  const { zones } = index;

  const scene = createScene(find('sky'), zones, texas, motion);
  const labels = createLabels(find('labels'), zones, (i) => choose(i === chosen ? null : i));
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
  );

  function show(nextMonth, i) {
    month = nextMonth;
    at = i;
    const code = month.hours[at];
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
      if (request !== latestRequest) return false;
      message('');
      show(loaded, pickHour(loaded.hours));
      return true;
    } catch (error) {
      if (request === latestRequest) {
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

  find('play').addEventListener('click', () => (playing === null ? play() : pause()));
  find('back').addEventListener('click', () => (pause(), step(-1)));
  find('forward').addEventListener('click', () => (pause(), step(1)));

  // --- Picking a date ---

  const lastDay = dayOf(index.lastHour);
  find('date').min = `${index.months[0]}-01`;
  find('date').max = lastDay;
  find('date').addEventListener('change', () => {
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
    button.addEventListener('click', () => {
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

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && chosen !== null) closePanel();
  });

  // A tap picks a star. A drag moves the camera, so ignore those.
  let pressed = null;
  scene.canvas.addEventListener('pointerdown', (event) => (pressed = event.isPrimary ? event : null));
  scene.canvas.addEventListener('pointerup', (event) => {
    if (!pressed || Math.hypot(event.clientX - pressed.clientX, event.clientY - pressed.clientY) > 6) return;
    choose(scene.starNear(event.clientX, event.clientY));
  });
  scene.canvas.addEventListener('pointermove', (event) => {
    if (event.buttons) return;
    scene.canvas.classList.toggle('over-star', scene.starNear(event.clientX, event.clientY) !== null);
  });

  // --- The view ---

  find('reset').addEventListener('click', scene.resetView);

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
  new ResizeObserver(measureEdges).observe(find('controls'));
  new ResizeObserver(measureEdges).observe(find('top'));
  new ResizeObserver(measureEdges).observe(find('panel'));
  find('key').addEventListener('toggle', measureEdges);

  reduceMotion.addEventListener('change', () => {
    motion.reduced = reduceMotion.matches;
    speeds();
  });
  speeds();

  // Open on the newest day, at its most expensive hour.
  await goToHour(index.newest.hour);
}

function hasWebGL() {
  return Boolean(document.createElement('canvas').getContext('webgl2'));
}
