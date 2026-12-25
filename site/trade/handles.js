// Your two prices, on top of the chart. Drag a line or its tag, type in a box, or use the up
// and down keys. A press anywhere else on the picture moves both there, with the same gap.

import { HIGHEST, LOWEST } from '../market/market.js';
import { money, readPrice } from './words.js';

export const TIP = 'Drag'; // beside the first line, until you've moved a price
const ARROWS = '<svg viewBox="-6 -9 12 18" aria-hidden="true"><path d="M0-7V7M-4-3 0-7 4-3M-4 3 0 7 4 3"/></svg>';

const TAGS = /* html */ `
  <i class="grip sell"></i>
  <i class="grip buy"></i>
  <label class="sell"><small class="tip" aria-hidden="true">${ARROWS}${TIP}</small><span>Sell</span><input inputmode="decimal" autocomplete="off" enterkeyhint="done" aria-label="Your sell price"></label>
  <label class="buy"><span>Buy</span><input inputmode="decimal" autocomplete="off" enterkeyhint="done" aria-label="Your buy price"></label>
`;

const MOVED = 4; // pixels, before a press counts as a drag
const REACH = 22; // pixels above and below a line that still grab it
const STEPS = [5, 10, 25, 50, 100, 500, 1000, 5000]; // cents

let hasMoved = false; // have you moved a price since the page loaded?

const roundTo = (step, cents) => Math.round(cents / step) * step;
const nextStep = (least) => STEPS.find((step) => step >= least) ?? STEPS.at(-1);

// Prices that make sense: inside the market's limits, with buy below sell. A price that's
// moved past the other one pushes it along.
export function fitPrices({ buy, sell }, moved, least = 1) {
  if (sell - buy < least) {
    if (moved === 'sell') buy = sell - least;
    else sell = buy + least;
  }
  buy = Math.min(HIGHEST - least, Math.max(LOWEST, buy));
  sell = Math.min(HIGHEST, Math.max(LOWEST + least, sell));
  return { buy, sell };
}

// A typed price that goes past the other one takes it along, with the same gap as before.
export function typePrice(prices, name, typed) {
  const next = { ...prices, [name]: typed };
  if (next.buy < next.sell) return next;
  const by = typed - prices[name];
  return { buy: prices.buy + by, sell: prices.sell + by };
}

