// What sits behind "More": how every game ended, what the words mean, and who the rivals are.

import { RIVALS } from '../market/rules.js';
import { TABLE } from '../market/year.js';
import { drawEndings } from './charts.js';
import { describeGap, describeLean, longDate, signed } from './words.js';

const PANEL = /* html */ `
  <summary>More</summary>
  <div class="behind">
    <div>
      <h2>How every game ended</h2>
      <p class="middle"></p>
      <ol class="endings"></ol>
      <p class="scale small" aria-hidden="true"><span>Lost over $100</span><span>$0</span><span>Made over $100</span></p>
      <p class="small">Every dot is one game, and each column covers $20. The two end columns hold everything further out.</p>
      <h2>Your three rivals</h2>
      <ul class="rivals"></ul>
    </div>
    <dl class="meanings">
      <div><dt>A game</dt><dd>One day in one part of Texas. A contract pays that day's average real-time price. Every 3 hours your rule posts a price to buy at and a price to sell at, and so do the rivals.</dd></div>
      <div><dt>Made money</dt><dd>The game ended above $0, even by a cent.</dd></div>
      <div><dt>Gap</dt><dd class="gap"></dd></div>
      <div><dt>Lean</dt><dd>${describeLean}</dd></div>
      <div><dt>Stormy day</dt><dd class="stormy"></dd></div>
      <div><dt>Luck</dt><dd class="luck"></dd></div>
      <div><dt>Practice year</dt><dd class="practice"></dd></div>
      <div><dt>Play money</dt><dd>None of this is real. A rule that does well here wouldn't have to make money in the real market.</dd></div>
    </dl>
  </div>
`;

// onUse(rule, name) puts a rival's rule on the page.
export function createMore(details, { days, isStormy, onUse, signal }) {
  details.innerHTML = PANEL;
  const find = (selector) => details.querySelector(selector);
  let shown = null;

  find('.stormy').textContent =
    `The auction expects at least one hour to cost $100 or more. This year had ${days.filter(isStormy).length} of them.`;
  find('.practice').textContent =
    `${longDate(days[0].day)} to ${longDate(days.at(-1).day)}. Polaris's own settings were chosen on these same days, so ` +
    'it may look a little better here than on new ones.';
  find('.luck').textContent =
    `Another ${days.length} games would give another average. About 19 times in 20, luck moves it by no more than this. ` +
    "It's two standard errors: how much the games differ from one another, divided by the square root of how many there are, times two.";

  find('.rivals').replaceChildren(...TABLE.map((id) => {
    const { name, says, rule } = RIVALS[id];
    const item = document.createElement('li');
    item.innerHTML = '<strong></strong> <span></span> <button class="quiet" type="button">See its rule</button>';
    item.querySelector('strong').textContent = name;
    item.querySelector('span').textContent = says;
    item.querySelector('button').ariaLabel = `See ${name}'s rule`;
    item.querySelector('button').addEventListener('click', () => onUse(rule, name), { signal });
    return item;
  }));

  function fill() {
    if (!details.open || !shown) return;
    const { rule, profits } = shown;
    const inOrder = [...profits].sort((a, b) => a - b);
    const quarter = (share) => signed(inOrder[Math.round(share * (inOrder.length - 1))]);
    find('.middle').textContent = `The middle half of them ended between ${quarter(0.25)} and ${quarter(0.75)}.`;
    find('.gap').textContent = `How far your sell price is above your buy price. ${describeGap(rule.gap)}`;
    drawEndings(find('.endings'), profits);
  }
  details.addEventListener('toggle', fill, { signal });

  return {
    show(rule, profits) {
      shown = { rule, profits };
      fill();
    },
  };
}
