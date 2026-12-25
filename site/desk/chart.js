// Draws the Desk's chart: candles, volume, the clock, your order lines, and your trades once
// the day is over. TradingView's Lightweight Charts paints the candles. It's loaded here and
// nowhere else, so no other page has to wait for it.
//
// The whole day is the frame, from midnight to midnight, and the hours still to come are
// empty. Small candles and phones show fewer hours, and keep room for the tags after the newest
// price. The chart only ever gets the minutes that are over, so it couldn't draw a later price.
//
// candles.js does the arithmetic, and lines.js looks after the tags on the order lines.

import { whenLeaving, watchSize } from '../js/leaving.js';
import { formatPrice } from '../js/scale.js';
import { ARROW, candleAt, candlesOf, clockAt, countOf, libraryTime, placeWords, pricesToShow, spanOf, timeLabels, usualView } from './candles.js';
import { makeLines } from './lines.js';

const NARROW = 500; // pixels. A narrower chart is on a phone, with fewer hours and words.
const TAGS = { wide: 260, narrow: 130 }; // pixels to keep empty after the newest price, so no tag covers a candle
const LETTERS = 14; // pixels, the smallest text on this site
const TOP = 24; // pixels above the highest price, where the midnight label goes
const VOLUME = 0.15; // the volume bars' share of the height
const LOGO = 20; // pixels above the bars for their name. The library's credit is on the bars.
const AROUND = 28; // pixels more above and below the prices, for the arrow and the words of a trade there
const FEWEST = 12; // candles in view when you zoom all the way in
const MOVED = 0.75; // candles. A smaller change is a shaky press, not a move.