// onChange gets the new { buy, sell }, in cents, each time you move one.
export function createHandles(holder, chart, { signal, onChange }) {
  const box = document.createElement('div');
  box.className = 'handles';
  box.innerHTML = TAGS;
  holder.append(box);
  const tags = { buy: box.querySelector('label.buy'), sell: box.querySelector('label.sell') };
  const grips = { buy: box.querySelector('.grip.buy'), sell: box.querySelector('.grip.sell') };
  const inputs = { buy: tags.buy.querySelector('input'), sell: tags.sell.querySelector('input') };
  const tip = box.querySelector('.tip');
  tip.hidden = hasMoved;

  let prices = { buy: 0, sell: 100 };
  let nudge = 25; // cents for one press of an arrow key
  let locked = false;
  let grab = null;

  function set(next, moved, least) {
    prices = fitPrices(next, moved, least);
    for (const [name, input] of Object.entries(inputs)) input.value = money(prices[name]);
    onChange(prices);
  }

  // Each move you make comes through here. Once a turn is open, your prices are posted and stay put.
  function move(next, moved, least) {
    if (locked) return;
    hasMoved = tip.hidden = true;
    set(next, moved, least);
  }

  // Follow the chart: a tag sits on the outer side of its line, so the two never touch.
  function place() {
    const { top, bottom } = chart.lower();
    const inside = (down) => Math.min(bottom, Math.max(top, down));
    const [sell, buy] = [chart.y(prices.sell / 100), chart.y(prices.buy / 100)].map(inside);
    const middle = (sell + buy) / 2;
    tags.sell.style.transform = `translateY(${Math.max(sell - tags.sell.offsetHeight, top - 20)}px)`;
    tags.buy.style.transform = `translateY(${Math.min(buy, bottom - tags.buy.offsetHeight + 20)}px)`;
    const put = (grip, from, to) => Object.assign(grip.style, { top: `${from}px`, height: `${Math.max(0, to - from)}px` });
    put(grips.sell, sell - REACH, Math.min(sell + REACH, middle));
    put(grips.buy, Math.max(buy - REACH, middle), buy + REACH);
  }

  const lineOf = (name) => chart.y(prices[name] / 100);
  const cents = (down) => chart.priceAt(down) * 100;
  // One pixel is worth more on some days than others, so tidy to what a hand can hit.
  const stepAt = (down) => nextStep(Math.abs(cents(down) - cents(down + 1)) * 0.75);

  const on = (target, event, action) => target.addEventListener(event, action, { signal });

  on(holder, 'pointerdown', (event) => {
    if (locked || grab || event.button !== 0) return; // a second finger can't take over
    const down = event.clientY - holder.getBoundingClientRect().top;
    const { top, bottom } = chart.lower();
    const near = event.target.closest('.sell, .buy');
    if (!near && (down < top || down > bottom)) return;
    const what = near ? (near.classList.contains('sell') ? 'sell' : 'buy') : 'both';
    grab = { finger: event.pointerId, what, from: event.clientY, down, line: near ? lineOf(what) : down, prices, moved: false };
  });

  on(window, 'pointermove', (event) => {
    if (event.pointerId !== grab?.finger) return;
    const by = event.clientY - grab.from;
    if (!grab.moved) {
      if (Math.abs(by) < MOVED) return;
      grab.moved = true;
      holder.setPointerCapture(event.pointerId);
      holder.dataset.dragging = grab.what;
      document.activeElement?.blur(); // a box you were typing in would keep its old price
    }
    const to = Math.min(chart.lower().bottom, Math.max(chart.lower().top, grab.line + by));
    const step = stepAt(to);
    if (grab.what === 'both') {
      const shift = roundTo(step, cents(to) - cents(grab.line));
      set({ buy: grab.prices.buy + shift, sell: grab.prices.sell + shift });
    } else {
      set({ ...grab.prices, [grab.what]: roundTo(step, cents(to)) }, grab.what, step);
    }
  });

  on(window, 'pointerup', ({ pointerId }) => {
    if (pointerId !== grab?.finger) return;
    if (grab.moved) move(prices);
    else if (grab.what === 'both') centerOn(roundTo(stepAt(grab.down), cents(grab.down)));
    release();
  });
  // The browser took the finger over to scroll the page. So it never meant to move a price.
  on(window, 'pointercancel', ({ pointerId }) => {
    if (pointerId !== grab?.finger) return;
    if (grab.moved) set(grab.prices);
    release();
  });
  function release() {
    grab = null;
    delete holder.dataset.dragging;
  }

  function centerOn(middle) {
    const half = (prices.sell - prices.buy) / 2;
    move({ buy: Math.round(middle - half), sell: Math.round(middle + half) });
  }

  for (const [name, input] of Object.entries(inputs)) {
    const take = () => {
      const typed = readPrice(input.value);
      if (Number.isNaN(typed)) set(prices); // not a price, so go back to the last one
      else move(typePrice(prices, name, typed), name);
    };
    on(input, 'change', take);
    on(input, 'focus', () => input.select());
    on(input, 'keydown', (event) => {
      if (event.key === 'Enter') {
        input.blur(); // takes the number, and puts away a phone's keyboard
        if (!window.matchMedia('(pointer: coarse)').matches) input.focus(); // a real keyboard stays in the box
      }
      const way = { ArrowUp: 1, ArrowDown: -1 }[event.key];
      if (!way) return;
      event.preventDefault();
      take(); // you may have typed a number without pressing Enter
      move({ ...prices, [name]: prices[name] + way * nudge * (event.shiftKey ? 4 : 1) }, name, nudge);
      input.select(); // so the next thing you type replaces the whole number
    });
  }

  return {
    set,
    place,
    centerOn,
    prices: () => prices,
    // size is about what a contract costs, so the arrow keys move by about 1% of it.
    fitTo(size) {
      nudge = nextStep(size * 0.7);
    },
    lock(yes) {
      locked = yes;
      box.toggleAttribute('data-locked', yes);
      for (const input of Object.values(inputs)) input.readOnly = yes;
      if (yes) release();
    },
    show(yes) {
      box.hidden = !yes;
    },
  };
}
