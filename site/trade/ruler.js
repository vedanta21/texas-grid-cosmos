// Draws the price scale, an engraved ruler that carries everything you know.
// Clues stand above it, and each round's trades land in a row below it. At the
// end the real price drops through it all, and shows what every trade was worth.

import { watchSize, whenLeaving } from '../js/leaving.js';
import { STAR } from '../js/polaris.js';
import { formatPrice } from '../js/scale.js';
import { makeSvg as make } from '../js/svg.js';
import { acrossView, fitView, markRuler, placeLabels, priceAt } from './layout.js';
import { colorOf, money, signed } from './words.js';

const LABEL_ROW = 19; // pixels of height for one row of clues
const CLUE_ROWS = 6;
const LONGEST_CLUE = 148; // pixels
const LENGTHS = { named: 17, middle: 11, fine: 6 }; // the ruler's marks
const NUMBERS = 46; // pixels from the ruler's edge down to the first round
const ROUND_ROW = { start: 0, play: 7, end: 15 };
const BELOW = { start: 58, play: 58, end: 32 }; // room for your prices, or for the real one

const VISIT_TIME = 260; // milliseconds
const SLIDE_TIME = 800;
const SETTLE = 'cubic-bezier(0.2, 0.7, 0.2, 1)'; // the same as --settle in tokens.css

