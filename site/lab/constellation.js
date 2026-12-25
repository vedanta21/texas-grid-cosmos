// A year of games as stars: one for each game, left to right by date, and higher for more
// profit. Heights are squeezed like the prices on the map, so one storm can't flatten the rest.
//
// The stars glide. In every frame each one covers the same share of the way it still has to
// go. So it starts fast and settles, and it can follow a slider that's still moving.

import { formatDay, monthAfter, monthOf } from '../js/data.js';
import { watchSize, whenLeaving } from '../js/leaving.js';
import { formatPrice, squeeze } from '../js/scale.js';

const PICTURE = /* html */ `
  <div class="line">
    <p class="caption">Each star is a game.</p>
    <p class="hint"></p>
    <p class="reading"><span></span><button class="watch quiet" type="button">Watch this game</button></p>
  </div>
  <div class="stars">
    <canvas aria-hidden="true"></canvas>
    <input class="explorer" type="range" min="0" step="1" value="0" aria-label="Day of the year. Press Enter to watch its game.">
  </div>
`;

const SETTLE = 0.075; // seconds to cover 63% of the way, so a star arrives in about a third of a second
const MARKS = [0, 50, -50, 200, -200, 1000, -1000, 5000, -5000]; // dollars
const ALWAYS = { up: 170, down: -430 }; // dollars that always fit, so most rules share one scale
const EDGE = { top: 8, right: 8, bottom: 34 };
const GLOW = 4; // a profit squeezed to this much, about $680, is as bright as a star gets

