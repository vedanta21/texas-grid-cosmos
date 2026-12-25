// The ticket: what you want to trade, what it costs and what you could lose. It never trades
// by itself. It hands a finished order to the page, which gives it to the engine.

import { TICK } from './crowd.js';
import { preview, priceNow, problemWith, roomFor } from './engine.js';
import { ABOUT_TYPE, buttonFor, dollars, GOING_SHORT, KEEPS_EXITS, NO_LIMIT, plannedLoss, price, problemText } from './words.js';

const SIGN = { buy: 1, sell: -1 };

// Where the exits start, as shares of the day's usual price. Twice as far on the good side.
const TAKE = 0.12;
const LOSS = 0.06;
const ROUND = 25; // cents

const TICKET = /* html */ `
  <button class="quiet shut" type="button" popovertarget="desk-ticket" popovertargetaction="hide">Close</button>
  <form>
    <div class="sides" role="group" aria-label="Buy or sell">
      <button type="button" data-side="sell">Sell <span></span></button>
      <button type="button" data-side="buy">Buy <span></span></button>
    </div>
    <div class="types" role="group" aria-label="Kind of order">
      <button type="button" data-type="market">Market</button>
      <button type="button" data-type="limit">Limit</button>
      <button type="button" data-type="stop">Stop</button>
    </div>
    <p class="about small"></p>
    <label class="line size"><span>Contracts</span>
      <span class="stepper"><button type="button" data-step="-1" aria-label="One less">\u2212</button><input name="size" inputmode="numeric" autocomplete="off" value="1"><button type="button" data-step="1" aria-label="One more">+</button></span>
    </label>
    <label class="line at"><span>Price</span><input name="price" inputmode="decimal" autocomplete="off"></label>
    <div class="line exit take"><label><input type="checkbox" name="takeOn" checked><span>Take-profit<span class="small">closes a win</span></span></label><input name="take" inputmode="decimal" autocomplete="off" aria-label="Take-profit price"></div>
    <div class="line exit loss"><label><input type="checkbox" name="lossOn" checked><span>Stop-loss<span class="small">closes a loss</span></span></label><input name="loss" inputmode="decimal" autocomplete="off" aria-label="Stop-loss price"></div>
    <p class="keeps small" hidden>${KEEPS_EXITS}</p>
    <dl>
      <div><dt>Each $1 the price moves</dt><dd class="each"></dd></div>
      <div><dt>Cost to trade</dt><dd class="cost"></dd></div>
      <div class="risk"><dt>Worst planned loss</dt><dd class="worst"></dd></div>
    </dl>
    <button class="action" type="submit"></button>
    <p class="why small" role="status"></p>
  </form>
`;