export function createRuler(holder, { rounds, calm, signal }) {
  const engraving = make('svg', { class: 'engraving', 'aria-hidden': 'true' });
  const tags = document.createElement('div');
  tags.className = 'tags';
  const air = make('svg', { class: 'air', 'aria-hidden': 'true' }); // visitors on their way
  holder.prepend(engraving, tags, air);

  let view = null;
  let shown = null; // what's on the scale, from show()
  let edge = 0; // how far down the ruler's edge is
  let landed = false; // has the real price dropped in yet?
  let isNewDay = true;
  let whenDrawn = () => {};
  let nextFrame = 0;

  const x = (price) => acrossView(view, price) * holder.clientWidth;
  const rowAt = (round) => edge + NUMBERS + (round - 0.5) * ROUND_ROW[shown.part];

  // part: 'start', 'play' or 'end'. clues: { name, price } each. yours: your two
  // prices, or none. rounds: { prices, visits, gain } each. real: null until the end.
  function show(next) {
    cancelAnimationFrame(nextFrame); // whatever it was sliding to is out of date
    shown = next;
    if (shown.real === null) landed = false;
    else air.replaceChildren(); // the last round's number may still be fading
    const others = shown.real === null ? shown.yours : [shown.real];
    const goal = fitView(shown.clues.map(({ price }) => price), others, LONGEST_CLUE / holder.clientWidth, isNewDay ? null : view);
    isNewDay = false;
    if (goal === view) draw();
    else return slideTo(goal);
  }

  // Slide to another part of the scale, slowly enough to see where things went.
  function slideTo(goal) {
    const from = view;
    if (!from || calm.matches) {
      view = goal;
      draw();
      return;
    }
    const start = performance.now();
    return new Promise((done) => {
      nextFrame = requestAnimationFrame(function step(time) {
        const share = Math.min(1, Math.max(0, (time - start) / SLIDE_TIME));
        const eased = 1 - (1 - share) ** 3;
        const between = (end) => from[end] + (goal[end] - from[end]) * eased;
        view = share === 1 ? goal : { low: between('low'), high: between('high') };
        draw();
        if (share < 1) nextFrame = requestAnimationFrame(step);
        else done();
      });
    });
  }
  whenLeaving(signal, () => cancelAnimationFrame(nextFrame));

  function draw() {
    const width = holder.clientWidth;
    const spots = placeClues(width);
    // While you play, the ruler stays put. Before and after, it takes only the room it needs.
    const rows = shown.part === 'play' ? CLUE_ROWS : Math.max(...spots.map(({ row }) => row)) + 1;
    edge = rows * LABEL_ROW + 8;
    const height = edge + NUMBERS + rounds * ROUND_ROW[shown.part] + BELOW[shown.part];
    holder.style.height = `${height}px`;
    holder.style.setProperty('--edge', `${edge}px`);
    for (const svg of [engraving, air]) svg.setAttribute('viewBox', `0 0 ${width} ${height}`);

    const parts = [drawLine(0, edge, width, edge, 'edge')];
    if (landed) parts.push(drawReal(width, height));
    for (const { price, x: at, size } of markRuler(view, width)) {
      parts.push(drawLine(at, edge, at, edge + LENGTHS[size], size));
      if (size === 'named') parts.push(drawWords(at, edge + 33, formatPrice(price / 100, true), 'middle'));
    }
    parts.push(...spots.map((spot, i) => drawClue(spot, tags.children[i], x(shown.clues[i].price))));
    engraving.replaceChildren(...parts, ...shown.rounds.flatMap((round, i) => drawRound(round, i + 1, width)));
    whenDrawn();
  }

  // Name each clue that has a price, and find its words a place.
  function placeClues(width) {
    while (tags.children.length > shown.clues.length) tags.lastChild.remove();
    shown.clues.forEach(({ name, price }, i) => {
      if (!tags.children[i]) tags.append(document.createElement('p'));
      const tag = tags.children[i];
      const text = `${name} ${money(price)}`;
      if (tag.dataset.text === text) return;
      tag.dataset.text = text;
      tag.innerHTML = `${name === 'Polaris' ? STAR : ''}<span></span> <strong></strong>`;
      tag.querySelector('span').textContent = name;
      tag.querySelector('strong').textContent = money(price);
    });
    return placeLabels(shown.clues.map(({ price }, i) => ({ x: x(price), wide: tags.children[i].offsetWidth })), width);
  }

  // Each one is a thin line standing on the ruler, with its words beside it.
  function drawClue({ row, left }, tag, at) {
    const top = edge - 6 - (row + 1) * LABEL_ROW;
    tag.style.transform = `translate(${left}px, ${top}px)`;
    return drawLine(at, top + 3, at, edge, 'clue');
  }

  // One round: a line from your buy price to your sell price, with a dot outside
  // it for every trade. After the reveal, a ray joins each side to the real price.
  // It's as thick as the number of trades, so a ray's area is the money made or lost.
  function drawRound({ prices, visits, gain }, round, width) {
    const y = rowAt(round);
    const parts = [drawLine(x(prices.buy), y, x(prices.sell), y, 'range')];
    const real = landed ? shown.real : null;
    for (const { side, price } of [{ side: 1, price: prices.buy }, { side: -1, price: prices.sell }]) {
      const trades = visits.filter((visit) => visit.side === side);
      if (real !== null && trades.length > 0) {
        const ray = drawLine(x(real), y + side * 3, x(price), y + side * 3, `ray ${colorOf(side * (real - price))}`);
        ray.style.strokeWidth = trades.length * 1.25;
        ray.style.transformOrigin = `${x(real)}px 0`;
        parts.push(ray);
      }
      trades.forEach(({ informed }, i) => {
        const at = x(price) - side * (6 + 7 * i);
        const isStar = real !== null && informed;
        const shape = isStar ? make('path', { d: INFORMED }) : make('circle', { r: 2.5 });
        shape.setAttribute('transform', `translate(${at} ${y})`);
        shape.setAttribute('class', real !== null ? 'trade-dot' : side === 1 ? 'trade-dot buy' : 'trade-dot sell');
        parts.push(shape);
      });
    }
    if (real !== null) {
      parts.push(drawWords(0, y + 5, width < 600 ? round : `Round ${round}`));
      const result = drawWords(width, y + 5, visits.some(({ side }) => side !== 0) ? signed(gain) : 'No trades', 'end');
      result.setAttribute('class', `gain ${colorOf(gain)}`);
      parts.push(result);
    }
    return parts;
  }

  // The real price hangs from the ruler's edge, down through every round.
  function drawReal(width, height) {
    const at = x(shown.real);
    const anchor = at < 110 ? 'start' : at > width - 110 ? 'end' : 'middle'; // keeps the words on the page
    const group = make('g', { class: 'real' });
    group.append(
      drawLine(at, edge - 5, at, height - 26, 'real-line'),
      drawWords(at, height - 6, `Real average ${money(shown.real)}`, anchor),
    );
    return group;
  }

  // A visitor comes down between your prices. They land at the one they took,
  // or drift off again.
  async function welcome({ round, side, price }, prices) {
    if (calm.matches) return;
    const middle = (x(prices.buy) + x(prices.sell)) / 2;
    const from = `translate(${middle}px, ${edge - 46}px)`;
    const to = side === 0 ? `translate(${middle}px, ${edge - 14}px)` : `translate(${x(price) - side * 6}px, ${rowAt(round)}px)`;
    const visitor = make('circle', { r: 3.5 });
    air.append(visitor);
    await visitor.animate(
      [{ transform: from, opacity: 0 }, { opacity: 1, offset: 0.35 }, { transform: to, opacity: side === 0 ? 0 : 1 }],
      { duration: VISIT_TIME, easing: SETTLE },
    ).finished;
    visitor.remove();
  }

  // What you've locked in so far this round, shown beside its row of trades.
  async function announce(gain, round) {
    if (calm.matches) return;
    air.querySelector('text')?.remove(); // one number that keeps counting, not a pile of them
    const beside = x(shown.rounds[round - 1].prices.sell) + 50;
    const fits = beside < holder.clientWidth - 70;
    const words = drawWords(fits ? beside : holder.clientWidth, rowAt(round) + 5, signed(gain), fits ? 'start' : 'end');
    words.setAttribute('class', colorOf(gain));
    air.append(words);
    await words.animate([{ opacity: 1 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], { duration: 1800 }).finished;
    words.remove();
  }

  watchSize(holder, () => shown && draw(), signal);

  return {
    x,
    priceAt: (place) => priceAt(view, place / holder.clientWidth),
    isDrawn: () => view !== null,
    show,
    welcome,
    announce,
    onDraw: (action) => (whenDrawn = action),
    startOver: () => (isNewDay = true), // or a quiet day would get the scale of the storm before it
    // Let the real price in. The page's styles make it drop and its rays reach out.
    land() {
      landed = true;
      draw();
    },
  };
}

const INFORMED = 'M0-5.5 1.2-1.2 5.5 0 1.2 1.2 0 5.5-1.2 1.2-5.5 0-1.2-1.2Z';

function drawLine(x1, y1, x2, y2, look) {
  return make('line', { x1, y1, x2, y2, class: look });
}

function drawWords(x, y, text, anchor = 'start') {
  const element = make('text', { x, y, 'text-anchor': anchor });
  element.textContent = text;
  return element;
}
