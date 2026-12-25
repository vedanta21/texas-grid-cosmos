// The Paper Trader: one simple idea, tested on every day we have. Sell in the auction for
// every hour, and buy it all back in real time.
//
// paper_trader.py worked out what each day made. ledger.js adds the days up, chart.js draws
// the total, and this file shows the numbers and takes the storm out when you ask.

import { loadPaper } from '../js/data.js';
import { onPress } from '../js/press.js';
import { createChart } from './chart.js';
import { missingDays, periods, readDays, shareOf, summarize, takeOut } from './ledger.js';
import {
  colorOf, count, describeLuck, describeShare, explainDay, money, nameDay, nameStorm, signed, signedWhole,
} from './words.js';

const PAGE = /* html */ `
  <div class="intro">
    <h1>Paper Trader</h1>
    <p class="lede">Sell power in the auction, then buy it back in real time.</p>
  </div>

  <figure></figure>
  <div class="do">
    <button class="action" type="button"></button>
    <p class="verdict" role="status"></p>
  </div>

  <dl class="figures">
    <div><dt>total in play money, from 1 megawatt-hour every hour</dt><dd class="total"></dd></div>
    <div><dt class="over"></dt><dd class="average"></dd></div>
    <div><dt class="when"></dt><dd class="worst"></dd></div>
  </dl>

  <p class="lesson">Before you trust a profit, take out its best few days and see what's left.</p>
  <a class="quiet" href="#/play/lab">Back to the Lab</a>
  <p class="small">This is a test on the past with play money. It says nothing about the future.</p>

  <details class="more">
    <summary>More</summary>
    <div class="numbers">
      <table>
        <thead>
          <tr>
            <th scope="col">When</th><th scope="col">Total</th><th scope="col">Average a day<br>± luck</th>
            <th scope="col">Worst drop</th><th scope="col">Worst day</th>
          </tr>
        </thead>
        <tbody></tbody>
      </table>
    </div>
    <dl class="terms">
      <div>
        <dt>Auction and real time</dt>
        <dd>The auction sets a price for every hour the day before. The real-time market then prices the power people really use.</dd>
      </div>
      <div>
        <dt>Energy-only offer</dt>
        <dd>
          Selling in the auction with no power plant behind it. You're paid the auction's price and you owe the real-time
          one, so only the difference changes hands.
        </dd>
      </div>
      <div>
        <dt>What's sold</dt>
        <dd>
          One megawatt-hour, which is one megawatt for one hour, in every hour of every day. Each of the 8 zones gets an
          eighth of it. <span class="missing"></span>
        </dd>
      </div>
      <div><dt>Best and worst day</dt><dd class="both-ends"></dd></div>
      <div><dt>Worst drop</dt><dd>The most the total ever fell, from a high point to a lower one after it.</dd></div>
      <div>
        <dt>Luck</dt>
        <dd>
          How far chance alone could easily move an average: two standard errors. One of them is how much the days differ
          (the standard deviation), divided by the square root of how many days there are.
        </dd>
      </div>
      <div>
        <dt>What this ignores</dt>
        <dd>
          Fees, and collateral, the money a trader must put down in case they can't pay later. A big trader would also move
          the prices.
        </dd>
      </div>
    </dl>
  </details>
`;

let visit = null; // set while this page is on screen
let isOut = false; // whether the storm is taken out. It stays that way if you leave and come back.

export function unmount() {
  visit.abort();
}

export async function mount(root) {
  visit = new AbortController();
  const { signal } = visit;
  root.className = 'page paper';
  const file = await loadPaper();
  if (signal.aborted) return; // you left while the days were loading

  root.innerHTML = PAGE;
  const find = (selector) => root.querySelector(selector);
  const { storm } = file;
  const days = readDays(file);
  const chart = createChart(find('figure'), days, storm, signal);
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');

  function show(glides) {
    const now = summarize(isOut ? takeOut(days, storm) : days);
    chart.show(isOut, glides);
    find('.action').textContent = isOut ? `Put ${nameStorm(storm)} back` : `Take out ${nameStorm(storm)}`;
    find('.verdict').textContent = isOut
      ? `${describeShare(shareOf(days, storm))} ${describeLuck("What's left is", now)}`
      : describeLuck('The average is', now);
    find('.total').textContent = signedWhole(now.total);
    find('.average').textContent = signed(now.average);
    find('.over').textContent = `average a day, over ${count(now.count)}`;
    find('.worst').textContent = signedWhole(now.worst.made);
    find('.worst').className = `worst ${colorOf(now.worst.made)}`;
    find('.when').textContent = `worst day, ${nameDay(now.worst.day)}`;
  }

  onPress(find('.action'), root, () => {
    isOut = !isOut;
    root.classList.add('answered');
    show(!still.matches);
  }, signal);
  root.classList.toggle('answered', isOut); // you've been here before
  show(false);

  // --- Behind More ---

  const rows = find('tbody');
  for (const { name, days: some } of [{ name: 'All days', days }, ...periods(days)]) {
    const without = takeOut(some, storm);
    addRow(rows, name, summarize(some));
    if (without.length < some.length) addRow(rows, 'without the storm', summarize(without));
  }
  const { best, worst } = summarize(days);
  find('.both-ends').textContent = `${explainDay(best)} ${explainDay(worst)}`;
  const missing = missingDays(days);
  find('.missing').textContent = missing
    ? `${count(missing)} lack a price, so they're left out.`
    : 'A day that lacked a price would be left out, but none has.';
}

// The number of days sits under each name, and how far luck could move it under each average.
function addRow(rows, name, { count: days, total, average, luck, drop, worst }) {
  const row = rows.insertRow();
  const fill = (cell, text, below = '') => {
    const small = document.createElement('small');
    small.textContent = below;
    cell.append(text, small);
  };
  const title = document.createElement('th');
  title.scope = 'row';
  row.append(title);
  fill(title, name, count(days));
  fill(row.insertCell(), signedWhole(total));
  fill(row.insertCell(), signed(average), `± ${money(luck)}`);
  fill(row.insertCell(), signedWhole(-drop));
  fill(row.insertCell(), signedWhole(worst.made));
}
