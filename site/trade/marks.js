// Your two prices on the scale. Drag a line, type in its box, or press the arrow
// keys. Dragging the space between the lines moves both.

import { HIGHEST, LOWEST } from './market.js';
import { money, readPrice } from './words.js';

const NEAR = 22; // pixels, close enough to a line to grab it
const WOBBLE = 4; // a press that moves less than this is a click, not a drag
const KEYS = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 4, PageDown: -4 };

const between = (low, value, high) => Math.max(low, Math.min(value, high));

// Prices snap to a size that suits them: 10 cents on an ordinary day, more in a storm.
const grainOf = (price) => (Math.abs(price) < 10000 ? 10 : Math.abs(price) < 100000 ? 100 : 1000);
const tidy = (price) => Math.round(price / grainOf(price)) * grainOf(price);

// onChange(which, how) runs after each finished change, where how is 'key' for the
// arrow keys. onEnter runs after Enter in the last box.
export function createMarks(holder, ruler, { onChange, onEnter, signal }) {
  const find = (selector) => holder.querySelector(selector);
  const on = (target, event, action) => target.addEventListener(event, action, { signal });
  const inputs = { buy: find('[name=buy]'), sell: find('[name=sell]') };
  const boxes = { buy: find('label.buy'), sell: find('label.sell') };
  const both = find('.both');
  both.setAttribute('aria-valuemin', LOWEST / 100);
  both.setAttribute('aria-valuemax', HIGHEST / 100);
  let prices = null; // { buy, sell } in cents

  // Show new prices. typing is the box someone is writing in, which is left alone.
  function set(next, typing = null) {
    prices = { buy: between(LOWEST, next.buy, HIGHEST), sell: between(LOWEST, next.sell, HIGHEST) };
    for (const name of ['buy', 'sell']) {
      if (name !== typing) inputs[name].value = money(prices[name]);
      inputs[name].setAttribute('aria-valuenow', prices[name] / 100);
      inputs[name].setAttribute('aria-valuetext', money(prices[name]));
    }
    both.setAttribute('aria-valuenow', (prices.buy + prices.sell) / 200);
    both.setAttribute('aria-valuetext', `Buy at ${money(prices.buy)}, sell at ${money(prices.sell)}`);
    place();
  }

  // Each box hangs on the outer side of its line, and never runs off the scale.
  function place() {
    if (!prices || !ruler.isDrawn()) return;
    const width = holder.clientWidth;
    const at = { buy: ruler.x(prices.buy), sell: ruler.x(prices.sell) };
    for (const input of Object.values(inputs)) input.style.width = `${Math.max(6, input.value.length + 0.6)}ch`;
    const wide = { buy: boxes.buy.offsetWidth, sell: boxes.sell.offsetWidth };
    const buyLeft = between(0, at.buy - wide.buy, width - wide.buy - wide.sell - 8);
    const sellLeft = between(buyLeft + wide.buy + 8, at.sell, width - wide.sell);
    boxes.buy.style.transform = `translateX(${buyLeft}px)`;
    boxes.sell.style.transform = `translateX(${sellLeft}px)`;
    for (const name of ['buy', 'sell']) find(`.line.${name}`).style.transform = `translateX(${at[name]}px)`;
    both.style.transform = `translateX(${at.buy}px)`;
    both.style.width = `${Math.max(0, at.sell - at.buy)}px`;
  }

  // Move one price, or both by the same number of dollars. One line can't pass the other.
  function move(which, start, change) {
    if (which === 'both') {
      const shift = Math.round(between(LOWEST - start.buy, change, HIGHEST - start.sell) / grainOf(start.sell)) * grainOf(start.sell);
      set({ buy: start.buy + shift, sell: start.sell + shift });
      return;
    }
    const wanted = tidy(start[which] + change);
    const grain = grainOf(wanted);
    set({ ...prices, [which]: which === 'buy' ? Math.min(wanted, prices.sell - grain) : Math.max(wanted, prices.buy + grain) });
  }

  // --- Dragging ---

  let drag = null;

  // Which line would you grab here? In the space between them, it's both. When
  // they're close together a finger can't choose, so it gets a wider space.
  function grabAt(event) {
    const box = event.target.closest?.('label');
    if (box) return box === boxes.buy ? 'buy' : 'sell';
    const across = event.clientX - holder.getBoundingClientRect().left;
    const [buy, sell] = [ruler.x(prices.buy), ruler.x(prices.sell)];
    const half = (sell - buy) / 2;
    const space = Math.max(half - Math.min(NEAR, half / 2), event.pointerType === 'touch' ? NEAR : 0);
    if (Math.abs(across - buy - half) < space) return 'both';
    return Math.abs(across - buy) < Math.abs(across - sell) ? 'buy' : 'sell';
  }

  on(holder, 'pointerdown', (event) => {
    if (event.button === 0) drag = { which: grabAt(event), from: event.clientX, start: prices, moving: false };
  });

  on(holder, 'pointermove', (event) => {
    if (!drag) {
      holder.dataset.grab = grabAt(event);
      return;
    }
    const moved = event.clientX - drag.from;
    if (!drag.moving) {
      if (Math.abs(moved) < WOBBLE) return;
      drag.moving = true;
      holder.setPointerCapture(event.pointerId);
      if (holder.contains(document.activeElement)) document.activeElement.blur(); // stop typing, start dragging
      holder.classList.add('dragging');
    }
    const { which, start } = drag;
    const grabbed = which === 'both' ? (start.buy + start.sell) / 2 : start[which];
    const across = between(0, ruler.x(grabbed) + moved, holder.clientWidth);
    move(which, start, ruler.priceAt(across) - grabbed);
  });

  on(holder, 'pointerup', (event) => {
    if (!drag) return;
    const { which, moving, start } = drag;
    stopDragging();
    if (!moving) {
      // A click beyond the lines brings the nearer one there. In a box, it's for typing.
      if (which === 'both' || event.target.closest('label')) return;
      const across = event.clientX - holder.getBoundingClientRect().left;
      move(which, start, ruler.priceAt(across) - start[which]);
    }
    onChange(which);
  });
  on(holder, 'pointercancel', stopDragging); // the page is scrolling instead

  function stopDragging() {
    drag = null;
    holder.classList.remove('dragging');
  }

  // --- Typing and keys ---

  function press(event, which) {
    const steps = KEYS[event.key];
    const sideways = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
    if (!steps || (sideways && which !== 'both')) return; // in a box, these move the cursor
    event.preventDefault();
    move(which, prices, steps * 5 * grainOf(prices.sell));
    onChange(which, 'key');
  }
  on(both, 'keydown', (event) => press(event, 'both'));

  for (const [name, input] of Object.entries(inputs)) {
    on(input, 'focus', () => input.select());
    on(input, 'keydown', (event) => {
      press(event, name);
      if (event.key !== 'Enter') return;
      event.preventDefault();
      if (name === 'buy') inputs.sell.focus();
      else onEnter();
    });
    on(input, 'input', () => {
      const typed = readPrice(input.value);
      if (Number.isFinite(typed)) set({ ...prices, [name]: typed }, name);
    });
    // Leaving the box tidies it, and drops anything that isn't a price.
    on(input, 'change', () => {
      set(prices);
      onChange(name);
    });
    on(input, 'blur', () => set(prices));
  }

  return { set, place, prices: () => prices };
}