// days are the games. isStormy(day) says which ones to mark, sayGame(i) puts one into words as
// { title, profit, color, aloud }, and onOpen(i) is called to watch it.
export function createConstellation(figure, { days, isStormy, sayGame, onOpen, signal }) {
  figure.innerHTML = PICTURE;
  const find = (selector) => figure.querySelector(selector);
  const on = (target, event, action) => target.addEventListener(event, action, { signal });
  const holder = find('.stars');
  const canvas = find('canvas');
  const explorer = find('.explorer');
  const pen = canvas.getContext('2d');
  const color = readColors(figure);
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

  const places = placeDates(days.map(({ day }) => day));
  const stormy = days.map(isStormy);
  const atRest = () => ({ levels: new Float64Array(days.length), low: squeeze(ALWAYS.down), high: squeeze(ALWAYS.up), storms: 0 });
  const [now, goal] = [atRest(), atRest()]; // where everything is, and where it's going. Levels are squeezed dollars.
  let size = { width: 0, height: 0, left: 0, sharp: 1 };
  let picked = 0;
  let pointing = false;
  let nextFrame = 0;
  let lastFrame = 0;
  explorer.max = days.length - 1;

  // --- Where things go ---

  const x = (i) => size.left + places.stars[i] * (size.width - size.left - EDGE.right);
  const floor = () => size.height - EDGE.bottom;
  const y = (level) => EDGE.top + ((now.high - level) / (now.high - now.low)) * (floor() - EDGE.top);

  // --- Moving ---

  function show(profits) {
    const dollars = profits.map((cents) => cents / 100);
    dollars.forEach((profit, i) => (goal.levels[i] = squeeze(profit)));
    goal.low = squeeze(Math.min(ALWAYS.down, Math.min(...dollars) * 1.15));
    goal.high = squeeze(Math.max(ALWAYS.up, Math.max(...dollars) * 1.15));
    if (pointing) read();
    wake();
  }

  function frame(time) {
    nextFrame = 0;
    const seconds = Math.min(0.05, (time - lastFrame) / 1000);
    lastFrame = time;
    const share = calm.matches ? 1 : 1 - Math.exp(-seconds / SETTLE);
    let moving = false;
    const follow = (from, to, close) => {
      if (Math.abs(to - from) < close || share === 1) return to;
      moving = true;
      return from + (to - from) * share;
    };
    for (const part of ['low', 'high', 'storms']) now[part] = follow(now[part], goal[part], 0.004);
    goal.levels.forEach((level, i) => (now.levels[i] = follow(now.levels[i], level, 0.004)));
    draw();
    if (moving) wake();
  }

  function wake() {
    if (nextFrame || size.width === 0) return;
    if (performance.now() - lastFrame > 100) lastFrame = performance.now() - 16; // it was at rest
    nextFrame = requestAnimationFrame(frame);
  }

  // --- Drawing ---

  function draw() {
    const { width, height, sharp } = size;
    pen.setTransform(sharp, 0, 0, sharp, 0, 0);
    pen.clearRect(0, 0, width, height);
    drawDollars();
    drawMonths();
    drawStars();
    if (pointing) drawPicked();
    pen.globalAlpha = 1;
  }

  function drawDollars() {
    for (const dollars of MARKS) {
      const down = Math.round(y(squeeze(dollars))) + 0.5;
      if (down < EDGE.top + 6 || down > floor() - 6) continue;
      pen.fillStyle = color.starlight;
      pen.globalAlpha = dollars === 0 ? 0.5 : 0.09;
      pen.fillRect(size.left, down - 0.5, size.width - size.left - EDGE.right, 1);
      const text = formatPrice(dollars, true);
      words(dollars > 0 ? `+${text}` : text, size.left - 10, down + 5, 'right');
    }
  }

  // A ruler of months along the bottom, like the edge of an old star map
  function drawMonths() {
    const across = (place) => size.left + place * (size.width - size.left - EDGE.right);
    const every = across(1) - across(0) > 520 ? 1 : 2; // a phone has room for half the names
    places.months.forEach(({ name, from, to }, i) => {
      const [left, right] = [across(from), across(to)];
      pen.globalAlpha = i % 2 ? 0.34 : 0.1;
      pen.fillStyle = color.starlight;
      pen.fillRect(left, floor() + 4, right - left, 4);
      if ((i - 1) % every === 0 && to - from > 0.05) words(name, (left + right) / 2, size.height - 4, 'center');
    });
  }

  function drawStars() {
    const zero = y(0);
    const small = size.width < 560 ? 1.5 : 2;
    // Two passes, so the stormy days lie on top
    for (const pass of [false, true]) {
      for (let i = 0; i < days.length; i++) {
        if (stormy[i] !== pass) continue;
        const level = now.levels[i];
        const [across, down] = [x(i), y(level)];
        const bright = Math.min(1, Math.abs(level) / GLOW);
        const faded = pass ? 1 : 1 - 0.8 * now.storms;
        pen.fillStyle = level > 0 ? color.up : level < 0 ? color.down : color.muted;
        pen.globalAlpha = (0.08 + 0.2 * bright) * faded;
        pen.fillRect(across - 0.5, Math.min(zero, down), 1, Math.abs(down - zero));
        pen.globalAlpha = (0.62 + 0.38 * bright) * faded;
        if (pass) drawPoints(across, down, small * (2.6 + 1.4 * bright + 0.8 * now.storms));
        else dot(across, down, small * (0.8 + 0.5 * bright));
      }
    }
  }

  function dot(across, down, radius) {
    pen.beginPath();
    pen.arc(across, down, radius, 0, Math.PI * 2);
    pen.fill();
  }

  // An engraver's star with 4 long points
  function drawPoints(across, down, long) {
    const waist = long * 0.17;
    pen.beginPath();
    for (let i = 0; i < 8; i++) {
      const reach = i % 2 ? waist * Math.SQRT2 : long;
      const angle = (i * Math.PI) / 4;
      pen.lineTo(across + Math.sin(angle) * reach, down - Math.cos(angle) * reach);
    }
    pen.fill();
  }

  function drawPicked() {
    const [across, down] = [x(picked), y(now.levels[picked])];
    pen.fillStyle = pen.strokeStyle = color.starlight;
    pen.globalAlpha = 0.4;
    pen.fillRect(across - 0.5, 0, 1, Math.max(0, down - 9));
    pen.fillRect(across - 0.5, down + 9, 1, Math.max(0, floor() + 8 - down - 9));
    pen.globalAlpha = 1;
    pen.lineWidth = 1.5;
    pen.beginPath();
    pen.arc(across, down, 9, 0, Math.PI * 2);
    pen.stroke();
  }

  function words(text, across, down, align) {
    pen.globalAlpha = 1;
    pen.font = `400 14px ${color.font}`;
    pen.textAlign = align;
    pen.lineJoin = 'round';
    pen.lineWidth = 5;
    pen.strokeStyle = color.void;
    pen.strokeText(text, across, down); // darkness behind the letters
    pen.fillStyle = color.muted;
    pen.fillText(text, across, down);
  }

  // --- Pointing ---

  function point(yes, by) {
    pointing = yes;
    if (by) figure.dataset.by = by;
    figure.classList.toggle('pointing', yes);
    wake();
  }

  function pick(i, by) {
    picked = i;
    explorer.value = i;
    read();
    point(true, by);
  }

  // The line above the stars names the picked one. It starts at the star when that's on the left
  // edge and ends at it on the right one, so it never runs off the page.
  function read() {
    const { title, profit, color: look, aloud } = sayGame(picked);
    explorer.setAttribute('aria-valuetext', aloud);
    const name = find('.reading span');
    const amount = document.createElement('strong');
    amount.className = look;
    amount.textContent = profit;
    name.replaceChildren(`${title}: `, amount);
    const across = x(picked) / size.width;
    find('.reading').style.transform = `translateX(${x(picked)}px) translateX(${-100 * across}%)`;
  }

  function nearest({ clientX, clientY }) {
    const box = holder.getBoundingClientRect();
    let [closest, least] = [0, Infinity];
    for (let i = 0; i < days.length; i++) {
      const distance = Math.hypot(x(i) - (clientX - box.left), y(goal.levels[i]) - (clientY - box.top));
      if (distance < least) [closest, least] = [i, distance];
    }
    return closest;
  }

  const follow = (event) => pick(nearest(event), event.pointerType === 'mouse' ? 'mouse' : 'touch');
  on(holder, 'pointermove', follow);
  on(holder, 'pointerdown', follow);
  // After a tap, keep the star's name, because its button is there too.
  on(holder, 'pointerleave', ({ pointerType }) => pointerType === 'mouse' && !figure.contains(document.activeElement) && point(false));
  on(holder, 'click', () => figure.dataset.by === 'mouse' && onOpen(picked));
  on(find('.watch'), 'click', () => onOpen(picked));
  on(explorer, 'focus', () => pick(Number(explorer.value), 'keys'));
  on(explorer, 'input', () => pick(Number(explorer.value), 'keys'));
  on(explorer, 'keydown', (event) => {
    if (event.key !== 'Enter' || event.repeat) return;
    event.preventDefault();
    onOpen(picked);
  });
  on(figure, 'focusout', ({ relatedTarget }) => figure.contains(relatedTarget) || point(false));

  watchSize(holder, () => {
    const { clientWidth: width, clientHeight: height } = holder;
    if (width === 0) return; // it's hidden while a game is open
    const sharp = Math.min(2.5, window.devicePixelRatio || 1);
    if (width === size.width && height === size.height && sharp === size.sharp) return;
    size = { width, height, sharp, left: 62 };
    canvas.width = Math.round(width * sharp);
    canvas.height = Math.round(height * sharp);
    if (pointing) read();
    wake();
  }, signal);
  document.fonts?.ready.then(() => signal.aborted || wake()); // the lettering may come after the first drawing
  whenLeaving(signal, () => cancelAnimationFrame(nextFrame));

  return {
    show,
    // Bring out the stormy days by dimming the others
    showStorms(yes) {
      goal.storms = yes ? 1 : 0;
      wake();
    },
    // Explain the part of the rule you're changing, in the line above the stars
    explain(text) {
      find('.hint').textContent = text;
      figure.classList.toggle('explaining', text !== '');
    },
    // Go back to a star, after its game
    focus(i) {
      explorer.value = i;
      explorer.focus({ preventScroll: true });
    },
  };
}

// Where each date belongs, from 0 at the first to 1 at the last, and the months in between.
// Days without a game leave their space empty.
function placeDates(dates) {
  const [first, last] = [dates[0], dates.at(-1)];
  const place = (day) => (Date.parse(day) - Date.parse(first)) / (Date.parse(last) - Date.parse(first) || 1);
  const months = [];
  for (let name = monthOf(first); `${name}-01` <= last; name = monthAfter(name)) {
    const [from, to] = [`${name}-01`, `${monthAfter(name)}-01`];
    months.push({
      name: formatDay(from, { month: 'short' }),
      from: place(from < first ? first : from),
      to: place(to > last ? last : to),
    });
  }
  return { stars: dates.map(place), months };
}

function readColors(element) {
  const style = getComputedStyle(element);
  const read = (name) => style.getPropertyValue(name).trim();
  return {
    up: read('--up'), down: read('--down'), starlight: read('--starlight'), muted: read('--muted'), void: read('--void'),
    font: read('--words'),
  };
}
