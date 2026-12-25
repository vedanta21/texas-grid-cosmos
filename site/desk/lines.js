// The tags on the chart's order lines, and moving them by mouse, finger or keyboard.
//
// The lines are drawn on the canvas. Each tag is a real button above it, because a keyboard
// and a screen reader can't use a picture. Pulling the tag of an order moves the order.
// Pulling the tag of your entry price leaves it where it is, and a second line follows you:
// that's where your take-profit or stop-loss will go.

import { HIGHEST, LOWEST } from '../market/market.js';

const MOVED = 4; // pixels, before a press counts as a drag
const STEP = 5; // cents. Orders sit on steps of 5 cents.
const FAST = 10; // steps for one press of an arrow key with Shift
const GAP = 3; // pixels between two tags
const EDGE = 8; // pixels between a tag and the end of its line
const LINK = 14; // pixels for the thin line that ties a tag to its own price
const HEAVY = 1000; // how firmly the tag you're holding stays under your finger

const inMarket = (cents) => Math.min(HIGHEST, Math.max(LOWEST, cents));

// The nearest price an order can have. "|| 0" turns the computer's -0 into 0.
export const toStep = (cents) => inMarket(Math.round(cents / STEP) * STEP) || 0;

// The price a few steps up or down. From a price between two steps, the first one tidies it.
export function stepsFrom(cents, steps) {
  const start = steps > 0 ? Math.floor(cents / STEP) : Math.ceil(cents / STEP);
  return inMarket((start + steps) * STEP) || 0;
}

// Where to put tags that would cover each other. wanted lists the height of each one's line,
// from the top down, and each tag needs `tall` pixels. Tags that touch become one block, which
// sits at the average of what they want. The one you're holding counts so much that it stays.
export function spreadOut(wanted, tall, { top, bottom, held = -1 }) {
  const blocks = [];
  wanted.forEach((middle, i) => {
    let block = { at: middle - i * tall, weight: i === held ? HEAVY : 1, count: 1 };
    while (blocks.length && blocks.at(-1).at > block.at) {
      const above = blocks.pop();
      const weight = above.weight + block.weight;
      block = { at: (above.at * above.weight + block.at * block.weight) / weight, weight, count: above.count + block.count };
    }
    blocks.push(block);
  });
  const highest = top + tall / 2;
  const lowest = bottom - tall / 2 - (wanted.length - 1) * tall;
  const inside = (at) => Math.max(highest, Math.min(lowest, at));
  return blocks.flatMap(({ at, count }) => Array(count).fill(at)).map((at, i) => inside(at) + i * tall);
}

const WORDS = '<i></i><span class="name"></span><span class="amount"></span><b></b>';
const TAG = /* html */ `
  <button type="button" class="hold" role="slider" aria-orientation="vertical" aria-valuemin="${LOWEST / 100}" aria-valuemax="${HIGHEST / 100}" aria-describedby="desk-chart-keys">${WORDS}</button>
  <button type="button" class="cancel">&times;</button>
`;

