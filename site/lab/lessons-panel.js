// The two lessons on the page. Both are worked out in the background when you ask for them,
// from the practice year only.

import { formatDay } from '../js/data.js';
import { createWinnersChart } from './charts.js';
import { bestOfEachMonth, drawRules, RANDOM_RULES, whyItLoses, winsOftenButLoses } from './lessons.js';
import { EVERY_RULE } from './practice.js';
import { colorOf, describeBest, describeOften, sayRule, signed } from './words.js';

const ALL = EVERY_RULE.length.toLocaleString('en-US');

const PANEL = /* html */ `
  <h2 class="title">Two ways to be fooled</h2>
  <div class="often">
    <div>
      <h3>Winning often</h3>
      <p>Can a rule make money in most of its games and still lose?</p>
      <button class="find quiet" type="button">Find one</button>
    </div>
    <p class="result" role="status"></p>
  </div>
  <div class="best">
    <div>
      <h3>Trying a lot</h3>
      <p>Try ${RANDOM_RULES} random rules on one month and keep the best. How good is it on the rest of the year?</p>
      <button class="find quiet" type="button">Try ${RANDOM_RULES} rules</button>
      <p class="result" role="status"></p>
      <div class="outcome" hidden>
        <table>
          <thead><tr><th scope="col"></th><th scope="col" class="month"></th><th scope="col">Rest of the year</th></tr></thead>
          <tbody>
            <tr><th scope="row">Average profit</th><td></td><td></td></tr>
            <tr><th scope="row">Worst day</th><td></td><td></td></tr>
            <tr><th scope="row">Games</th><td></td><td></td></tr>
          </tbody>
        </table>
        <p class="its-rule small"></p>
      </div>
    </div>
    <div class="outcome" hidden>
      <p class="small">A ring is what a winner averaged in the month that chose it. The dot is the same rule on the rest of the year.</p>
      <div class="winners"></div>
      <p class="typical"></p>
      <p><strong>Keep the best of many, and part of what you kept is luck.</strong> That's why one year here is sealed.</p>
    </div>
  </div>
`;

// year is from practice.js. onOften(rule, text) puts the first lesson's rule on the page, with
// what to see in it.
export function createLessons(section, { year, onOften, signal }) {
  section.innerHTML = PANEL;

  // Run a long job behind its button, which counts along.
  function runs(part, rules, finish) {
    const box = section.querySelector(part);
    const button = box.querySelector('.find');
    const name = button.textContent;
    const total = rules().length.toLocaleString('en-US');
    button.addEventListener('click', async () => {
      if (button.ariaDisabled === 'true') return;
      button.ariaDisabled = 'true'; // it keeps the keyboard's place, unlike a disabled one
      box.querySelector('.result').textContent = '';
      try {
        const count = (done) => (button.textContent = `Tried ${done.toLocaleString('en-US')} of ${total}`);
        count(0);
        const results = await year.playMany(rules(), count, signal);
        if (results) finish(box, button, results);
      } catch (error) {
        if (signal.aborted) return;
        console.error(error);
        box.querySelector('.result').textContent = error.message;
        button.textContent = name;
      } finally {
        button.ariaDisabled = 'false';
      }
    }, { signal });
  }

  runs('.often', () => EVERY_RULE, (box, button, results) => {
    const found = winsOftenButLoses(results);
    button.textContent = 'Show it again';
    if (!found) {
      box.querySelector('.result').textContent = `Not this year. None of the ${ALL} rules did.`;
      return;
    }
    const worstDay = year.days[found.profits.indexOf(found.score.worst)].day;
    const text = describeOften({ ...found, ...whyItLoses(found.profits), worstDay });
    box.querySelector('.result').textContent =
      `${text} Of all ${ALL} rules, it makes money most often among those that lose by more than luck explains.`;
    onOften(found.rule, text);
  });

  runs('.best', drawRules, (box, button, results) => {
    const months = bestOfEachMonth(year.days, results);
    button.hidden = true;
    for (const part of box.querySelectorAll('.outcome')) part.hidden = false;
    box.querySelector('.typical').textContent = describeBest(months);
    const cells = [...box.querySelectorAll('tbody tr')].map((row) => [...row.cells].slice(1));

    // Put one month's winner in the table, and say it in one line for a screen reader.
    function showMonth(i) {
      const { month, rule, there, rest } = months[i];
      const name = formatDay(`2025-${month}-01`, { month: 'long' });
      box.querySelector('.month').textContent = name;
      [there, rest].forEach((score, column) => {
        const [average, worst, games] = cells.map((row) => row[column]);
        average.textContent = signed(score.average);
        average.className = colorOf(score.average);
        worst.textContent = signed(score.worst);
        worst.className = colorOf(score.worst);
        games.textContent = score.games;
      });
      box.querySelector('.its-rule').textContent = `${name}'s winner: ${sayRule(rule)}`;
      return `${name}: ${signed(there.average)} a game in its month, ${signed(rest.average)} on the rest of the year`;
    }

    // Start with the best score of all, the one you'd fall for.
    const start = months.reduce((best, { there }, i) => (there.average > months[best].there.average ? i : best), 0);
    createWinnersChart(box.querySelector('.winners'), { months, start, onPick: showMonth, signal });
  });
}
