// The map section. It keeps every part showing the same hour.

import {
  clockHour, dayOf, formatDay, formatHour, loadForecasts, loadIndex, loadMonth, loadWeather, loadWeatherPlaces, monthAfter,
  monthOf,
} from '../js/data.js';
import { watchSize, whenLeaving } from '../js/leaving.js';
import { loadNow } from '../js/now.js';
import { closePopover, openPopover } from '../js/popovers.js';
import { averageOf, formatPrice, moodAt } from '../js/scale.js';
import { describeWeather, weatherAt } from '../js/weather.js';
import { setMood, stage } from '../sky/sky.js';
import { openTexas } from '../texas/texas.js';
import { TAP_WOBBLE } from '../texas/view.js';
import { couldMean, createChooser } from './chooser.js';
import { createLabels } from './labels.js';
import { drawLegend } from './legend.js';
import { PAGE } from './page.js';
import { createPanel } from './panel.js';
import { createTimeline } from './timeline.js';

const MENU_HEIGHT = 52; // pixels, the site's menu at the top
const SHORT_DAY = { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' };

// How many hours go by for each second of playing.
const SPEEDS = { '½×': 3, '1×': 6, '4×': 24 };
const CALM_SPEEDS = { '½×': 1, '1×': 2, '2×': 4 };

let visit = null; // set while the map is on screen
let lastHour = null; // so coming back from another section keeps your place
let foundStars = false; // set once you've looked at a star, so the hint stays away

export function unmount() {
  visit.abort();
}

export async function mount(root) {
  visit = new AbortController();
  const { signal } = visit;
  root.className = 'cosmos';
  root.innerHTML = PAGE;
  const find = (selector) => root.querySelector(selector);
  const on = (target, event, action) => target.addEventListener(event, action, { signal });
  const say = (text) => (find('.message').textContent = text);
  const { motion } = stage; // some people get dizzy from movement and ask their device to reduce it

  const [index, texas, weatherPlaces] = await Promise.all([loadIndex(), openTexas(), loadWeatherPlaces()]);
  const { zones } = index;

  // Open where you left off, or on the hour it is now, as on the home page. That way
  // the stars and the sky stay the same while the camera flies in.
  const firstHour = lastHour ?? (await loadNow()).code;
  let [month, weather] = await loadBoth(monthOf(firstHour)); // the month on show, and its weather forecasts
  let at = month.hours.indexOf(firstHour); // which hour of that month
  if (signal.aborted) return; // you left while the files were loading

  texas.show('map', signal);
  const { view } = texas;
  const surface = find('.surface');
  view.useMap(surface, signal);

  const labels = createLabels(find('.labels'), zones, {
    onChoose: (i) => choose(i === chosen ? null : i),
    onFocus: (i) => {
      focused = i;
      lightStars();
    },
    signal,
  });
  drawLegend(find('.magnitudes'));

  // --- The hour on show ---

  const date = find('.date');
  let latestRequest = 0;
  let prices = []; // the 8 zones' prices at this hour

  const timeline = createTimeline({ slider: find('.slider'), skyline: find('.skyline') }, moveTo, signal);

  function show([nextMonth, nextWeather], i) {
    month = nextMonth;
    weather = nextWeather;
    at = i;
    const code = month.hours[at];
    const day = dayOf(code);
    prices = zones.map((zone) => month.real[zone.id][at]);
    const guesses = zones.map((zone) => month.guess[zone.id][at]);
    const average = averageOf(prices);
    lastHour = code;

    find('.day').textContent = formatDay(day, SHORT_DAY);
    find('.clock').textContent = formatHour(code);
    find('.average strong').textContent = formatPrice(average, average >= 1000);
    find('.sky-key b').style.left = `${moodAt(average) * 100}%`;
    if (document.activeElement !== date) date.value = day; // don't interrupt someone typing
    texas.setPrices(prices, playing !== null);
    texas.setWeather(weatherAt(weather, code));
    setMood(moodAt(average));
    labels.setPrices(prices, guesses);
    timeline.show(month, at);
    if (chosen !== null) panel.show(zones[chosen], month, at, playing !== null);
  }

  function moveTo(i) {
    pause();
    show([month, weather], i);
  }

  // Load a month and show one of its hours. If someone asks for another month
  // before this one arrives, the older request is dropped.
  async function goTo(name, pickHour) {
    const request = ++latestRequest;
    try {
      const loaded = await loadBoth(name);
      if (signal.aborted || request !== latestRequest) return false;
      say('');
      show(loaded, pickHour(loaded[0].hours));
      return true;
    } catch (error) {
      if (!signal.aborted && request === latestRequest) {
        pause();
        say(error.message);
      }
      return false;
    }
  }

  const goToHour = (code) => goTo(monthOf(code), (hours) => hours.indexOf(code));

  // --- Playing ---

  let playing = null; // the waiting timer, or null when paused

  function play() {
    find('.play').setAttribute('aria-label', 'Pause');
    find('.play').classList.add('playing');
    let pressed = true; // you just pressed play, and nothing has moved yet
    playing = setTimeout(async function next() {
      const mine = playing;
      const moved = await step(pressed);
      pressed = false;
      if (playing !== mine) return; // paused while loading
      if (!moved) return pause();
      const speeds = motion.reduced ? CALM_SPEEDS : SPEEDS;
      playing = setTimeout(next, 1000 / speeds[find('.speed').value]);
    }, 0);
  }

  function pause() {
    clearTimeout(playing);
    playing = null;
    find('.play').setAttribute('aria-label', 'Play');
    find('.play').classList.remove('playing');
  }

  // Move on one hour, into the next month when this one ends. Playing stops when there are
  // no hours left. If you press play there, the month starts over.
  async function step(pressed) {
    const next = monthAfter(monthOf(month.hours[at]));
    const more = index.months.includes(next);
    if (at + 1 < month.hours.length) {
      if (more && month.hours.length - at === 72) loadBoth(next).catch(() => {}); // get it early
      show([month, weather], at + 1);
      return true;
    }
    if (more) return goTo(next, () => 0);
    if (pressed) show([month, weather], 0);
    return pressed;
  }

  function listSpeeds() {
    find('.speed').replaceChildren(...Object.keys(motion.reduced ? CALM_SPEEDS : SPEEDS).map((name) => new Option(name)));
    find('.speed').value = '1×';
  }
  listSpeeds();
  on(window.matchMedia('(prefers-reduced-motion: reduce)'), 'change', listSpeeds);
  on(find('.play'), 'click', () => (playing === null ? play() : pause()));
  whenLeaving(signal, pause);

  // --- Picking a date ---

  // The date is shown in words. The real date field lies on top, invisible until
  // someone types in it with a keyboard.
  const lastDay = dayOf(index.lastHour);
  date.min = `${index.months[0]}-01`;
  date.max = lastDay;
  on(date, 'pointerdown', () => date.classList.add('clicked'));
  on(date, 'keydown', () => date.classList.remove('clicked'));
  on(date, 'click', () => {
    try {
      date.showPicker();
    } catch {
      date.classList.remove('clicked'); // this browser can't open a calendar, so show the field
    }
  });
  on(date, 'blur', () => (date.value = dayOf(month.hours[at]))); // drop a half-typed date
  on(date, 'change', () => {
    const day = date.value;
    if (day < '1000') return; // the year is still being typed
    pause();
    if (!index.months.includes(monthOf(day)) || day > lastDay) {
      say(`No prices for that date. Pick a day in February 2021, or from January 1, 2024 to ${formatDay(lastDay, { month: 'long', day: 'numeric', year: 'numeric' })}.`);
      date.value = dayOf(month.hours[at]);
      return;
    }
    const wanted = clockHour(month.hours[at]);
    goTo(monthOf(day), (hours) => hours.findIndex((code) => dayOf(code) === day && clockHour(code) >= wanted));
  });

  // --- Price spikes ---

  for (const { hour, price } of [index.uri, ...index.jumps]) {
    const button = document.createElement('button');
    button.type = 'button';
    const name = document.createElement('span');
    name.textContent = formatDay(dayOf(hour), { month: 'long', day: 'numeric', year: 'numeric' });
    if (hour === index.uri.hour) name.append(document.createElement('br'), 'Winter Storm Uri');
    const peak = document.createElement('strong');
    peak.textContent = formatPrice(price, true);
    button.append(name, ' ', peak);
    on(button, 'click', () => {
      pause();
      closePopover(find('#spikes'));
      goToHour(hour);
    });
    find('#spikes').append(button);
  }

  // --- Stars ---

  // At rest a star has no words. These three can each light one up.
  let chosen = null; // its panel is open
  let pointed = null; // the mouse is on it
  let focused = null; // the keyboard is on it

  function lightStars() {
    const star = pointed ?? focused ?? chosen;
    labels.show(new Set([chosen, pointed, focused]), chosen);
    texas.pointAt(star);
    if (star !== null) hideHint();
  }

  function hideHint() {
    foundStars = true;
    find('.hint').classList.add('gone');
  }
  if (foundStars) hideHint();

  const panel = createPanel(find('.panel'), {
    onClose: closePanel,
    onPickHour: moveTo,
    loadForecasts,
    weatherFor: (zone, code) => describeWeather(weatherPlaces, weather, zone.city, code),
    signal,
  });

  function choose(i) {
    if (i !== null) {
      panel.show(zones[i], month, at);
      texas.goToStar(i);
    } else if (chosen !== null) {
      panel.hide();
      view.leaveStar();
    }
    chosen = i;
    lightStars();
    measureEdges();
  }

  function closePanel() {
    const label = labels.buttons[chosen];
    const wasInside = find('.panel').contains(document.activeElement);
    choose(null);
    if (wasInside) label.focus(); // so keyboard users keep their place
  }

  on(document, 'keydown', (event) => {
    if (event.key !== 'Escape' || chosen === null) return;
    if (openPopover(root)) return; // Escape closes that first
    closePanel();
  });

  // Point at a star to see its price. Fingers can't point without touching, so
  // on a touch screen a tap does this and opens the panel too.
  let pointer = null; // where the mouse is, unless it's dragging or off the map

  function lookUnderPointer() {
    const found = (pointer && texas.starsNear(pointer.clientX, pointer.clientY)[0]?.i) ?? null;
    if (found === pointed) return;
    pointed = found;
    surface.classList.toggle('over-star', found !== null);
    lightStars();
  }

  on(surface, 'pointermove', (event) => {
    pointer = event.buttons || event.pointerType !== 'mouse' ? null : event;
    lookUnderPointer();
  });
  on(surface, 'pointerleave', () => {
    pointer = null;
    lookUnderPointer();
  });
  texas.onDraw((points) => {
    lookUnderPointer(); // the stars move too
    labels.place(points);
    root.classList.toggle('moved', !view.isHome());
    find('.turn').setAttribute('aria-pressed', view.isTurning());
  });

  // A click or tap picks a star. A drag moves the camera, so ignore those.
  const chooser = createChooser(find('.chooser'), zones, choose, signal);
  let pressed = null;
  on(surface, 'pointerdown', (event) => (pressed = event.isPrimary && event.button === 0 ? event : null));
  on(surface, 'pointerup', (event) => {
    if (!pressed || Math.hypot(event.clientX - pressed.clientX, event.clientY - pressed.clientY) > TAP_WOBBLE) return;
    const near = texas.starsNear(event.clientX, event.clientY);
    const meant = event.pointerType === 'mouse' ? near.slice(0, 1).map(({ i }) => i) : couldMean(near);
    if (meant.length > 1) chooser.offer(meant, prices, event.clientX, event.clientY);
    else choose(meant[0] ?? null);
  });

  // --- The view ---

  on(find('.reset'), 'click', view.goHome);
  on(find('.turn'), 'click', () => {
    if (chosen !== null) choose(null);
    view.turnSlowly(!view.isTurning());
  });

  // Tell the map which edges are covered, so Texas stays in the clear part. A
  // star's panel opens at the side, or along the bottom on a phone.
  function measureEdges() {
    const bar = find('.bar').offsetHeight;
    const { offsetWidth, offsetHeight } = find('.panel'); // both 0 when it's closed
    const beside = offsetWidth < root.clientWidth;
    root.style.setProperty('--bar', `${bar}px`);
    const covered = {
      top: MENU_HEIGHT,
      left: 0,
      right: beside ? offsetWidth : 0,
      bottom: beside ? bar : offsetHeight,
    };
    view.setInsets(covered);
    labels.setSpace({
      left: 8,
      top: MENU_HEIGHT,
      right: root.clientWidth - covered.right - 8,
      bottom: root.clientHeight - covered.bottom - 8,
    });
  }
  for (const part of [root, find('.bar'), find('.panel')]) watchSize(part, measureEdges, signal);

  measureEdges();
  show([month, weather], at);
}

// A month of prices and its weather forecasts. The map works without the weather, so a
// file that won't load only leaves the land dark.
function loadBoth(name) {
  const quietly = (error) => {
    console.error(error);
    return null;
  };
  return Promise.all([loadMonth(name), loadWeather(name).catch(quietly)]);
}