const BOX = /* html */ `
  <p class="reading"></p>
  <div class="plot" tabindex="-1">
    <div class="drawing"></div>
    <div class="over">
      <div class="tags"></div>
      <button class="quiet back" type="button" hidden>Back to now</button>
    </div>
    <p class="spoken" id="desk-chart-keys">The up and down keys move it 5 cents, or 50 with Shift. Enter sets it, and Escape puts it back.</p>
  </div>
`;

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// Fills root with a chart, and takes everything away again when the signal goes off. Prices are
// cents, and usual is the day's usual price. It gives null if you left while the library was loading.
//
//   draw(prices, volumes)  everything again
//   step(prices, volumes)  only what's new since the last time
//   setSize(5, 15 or 60)   minutes in a candle
//   lines(list)            { id, kind, side, price, text, amount, movable, cancelable } for each order line
//   marks(list)            { minute, side, price, text } for each of your trades
//   showAll()              the whole day, whatever the size of the candles
export async function makeChart(root, { signal, clock, minutes, usual = 0, decimals = 2, onDrag, onCancel }) {
  const [library] = await Promise.all([
    import('../vendor/lightweight-charts/lightweight-charts.js'),
    document.fonts.load(`${LETTERS}px Overpass`).catch(() => {}), // another letter will do
  ]);
  if (signal.aborted) return null;

  root.classList.add('desk-chart');
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', "Price chart with simulated volume. At midnight, every contract pays the day's average.");
  root.innerHTML = BOX;
  const find = (selector) => root.querySelector(selector);
  const on = (target, event, action, options = {}) => target.addEventListener(event, action, { signal, ...options });
  const back = find('.back');
  const color = readColors(root);
  const price = (cents) => formatPrice(cents / 100, decimals === 0);
  const narrow = () => root.clientWidth < NARROW;

  let prices = [];
  let volumes = [];
  let size = 15; // minutes in a candle
  let drawn = 0; // how many candles the library has
  let trades = [];

  // --- What it looks like ---

  // Times get to the library as a made-up day in 1970, and every label is written here instead.
  let timeOf = []; // the library's time for each place on the axis
  let minuteOf = new Map(); // and from there back to our minutes
  function clockText(time) {
    const minute = minuteOf.get(time) ?? 0;
    return minute > minutes ? '' : clockAt(minute, clock);
  }

  const pointer = { color: color.muted, width: 1, style: library.LineStyle.Dotted, labelBackgroundColor: color.raised };
  const chart = library.createChart(find('.drawing'), {
    layout: { background: { type: library.ColorType.Solid, color: 'transparent' }, textColor: color.text, fontSize: LETTERS, fontFamily: color.font, attributionLogo: true },
    grid: { vertLines: { visible: false }, horzLines: { color: color.faint } },
    localization: { timeFormatter: clockText },
    crosshair: { mode: library.CrosshairMode.Normal, vertLine: pointer, horzLine: pointer },
    rightPriceScale: { borderVisible: false, entireTextOnly: true, minimumWidth: 62 },
    timeScale: {
      borderColor: color.hairline, fixLeftEdge: true, fixRightEdge: true, lockVisibleTimeRangeOnResize: true, shiftVisibleRangeOnNewBar: false,
      tickMarkFormatter: () => '', // it would cut a time in half at the edge, so writeTimes() does this
    },
    // A finger may pan and pinch. Up and down it scrolls the page, and so does the wheel.
    handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    handleScale: { mouseWheel: false, pinch: true, axisPressedMouseMove: { time: true, price: !matchMedia('(pointer: coarse)').matches }, axisDoubleClickReset: { time: false, price: true } },
    kineticScroll: { touch: !calm(), mouse: false },
    trackingMode: { exitMode: library.TrackingModeExitMode.OnTouchEnd }, // a long press is only a peek
  });
  const timeScale = chart.timeScale();
  const priceScale = chart.priceScale('right');

  // A hidden line with a point at every place of the day keeps the hours to come on the axis.
  const quiet = { lastValueVisible: false, priceLineVisible: false };
  const frame = chart.addSeries(library.LineSeries, { ...quiet, visible: false, priceScaleId: 'frame' });
  const bars = chart.addSeries(library.HistogramSeries, { ...quiet, priceScaleId: 'volume', color: color.volume });
  chart.priceScale('volume').applyOptions({ scaleMargins: { top: 1 - VOLUME, bottom: 0 } });
  // Rising candles are filled and falling ones are hollow, so nobody has to rely on the color.
  const candles = chart.addSeries(library.CandlestickSeries, {
    ...quiet, upColor: color.filled, borderUpColor: color.up, wickUpColor: color.up,
    downColor: 'transparent', borderDownColor: color.down, wickDownColor: color.down,
    priceFormat: { type: 'custom', minMove: 1, formatter: price }, autoscaleInfoProvider: axisPrices,
  });

  // The newest price, with its label on the axis. The library's own label shows the last candle in
  // view instead, which is an old price once you've moved the chart.
  let newest = null;
  function showNewest() {
    const now = prices.at(-1);
    if (newest) newest.applyOptions({ price: now });
    else newest = candles.createPriceLine({ price: now, color: color.text, lineWidth: 1, lineStyle: library.LineStyle.Dotted, axisLabelVisible: true, title: '' });
  }

  // --- Prices ---

  const candle = (i) => candleAt(i, prices, volumes, size);
  const timeAt = ({ minute }) => timeOf[Math.floor(minute / size)];
  const toCandle = (one) => ({ time: timeAt(one), open: one.open, high: one.high, low: one.low, close: one.close });
  const toBar = (one) => ({ time: timeAt(one), value: one.volume });

  // Every place there is: the day, midnight, and sometimes a few more for the tags
  function layOutDay() {
    const last = Math.ceil(viewAt(minutes).to);
    const places = Array.from({ length: last + 1 }, (_, i) => i * size);
    timeOf = places.map((minute) => libraryTime(minute, clock));
    minuteOf = new Map(places.map((minute, i) => [timeOf[i], minute]));
    frame.setData(timeOf.map((time) => ({ time, value: 0 })));
    lines.refit();
  }

  function take(newPrices, newVolumes) {
    [prices, volumes] = [newPrices, newVolumes];
    whole ||= prices.length > minutes; // the day is over. It stays whole while you watch your trades again.
  }

  function draw(newPrices, newVolumes) {
    take(newPrices, newVolumes);
    const all = candlesOf(prices, volumes, size);
    drawn = all.length;
    candles.setData(all.map(toCandle));
    bars.setData(all.map(toBar));
    if (prices.length) showNewest();
    follow();
  }

  // At 20x one step can hold a few minutes, so this redraws every candle since the last one.
  function step(newPrices, newVolumes) {
    take(newPrices, newVolumes);
    const count = countOf(prices, size);
    if (count < drawn) {
      draw(prices, volumes); // time went back, so start over
      return;
    }
    for (let i = Math.max(0, drawn - 1); i < count; i++) {
      const next = candle(i);
      candles.update(toCandle(next));
      bars.update(toBar(next));
    }
    drawn = count;
    showNewest();
    follow();
  }

  function setSize(next) {
    if (next === size) return;
    size = next;
    candles.setData([]);
    bars.setData([]);
    layOutDay();
    pointed = null;
    asked = null;
    setMoved(false);
    draw(prices, volumes);
  }

  // --- Which prices it shows ---

  let shown = null; // { low, high }, in cents

  // The library asks this whenever the candles in view change. While you pull at a line, the
  // axis holds still under your pointer.
  function axisPrices(original) {
    const needed = original()?.priceRange;
    if (needed && !(shown && lines.pulling())) shown = pricesToShow(shown, { low: needed.minValue, high: needed.maxValue }, lines.prices(), usual);
    if (!shown) return null;
    const margins = trades.length ? { above: AROUND, below: AROUND } : undefined;
    return { priceRange: { minValue: shown.low, maxValue: shown.high }, margins };
  }

  // --- Which hours it shows ---

  let whole = false; // the whole day, because it's over or because the page asked for it
  let moved = false; // you moved it yourself, so it stays where you put it
  let asked = null; // the first and last place this file asked for

  function viewAt(minute) {
    const room = Math.min(0.6, TAGS[narrow() ? 'narrow' : 'wide'] / (timeScale.width() || 1)); // a share of the width
    return usualView({ size, minute, minutes, narrow: narrow(), room });
  }

  function setMoved(next) {
    moved = next;
    back.hidden = !moved;
    back.textContent = whole ? 'Show the whole day' : 'Back to now';
  }

  function show(range) {
    if (asked && asked.from === range.from && asked.to === range.to) return;
    asked = range;
    timeScale.setVisibleLogicalRange(range);
  }

  // Keep the newest candle in view. It glides a little with every minute, or moves one candle at
  // a time for people who asked for less movement.
  function follow() {
    if (moved) return;
    const minute = calm() ? drawn * size : Math.max(0, prices.length - 1);
    show(whole ? { from: 0, to: minutes / size } : viewAt(minute));
  }

  on(back, 'click', () => {
    find('.plot').focus({ preventScroll: true }); // the button is about to go
    setMoved(false);
    asked = null;
    priceScale.setAutoScale(true);
    lines.refit();
    follow();
  });

  // Did you move it, or did this file? If it was you, a finger or a mouse button was down.
  let pressed = false;
  let pinched = false; // a second finger came down
  on(find('.drawing'), 'pointerdown', ({ isPrimary }) => {
    pressed = true;
    pinched = !isPrimary;
  }, { capture: true });
  timeScale.subscribeVisibleLogicalRangeChange((range) => {
    if (!pressed || !range || !asked) return;
    const by = Math.max(Math.abs(range.from - asked.from), Math.abs(range.to - asked.to));
    if (by >= MOVED) setMoved(true);
  });
  for (const event of ['pointerup', 'pointercancel']) {
    on(window, event, () => {
      if (!pressed) return;
      pressed = false;
      if (!priceScale.options().autoScale) setMoved(true); // you pulled at the price axis
      asked = null; // a shaky press may have moved it by a pixel or two
      follow();
    });
  }

  // The wheel belongs to the page. With Ctrl, or two fingers on a trackpad, it zooms in here,
  // and sideways it pans.
  on(find('.drawing'), 'wheel', (event) => {
    const range = timeScale.getVisibleLogicalRange();
    const zoom = event.ctrlKey || event.metaKey;
    if (!range || (!zoom && Math.abs(event.deltaX) <= Math.abs(event.deltaY))) return;
    const most = timeOf.length;
    const wide = range.to - range.from + 1;
    const share = (pixels) => pixels / timeScale.width();
    const next = zoom ? Math.min(most, Math.max(FEWEST, wide * Math.exp(Math.max(-0.2, Math.min(0.2, event.deltaY / 100))))) : wide;
    const over = share(event.clientX - find('.drawing').getBoundingClientRect().left); // what's under the pointer stays there
    const wanted = range.from + (zoom ? over * (wide - next) : share(event.deltaX) * wide);
    const from = Math.max(0, Math.min(most - next, wanted));
    if (zoom || Math.abs(from - range.from) > 0.01) event.preventDefault();
    if (Math.abs(from - range.from) + Math.abs(next - wide) < 0.01) return;
    setMoved(true);
    show({ from, to: from + next - 1 });
  }, { passive: false });

  // --- The candle you're pointing at ---

  let pointed = null; // its place, or null for the newest one
  let told = ''; // what the line says instead, while you move a tag by keyboard
  let written = '';

  function showReading() {
    const text = told || (drawn ? readingOf(pointed !== null && pointed < drawn ? pointed : drawn - 1) : '');
    if (text !== written) find('.reading').innerHTML = text;
    written = text;
  }

  function readingOf(place) {
    const { open, high, low, close, volume } = candle(place);
    const [from, to] = [place * size, (place + 1) * size];
    const end = [prices.length - 1 < to ? 'now' : 'closed', price(close)];
    const parts = narrow()
      ? [['', clockAt(from, clock)], ['low', price(low)], ['high', price(high)], end]
      : [['', spanOf(from, to, clock)], ['opened', price(open)], ['highest', price(high)], ['lowest', price(low)], end, ['volume', volume]];
    return parts.map(([name, value]) => `<span>${name} <b>${value}</b></span>`).join('');
  }

  chart.subscribeCrosshairMove(({ logical, point }) => {
    pointed = point && logical !== undefined && logical < drawn ? logical : null;
    showReading();
  });

  // A finger can't hover, so a tap points at a candle. Tapping it again, or anything else on the
  // page, lets go of it.
  let tapped = null;
  function tap(place) {
    tapped = place;
    pointed = place;
    if (place === null) chart.clearCrosshairPosition();
    else chart.setCrosshairPosition(candle(place).close, timeOf[place], candles);
    showReading();
  }
  chart.subscribeClick(({ logical }) => {
    if (pinched || matchMedia('(hover: hover)').matches) return;
    tap(logical === undefined || logical >= drawn || logical === tapped ? null : logical);
  });
  on(window, 'pointerdown', ({ target }) => tapped !== null && !find('.drawing').contains(target) && tap(null));

  // --- Lines, tags and trades ---

  let redraw = () => {};
  const lines = makeLines(find('.tags'), {
    signal, color, price, onDrag, onCancel,
    yOf: (cents) => candles.priceToCoordinate(cents) ?? 0,
    priceAt: (y) => candles.coordinateToPrice(y) ?? 0,
    priceNow: () => prices.at(-1),
    redraw: () => redraw(),
    tell(words) {
      told = words;
      showReading();
    },
  });

  const across = (place) => timeScale.logicalToCoordinate(place) ?? 0; // pixels
  const candleWide = () => across(1) - across(0);

  // The library calls this whenever it paints, after it has settled which prices fit. So the
  // lines, their tags, your trades and the line of words always go together with the candles.
  function paint(pen, { width, height }) {
    const barsTop = height * (1 - VOLUME);
    fitOver(width, height);
    showReading();
    write(pen, 'Simulated volume', { x: 10, y: barsTop - LOGO / 2 });
    const late = drawMidnight(pen, { width, height });
    drawTrades(pen, { width, top: TOP, bottom: barsTop - LOGO });
    lines.draw(pen, {
      width, height, top: late ? TOP : 4, bottomLeft: barsTop - LOGO, bottomRight: height - (moved ? 44 : 4),
      // On a phone there's always room on the right, unless you moved the chart. Then they stay there too.
      free: narrow() || !drawn ? width : width - across(drawn - 1) - candleWide() / 2,
    });
  }

  // A thin line where the day ends, if it's in view
  function drawMidnight(pen, { width, height }) {
    const x = Math.round(across(minutes / size));
    if (x >= width) return false;
    pen.fillStyle = color.hairline;
    pen.fillRect(x, 0, 1, height);
    const words = 'Midnight: pays the average';
    write(pen, x > wideOf(pen, words) + 12 ? words : 'Pays the average', { x: x - 8, y: TOP / 2, align: 'right' });
    return true;
  }

  // The times under the chart
  function writeTimes(pen, { width, height }) {
    const labels = timeLabels({ clock, width, xOf: (minute) => across(minute / size), wideOf: (text) => wideOf(pen, text) });
    for (const { text, x } of labels) write(pen, text, { x, y: height / 2, align: 'center', fill: color.text });
  }

  let over = {};
  function fitOver(width, height) {
    if (over.width === width && over.height === height) return;
    over = { width, height };
    Object.assign(find('.over').style, { width: `${width}px`, height: `${height}px` });
  }

  function wideOf(pen, text) {
    pen.font = `${LETTERS}px ${color.font}`;
    return pen.measureText(text).width;
  }

  function write(pen, text, { x, y, align = 'left', fill = color.muted, halo = 2 }) {
    pen.font = `${LETTERS}px ${color.font}`;
    pen.textAlign = align;
    pen.textBaseline = 'middle';
    pen.lineJoin = 'round';
    pen.lineWidth = 2 * halo;
    pen.strokeStyle = color.void; // its own darkness, so a candle can pass behind it
    pen.strokeText(text, x, y);
    pen.fillStyle = fill;
    pen.fillText(text, x, y);
  }

  function drawTrades(pen, inside) {
    if (!trades.length) return;
    const y = (cents) => candles.priceToCoordinate(cents) ?? 0;
    const half = candleWide() / 2;
    const boxes = Array.from({ length: drawn }, (_, i) => {
      const { high, low } = candle(i);
      return { left: across(i) - half, right: across(i) + half, top: y(high), bottom: y(low) };
    });
    const spots = trades.map(({ minute, side, price: at, text }) => ({
      x: across(Math.max(0, Math.ceil(minute / size) - 1)), y: y(at), buy: side === 'buy', wide: wideOf(pen, text) + 6,
    }));
    placeWords(spots, { ...inside, candles: boxes }).forEach((words, i) => {
      if (!words) return;
      tie(pen, spots[i], words.away);
      write(pen, trades[i].text, { ...words, align: 'center', fill: color.starlight, halo: words.free ? 2 : 4 });
    });
    spots.forEach((spot) => drawArrow(pen, spot));
  }

  // A thin line from an arrow to its words, if they had to go further away
  function tie(pen, { x, y, buy }, away) {
    const start = y + (buy ? 1 : -1) * (ARROW.away + ARROW.tall);
    pen.fillStyle = color.muted;
    pen.fillRect(Math.round(x), start, 1, buy ? away : -away);
  }

  function drawArrow(pen, { x, y, buy }) {
    const way = buy ? 1 : -1;
    const tip = y + way * ARROW.away;
    pen.beginPath();
    pen.moveTo(x, tip);
    pen.lineTo(x - ARROW.wide / 2, tip + way * ARROW.tall);
    pen.lineTo(x + ARROW.wide / 2, tip + way * ARROW.tall);
    pen.closePath();
    pen.strokeStyle = color.void;
    pen.lineWidth = 3;
    pen.stroke();
    pen.fillStyle = buy ? color.up : color.down;
    pen.fill();
  }

  const drawnBy = (action) => [{ renderer: () => ({ draw: (target) => target.useMediaCoordinateSpace(({ context, mediaSize }) => action(context, mediaSize)) }) }];
  const [inside, under] = [drawnBy(paint), drawnBy(writeTimes)];
  candles.attachPrimitive({
    attached: ({ requestUpdate }) => (redraw = requestUpdate),
    paneViews: () => inside,
    timeAxisPaneViews: () => under,
  });

  // --- Its size, and leaving ---

  watchSize(find('.plot'), () => {
    const { clientWidth, clientHeight } = find('.plot');
    if (!clientWidth || !clientHeight) return;
    root.toggleAttribute('data-narrow', narrow());
    priceScale.applyOptions({ scaleMargins: { top: TOP / clientHeight, bottom: VOLUME + LOGO / clientHeight } });
    chart.resize(clientWidth, clientHeight);
    layOutDay();
    asked = null;
    follow();
  }, signal);

  whenLeaving(signal, () => {
    chart.remove();
    root.replaceChildren();
    root.classList.remove('desk-chart');
    for (const name of ['role', 'aria-label', 'data-narrow']) root.removeAttribute(name);
  });

  layOutDay();

  return {
    draw,
    step,
    setSize,
    lines: lines.set,
    marks(list) {
      trades = list;
      redraw();
    },
    showAll() {
      whole = true;
      setMoved(false);
      follow();
    },
  };
}

// The site's own colors, so tokens.css stays the one place to change them
function readColors(element) {
  const style = getComputedStyle(element);
  const read = (name) => style.getPropertyValue(name).trim();
  return {
    font: style.fontFamily,
    ...Object.fromEntries(['void', 'raised', 'starlight', 'text', 'muted', 'hairline'].map((name) => [name, read(`--${name}`)])),
    up: read('--emerald-light'), filled: read('--emerald'), down: read('--crimson-light'),
    // Two more digits after a color make it see-through: 0d is 5% solid, and 59 is 35%.
    faint: `${read('--starlight')}0d`, volume: `${read('--muted')}59`,
  };
}