// price(cents) writes a price, and yOf(cents) and priceAt(y) go from prices to pixels and back.
export function makeLines(holder, { signal, color, price, yOf, priceAt, priceNow, redraw, tell, onDrag, onCancel }) {
  const tags = new Map(); // by the line's id
  let moving = null; // { tag, price, keys } while you move one. keys says it's by keyboard.
  let ghost = null; // the second tag, while you pull at your entry price
  let onLeft = false;

  const on = (target, event, action, options = {}) => target.addEventListener(event, action, { signal, ...options });
  const isEntry = ({ line }) => line.kind === 'entry';
  const priceOf = (tag) => (moving?.tag === tag && !isEntry(tag) ? moving.price : tag.line.price);

  // --- The list of lines ---

  // The page calls this with every step, so a line that's the same as before costs nothing.
  function set(list) {
    const gone = [...tags.values()].filter((tag) => !list.some(({ id }) => id === tag.id));
    let changed = gone.length > 0;
    for (const line of list) {
      const tag = tags.get(line.id) ?? keepMoved(line, gone) ?? add(line.id);
      if (tag.line && Object.keys(line).every((name) => tag.line[name] === line[name])) continue;
      tag.line = line;
      write(tag);
      changed = true;
    }
    for (const { id, box } of gone) {
      tags.delete(id);
      box.remove();
    }
    if (changed) redraw();
    // An order can fill while you're moving it. Then the move ends where the order was.
    if (moving && !tags.has(moving.tag.id)) finish(moving.tag.line.price);
  }

  // Moving a take-profit or a stop-loss makes a new order at the new price, with its own id. It
  // keeps the old one's tag, so somebody who moved it by keyboard is still on it.
  function keepMoved(line, gone) {
    const i = gone.findIndex(({ line: was }) => ['kind', 'side', 'price'].every((name) => was[name] === line[name]));
    if (i < 0) return null;
    const [tag] = gone.splice(i, 1);
    tags.delete(tag.id);
    tag.id = line.id;
    tags.set(tag.id, tag);
    return tag;
  }

  function add(id) {
    const box = document.createElement('div');
    box.innerHTML = TAG;
    const [hold, cancel] = box.children;
    const tag = { id, box, hold, cancel, line: null, grab: null };
    tags.set(id, tag);
    on(hold, 'pointerdown', (event) => press(tag, event));
    on(hold, 'pointermove', (event) => pull(tag, event));
    on(hold, 'pointerup', () => letGo(tag));
    on(hold, 'pointercancel', () => putBack(tag));
    on(hold, 'keydown', (event) => useKeys(tag, event));
    on(hold, 'blur', () => leave(tag));
    on(cancel, 'click', () => onCancel(tag.id));
    holder.append(box);
    return tag;
  }

  function write(tag) {
    const { kind, side, text, amount = '', movable, cancelable } = tag.line;
    const at = priceOf(tag);
    const aim = moving?.tag === tag ? moving.price : at;
    const name = amount ? `${text} ${amount}` : text;
    tag.box.className = `tag ${kind} ${side}`;
    fill(tag.hold, { text, amount, at });
    tag.hold.disabled = !movable;
    tag.hold.setAttribute('aria-label', isEntry(tag) ? `${name}. Move it to set a take-profit or a stop-loss` : name);
    tag.hold.setAttribute('aria-valuenow', aim / 100);
    tag.hold.setAttribute('aria-valuetext', aim === at ? price(at) : `${exitAt(aim, side).name} at ${price(aim)}`);
    tag.cancel.hidden = !cancelable;
    tag.cancel.setAttribute('aria-label', `Cancel ${text} at ${price(at)}`);
    measure(tag);
  }

  function fill(box, { text, amount, at }) {
    const words = { '.name': text, '.amount': amount, b: price(at) };
    for (const [part, value] of Object.entries(words)) box.querySelector(part).textContent = value;
  }

  const measure = (tag) => Object.assign(tag, { width: tag.box.offsetWidth, height: tag.box.offsetHeight });

  // Which exit a price would be. If you own contracts, you win above the price now.
  function exitAt(cents, side) {
    const wins = (cents - priceNow()) * (side === 'buy' ? 1 : -1) > 0;
    return wins ? { kind: 'take', name: 'Take-profit' } : { kind: 'loss', name: 'Stop-loss' };
  }

  // --- Moving a tag ---

  function begin(tag, keys) {
    moving = { tag, price: tag.line.price, keys };
    if (!isEntry(tag)) {
      tag.box.dataset.moving = '';
      write(tag);
      return;
    }
    const box = document.createElement('div');
    box.innerHTML = `<p>${WORDS}</p>`;
    box.setAttribute('aria-hidden', 'true'); // the entry's own tag says it already
    ghost = { box, line: null };
    showGhost();
    holder.append(box);
  }

  function showGhost() {
    const { kind, name } = exitAt(moving.price, moving.tag.line.side);
    ghost.line = { kind, name };
    ghost.box.className = `tag ghost ${kind}`;
    fill(ghost.box, { text: name, amount: '', at: moving.price });
    measure(ghost);
  }

  function moveTo(cents) {
    if (cents === moving.price) return;
    moving.price = cents;
    write(moving.tag);
    if (ghost) showGhost();
    // Your finger is on the tag, so the line above the chart says the price too.
    if (!moving.keys) tell(`${ghost ? ghost.line.name : moving.tag.line.text} at ${price(cents)}`);
    redraw();
    onDrag(moving.tag.id, cents, false);
  }

  // The page answers with a new list of lines, so everything here is settled before it's told.
  function finish(cents) {
    const { tag } = moving;
    moving = null;
    ghost?.box.remove();
    ghost = null;
    tag.grab = null;
    delete tag.box.dataset.moving;
    if (!isEntry(tag)) tag.line = { ...tag.line, price: cents };
    write(tag);
    tell('');
    redraw();
    onDrag(tag.id, cents, true);
  }

  function putBack(tag) {
    tag.grab = null;
    if (moving?.tag === tag) finish(tag.line.price);
  }

  // --- By mouse or finger ---

  const heightOf = (event) => event.clientY - holder.getBoundingClientRect().top;

  function press(tag, event) {
    if (event.button !== 0 || !event.isPrimary) return;
    if (moving) leave(moving.tag);
    tag.hold.setPointerCapture(event.pointerId);
    tag.grab = { from: heightOf(event), line: yOf(tag.line.price) };
  }

  function pull(tag, event) {
    if (!tag.grab) return;
    const by = heightOf(event) - tag.grab.from;
    if (moving?.tag !== tag) {
      if (Math.abs(by) < MOVED) return;
      begin(tag, false);
    }
    // A line that's out of sight comes in from the edge, or goes on from its real price.
    const { line } = tag.grab;
    const edge = Math.min(holder.clientHeight, Math.max(0, line));
    const inward = (edge - line) * by > 0;
    moveTo(toStep(priceAt((inward ? edge : line) + by)));
  }

  function letGo(tag) {
    tag.grab = null;
    if (moving?.tag !== tag) return;
    // Letting go right where you started sets no exit.
    const back = isEntry(tag) && Math.abs(yOf(moving.price) - yOf(tag.line.price)) < MOVED;
    finish(back ? tag.line.price : moving.price);
  }

  // --- By keyboard ---

  const WAYS = { ArrowUp: 1, ArrowDown: -1 };
  function useKeys(tag, event) {
    const way = WAYS[event.key];
    if (way) {
      event.preventDefault(); // the page would scroll
      if (tag.grab) return;
      if (!moving) {
        begin(tag, true);
        tell('Enter sets it, Escape puts it back.');
      }
      moveTo(stepsFrom(moving.price, way * (event.shiftKey ? FAST : 1)));
    } else if (event.key === 'Enter' && moving?.keys) {
      event.preventDefault();
      finish(moving.price);
    }
  }

  // Going somewhere else sets an order's new price. A take-profit or stop-loss needs an Enter.
  function leave(tag) {
    if (moving?.tag !== tag || !moving.keys || !tags.has(tag.id)) return;
    finish(isEntry(tag) ? tag.line.price : moving.price);
  }

  on(window, 'keydown', (event) => {
    if (event.key !== 'Escape' || !moving) return;
    event.preventDefault();
    event.stopPropagation(); // it's only about this move, so an open menu stays open
    putBack(moving.tag);
  }, { capture: true });

  // --- Drawing ---

  // Every time the library paints. free is how many pixels are empty after the newest candle:
  // the tags go there if they fit, and over the oldest candles if they don't.
  function draw(pen, { width, height, top, bottomLeft, bottomRight, free }) {
    const items = [...tags.values()].map((tag) => ({ tag, price: priceOf(tag), held: moving?.tag === tag && !ghost }));
    if (ghost) items.push({ tag: ghost, price: moving.price, held: true });
    if (!items.length) return;
    for (const item of items) aim(item, height);

    const widest = Math.max(...items.map(({ tag }) => tag.width));
    const tall = Math.max(...items.map(({ tag }) => tag.height)) + GAP;
    // A little slack, so they don't hop from side to side. refit() makes them choose again.
    if (!moving) onLeft = free < widest + EDGE + LINK + (onLeft ? 2 * LINK : 0);
    const inColumn = (bottom) => Math.max(1, Math.floor((bottom - top) / tall));
    // A second column could reach the library's credit at the bottom left, so it ends above that.
    const bottom = onLeft || items.length > inColumn(bottomRight) ? bottomLeft : bottomRight;
    const mostColumns = Math.max(1, Math.floor((width - EDGE + LINK) / (widest + LINK)));
    const shown = leaveOut(pen, items, inColumn(bottom) * mostColumns, { width, height });

    const columns = Math.ceil(shown.length / inColumn(bottom));
    for (let column = 0; column < columns; column++) {
      const some = shown.filter((_, i) => i % columns === column);
      const wanted = some.map(({ price: at }) => Math.min(bottom - tall / 2, Math.max(top + tall / 2, yOf(at))));
      const heights = spreadOut(wanted, tall, { top, bottom, held: some.findIndex(({ held }) => held) });
      some.forEach(({ tag, price: at }, i) => {
        const shift = EDGE + column * (widest + LINK);
        const x = Math.round(onLeft ? shift : width - shift - tag.width);
        const y = Math.round(heights[i]);
        place(tag.box, x, Math.round(y - tag.height / 2));
        stroke(pen, tag, { line: heightOfLine(at), x, y, width, height });
      });
    }
  }

  const heightOfLine = (cents) => Math.round(yOf(cents)) + 0.5;

  // With more tags than fit, the ones furthest from the price now keep only their line. The page
  // has a list of all your orders too. It gives the others back, from the highest price down.
  function leaveOut(pen, items, most, size) {
    const away = ({ price: at, held }) => (held ? 0 : Math.abs(at - priceNow()));
    const nearestFirst = [...items].sort((a, b) => away(a) - away(b));
    nearestFirst.forEach(({ tag, price: at }, i) => {
      tag.box.style.visibility = i < most ? '' : 'hidden';
      if (i >= most) stroke(pen, tag, { line: heightOfLine(at), y: heightOfLine(at), ...size });
    });
    return nearestFirst.slice(0, most).sort((a, b) => b.price - a.price);
  }

  // An arrow for a line that's above or below the prices you see. It makes the tag wider.
  function aim({ tag, price: at }, height) {
    const y = yOf(at);
    const way = y < 0 ? 'above' : y > height ? 'below' : '';
    if ((tag.box.dataset.way ?? '') === way) return;
    tag.box.dataset.way = way;
    measure(tag);
  }

  function stroke(pen, tag, { line, x, y, width, height }) {
    if (line < 0 || line > height) return;
    const { kind, side } = tag.line;
    pen.strokeStyle = { entry: color.starlight, take: color.up, loss: color.down }[kind] ?? (side === 'buy' ? color.up : color.down);
    pen.lineWidth = 1;
    pen.globalAlpha = 0.75;
    pen.setLineDash(tag === ghost ? [5, 5] : []);
    pen.beginPath();
    pen.moveTo(0, line);
    pen.lineTo(width, line);
    // A tag that had to make room is tied to its line.
    if (Math.abs(y - line) > tag.height / 2) {
      const from = onLeft ? x + tag.width : x;
      pen.moveTo(from, y + 0.5);
      pen.lineTo(from + (onLeft ? LINK : -LINK), line);
    }
    pen.stroke();
    pen.setLineDash([]);
    pen.globalAlpha = 1;
  }

  return {
    set,
    draw,
    prices: () => [...tags.values()].map(({ line }) => line.price),
    pulling: () => Boolean(moving && !moving.keys),
    // For a new size of the chart or its candles, and when it's back from somewhere else
    refit() {
      tags.forEach(measure); // a phone's tags have fewer words
      onLeft = false;
    },
  };
}

function place(element, x, y) {
  const where = `translate(${x}px, ${y}px)`;
  if (element.style.transform !== where) element.style.transform = where;
}
