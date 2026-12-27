// The About section: what this is, who it helps, how the market works, and its limits.
// It's words, plus a few numbers read from the data so they can't go out of date.

import { dayOf, formatDay, loadBot, loadIndex, loadMatches } from '../js/data.js';
import { loadNow } from '../js/now.js';
import { STAR } from '../js/polaris.js';
import { formatPrice, GAP_AT_REST, keepWhole, STORM_PRICE, TYPICAL_PRICE } from '../js/scale.js';
import { describeExtremes, describeMatches, describeRealTime } from './words.js';

const PAGE = /* html */ `
  <h1>About this site</h1>
  <p class="lede">
    Texas Grid Cosmos follows the price of electricity in Texas, hour by hour. A bot called Polaris
    predicts tomorrow's prices, every miss is on show, and you can try to beat it.
  </p>

  <section>
    <h2>Who it helps</h2>
    <div>
      <p>
        Anyone who has wondered why the price of power jumps. Students who want to see a forecast tested
        fairly. People who run big machines on hourly prices and can choose their hours.
      </p>
      <p>
        <strong>Most homes don't pay these prices.</strong> On a fixed-rate plan, electricity costs the
        same at any time of day.
      </p>
    </div>
  </section>

  <section>
    <h2>How the market works</h2>
    <ol>
      <li>
        By 10&nbsp;AM each morning, companies tell ERCOT, which runs most of the Texas grid, how much power
        they want to sell or buy in each hour of the next day, and at what price.
      </li>
      <li>
        ERCOT matches them in one auction, and by about 1:30&nbsp;PM it posts a price for every hour of that
        day.
      </li>
      <li>
        <div>
          On the day itself, a second market sets a new price every 15 minutes, for the power people really
          use. <span class="real-time"></span>
        </div>
      </li>
      <li>
        Prices climb when cheap power runs short, as on freezing mornings and hot, still evenings, and
        they can fall below zero when there's more wind and sun than anyone needs.
      </li>
      <li>
        Each of the 8 zones gets its own price, because power lines can only carry so much from where
        power is cheap to where it's needed.
      </li>
    </ol>
  </section>

  <section>
    <h2>${STAR}How Polaris predicts</h2>
    <div>
      <p>
        It adds up recent prices, weather forecasts and the calendar, each with a weight it learned from
        the past two years. It only ever uses what was known by 10&nbsp;AM the day before.
      </p>
      <p>
        A replay is made later, under that same rule. A live forecast is written down before 10&nbsp;AM and
        never changed. A day without one by then is missed, and it's never filled in later. The two are always
        labeled, and their scores are kept apart.
      </p>
      <p>
        To check its record, <a href="data/polaris.csv" download="polaris-forecasts.csv">download every forecast next to
        its real price</a>.
        <span class="on-github" hidden>
          On GitHub, there's <a class="code">the code behind all of this</a> and
          <a class="history">every change to the live record</a>.
        </span>
      </p>
    </div>
  </section>

  <section>
    <h2>Reading the sky and the map</h2>
    <div>
      <p class="sky-words"></p>
      <p>
        Each bright star stands at one city but speaks for a whole zone. The more power costs there, the
        higher and warmer the star. Below zero, it sinks under the glass.
      </p>
      <p>On the home page, lines join the zones whose prices match most often. <span class="matches"></span></p>
      <p>
        A green arc marks a gap of ${formatPrice(GAP_AT_REST, true)} or more between two zones' prices. It
        isn't a power line. The small stars in the background are decoration.
      </p>
      <p>
        The land shows the weather forecast Polaris was given two days ahead. By day, sunshine lights up the
        county lines. Fine streaks drift with the wind 80 meters up, about as high as a wind turbine's hub.
      </p>
    </div>
  </section>

  <section>
    <h2>Limits</h2>
    <ul>
      <li class="misses" hidden></li>
      <li>
        The map and the forecasts use the auction's day-ahead prices. Both games pay out on real-time prices, which
        are set on the day itself.
      </li>
      <li>Polaris's weather forecasts cover just 11 places, a rough stand-in for a state this big.</li>
      <li>The games use play money and days that are over. Nothing here is advice about real money.</li>
      <li>
        This isn't a safety tool, and ERCOT doesn't run, check or endorse it. For real grid alerts, follow
        <a href="https://www.ercot.com">ERCOT</a>.
      </li>
    </ul>
  </section>

  <section>
    <h2>Where it comes from</h2>
    <ul>
      <li>
        Prices, and the Planner's forecast of wind, sun and demand:
        <a href="https://www.ercot.com">ERCOT</a>, through
        <a href="https://github.com/gridstatus/gridstatus">gridstatus</a>.
        <span class="newest"></span>
      </li>
      <li>
        Weather forecasts: <a href="https://open-meteo.com">Open-Meteo</a>, under
        <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>, converted to Texas time.
      </li>
      <li>
        The Desk's real demand, wind and solar power:
        <a href="https://www.eia.gov/electricity/gridmonitor/">U.S. Energy Information Administration</a>.
      </li>
      <li>
        Why West Texas costs more after dark:
        <a href="https://modoenergy.com/research/en/ercot-power-prices-2024-energy-arbitrage-ancillary-services-hub-load-zone-west-north-south-houston-panhandle">Modo Energy's study of 2024 prices</a>
        and the state's
        <a href="https://interchange.puc.texas.gov/Documents/34677_24_1525404.PDF">2024 market report</a>.
      </li>
      <li>
        Map lines:
        <a href="https://www.census.gov/geographies/mapping-files/time-series/geo/cartographic-boundary.html">US Census Bureau</a>.
      </li>
      <li>
        The Desk's chart: <a href="https://github.com/tradingview/lightweight-charts">TradingView Lightweight Charts™</a>.
        Copyright © 2025 <a href="https://www.tradingview.com/">TradingView, Inc.</a>
      </li>
      <li>
        Drawn with <a href="https://threejs.org">Three.js</a> and set in
        <a href="https://github.com/RedHatOfficial/Overpass">Overpass</a> and
        <a href="https://github.com/impallari/Libre-Caslon-Display">Libre Caslon Display</a>.
      </li>
    </ul>
  </section>
`;