export function makeTicket(root, { signal, onPlace }) {
  root.innerHTML = TICKET;
  const form = root.querySelector('form');
  const find = (selector) => root.querySelector(selector);
  const field = (name) => form.elements[name];
  const on = (target, event, action) => target.addEventListener(event, action, { signal });

  // What you chose. A price you typed stays; the others keep following the market.
  let draft = fresh();
  let game = null;

  function fresh(side = 'buy') {
    return { side, type: 'market', size: 1, typed: {} };
  }

  // The order as it stands, with every price in cents
  function order() {
    const { side, type, size, typed } = draft;
    const sign = SIGN[side];
    const now = priceNow(game);
    const at = type === 'market' ? null : typed.price ?? toStep(now + sign * (type === 'stop' ? 1 : -1) * LOSS * 0.5 * game.terms.usual);
    const from = at ?? now;
    const exit = (name, share) => (exitsApply() && field(`${name}On`).checked ? typed[name] ?? roundTo(from + sign * share * game.terms.usual) : null);
    return { do: 'place', side, type, size, price: at, take: exit('take', TAKE), loss: exit('loss', -LOSS) };
  }

  // Exits make sense for new contracts. Closing old ones doesn't need them, and adding to
  // contracts that already have some keeps those.
  const closes = () => SIGN[draft.side] * game.position < 0 && draft.size <= Math.abs(game.position);
  const alreadyCovered = () => SIGN[draft.side] * game.position > 0 && (game.exits.take !== null || game.exits.loss !== null);
  const exitsApply = () => !closes() && !alreadyCovered();

  function show(now = game) {
    game = now;
    const plan = order();
    const { side, type, size } = plan;
    const best = { buy: game.book.sell[0]?.price, sell: game.book.buy[0]?.price };
    for (const button of root.querySelectorAll('.sides button')) {
      button.setAttribute('aria-pressed', button.dataset.side === side);
      button.querySelector('span').textContent = price(best[button.dataset.side] ?? priceNow(game));
    }
    for (const button of root.querySelectorAll('[data-type]')) button.setAttribute('aria-pressed', button.dataset.type === type);

    const short = side === 'sell' && game.position <= 0;
    find('.about').textContent = [ABOUT_TYPE[type], short && GOING_SHORT].filter(Boolean).join(' ');
    find('.at').hidden = type === 'market';
    find('.take').hidden = find('.loss').hidden = !exitsApply();
    find('.keeps').hidden = !alreadyCovered();
    find('.risk').hidden = !exitsApply();
    fillIn('size', String(draft.size));
    for (const name of ['price', 'take', 'loss']) {
      field(name).disabled = name !== 'price' && !field(`${name}On`).checked;
      fillIn(name, plan[name] === null ? '' : price(plan[name]));
    }

    const { cost, risk } = preview(game, plan);
    find('.each').textContent = dollars(100 * (size || 0));
    find('.cost').textContent = dollars(cost);
    find('.worst').textContent = risk === null ? NO_LIMIT : plannedLoss(risk);
    const room = roomFor(game, side);
    const problem = problemWith(game, plan);
    find('.action').textContent = buttonFor(plan);
    find('.action').dataset.side = side;
    find('.action').disabled = Boolean(problem);
    const why = problem ? problemText(problem, { side, room, margin: game.terms.margin }) : '';
    if (find('.why').textContent !== why) find('.why').textContent = why;
  }

  // Never change a box while someone is typing in it.
  function fillIn(name, text) {
    if (document.activeElement !== field(name) && field(name).value !== text) field(name).value = text;
  }

  function choose(changes) {
    // Another side or kind of order means other prices, so they start over.
    if ('side' in changes || 'type' in changes) draft.typed = {};
    draft = { ...draft, ...changes };
    if (game) show();
  }

  on(form, 'click', ({ target }) => {
    const { side, type, step } = target.closest('button')?.dataset ?? {};
    if (step) choose({ size: Math.max(1, (draft.size || 0) + Number(step)) });
    else if (side && target.closest('.sides')) choose({ side });
    else if (type) choose({ type });
  });

  on(form, 'input', ({ target }) => {
    if (target.name === 'size') choose({ size: Number(target.value) });
    else if (target.type === 'checkbox') show();
    else {
      const cents = readPrice(target.value);
      if (cents === null) delete draft.typed[target.name];
      else draft.typed[target.name] = cents;
      show();
    }
  });

  // The arrow keys move a price by one step, or by ten with Shift.
  on(form, 'keydown', (event) => {
    const { target, key, shiftKey } = event;
    const way = { ArrowUp: 1, ArrowDown: -1 }[key];
    if (!way || target.tagName !== 'INPUT' || target.type === 'checkbox') return;
    event.preventDefault();
    if (target.name === 'size') choose({ size: Math.max(1, (draft.size || 0) + way) });
    else {
      draft.typed[target.name] = order()[target.name] + way * TICK * (shiftKey ? 10 : 1);
      show();
    }
    target.value = target.name === 'size' ? String(draft.size) : price(draft.typed[target.name]);
    target.select();
  });

  on(form, 'focusin', ({ target }) => target.select?.());
  on(form, 'focusout', () => setTimeout(() => signal.aborted || show()));

  on(form, 'submit', (event) => {
    event.preventDefault();
    const plan = order();
    if (problemWith(game, plan)) return;
    find('.action').focus({ preventScroll: true }); // out of the boxes, so they show the next order
    draft = fresh(draft.side);
    onPlace(plan);
  });

  return { show, choose };
}

const toStep = (cents) => Math.round(cents / TICK) * TICK;
const roundTo = (cents) => Math.round(cents / ROUND) * ROUND;

// What someone typed, in whole steps of 5 cents, or null if it isn't a number
export function readPrice(text) {
  const clean = text.replace(/[$,\s]/g, '').replace('\u2212', '-');
  return clean === '' || clean === '-' || !Number.isFinite(Number(clean)) ? null : toStep(Number(clean) * 100);
}