let visit = null; // set while the page is on screen

export async function mount(root) {
  visit = new AbortController();
  const { signal } = visit;
  root.className = 'page about';
  root.innerHTML = PAGE;

  const sky = (rest = '') =>
    `The sky's color follows the average price of the 8 zones. It's emerald at ${formatPrice(TYPICAL_PRICE, true)} ` +
    `or less, which is typical, and fully crimson at ${formatPrice(STORM_PRICE, true)} or more.${rest}`;
  // The page reads fine without these, so a file that won't load only leaves out its number.
  const attempt = (part) => part.catch((error) => signal.aborted || console.error(error));

  async function showSkyWords() {
    const words = root.querySelector('.sky-words');
    words.textContent = sky();
    const { average, current } = await loadNow();
    if (current && !signal.aborted) words.textContent = keepWhole(sky(` Right now it's ${formatPrice(average)}.`));
  }
  window.addEventListener('newhour', () => attempt(showSkyWords()), { signal });

  await Promise.all([
    attempt(showSkyWords()),
    attempt(loadBot().then(({ test, repo }) => {
      const line = root.querySelector('.misses');
      line.textContent = describeExtremes(test);
      line.hidden = false;
      root.querySelector('.real-time').textContent = describeRealTime(test.real_time);
      if (!repo) return; // files made on somebody's own computer have no GitHub page
      root.querySelector('.code').href = repo;
      root.querySelector('.history').href = `${repo}/commits/main/live_log.csv`;
      root.querySelector('.on-github').hidden = false;
    })),
    attempt(Promise.all([loadIndex(), loadMatches()]).then(([{ zones }, matches]) => {
      root.querySelector('.matches').textContent = describeMatches(zones, matches);
    })),
    attempt(loadIndex().then(({ lastHour }) => {
      root.querySelector('.newest').textContent =
        `Prices run through ${formatDay(dayOf(lastHour), { month: 'long', day: 'numeric', year: 'numeric' })}.`;
    })),
  ]);
}

export function unmount() {
  visit.abort();
}
