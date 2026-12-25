// Your saved rules, and a race between any two rules on the same days and rivals.

import { RIVALS } from '../market/rules.js';
import { compare, sumUp } from '../market/year.js';
import { createRaceChart } from './charts.js';
import { sameRule } from './practice.js';
import { deleteRule, LONGEST, MOST, savedRules, saveRule } from './saved.js';
import { partOf, showChoice } from './sentence.js';
import { colorOf, describeRace, nameFor, shortRule, signed } from './words.js';

const PANEL = /* html */ `
  <h2 class="title">Race two rules</h2>
  <div class="saving">
    <form>
      <label class="field"><span>Name the rule above</span><input name="name" maxlength="${LONGEST}" autocomplete="off"></label>
      <button class="quiet">Save it</button>
    </form>
    <p class="said small" role="status"></p>
    <ul></ul>
  </div>
  <div class="racing">
    <p class="line-up">
      Race ${partOf('first', 'Race')} against ${partOf('second', 'Against', '.')}
      <button class="go quiet" type="button">Start</button>
    </p>
    <p class="small">Each one takes your seat for the same year of games, against the same three rivals.</p>
    <div class="track" hidden></div>
    <div class="finish" hidden>
      <h3></h3>
      <p></p>
      <table>
        <thead><tr><th scope="col">Rule</th><th scope="col">Average</th><th scope="col">Worst day</th><th scope="col">Total</th></tr></thead>
        <tbody></tbody>
      </table>
    </div>
    <p class="winner spoken" role="status"></p>
  </div>
`;

const NOW = 'now'; // the rule on the page

// year is from practice.js. onUse(rule, name) puts a saved rule on the page.
export function createRacePanel(section, { year, onUse, signal }) {
  section.innerHTML = PANEL;
  const find = (selector) => section.querySelector(selector);
  const on = (target, event, action) => target.addEventListener(event, action, { signal });
  const [first, second] = [find('[name=first]'), find('[name=second]')];
  const name = find('[name=name]');
  const chart = createRaceChart(find('.track'), signal);
  let rule = null; // the one on the page
  let raced = false; // whether a race is showing

  // --- Saved rules ---

  // What you did, and a way to undo it if there is one
  function say(text, undo) {
    find('.said').replaceChildren(text);
    if (undo) find('.said').append(' ', makeButton('Undo', undo));
  }

  function makeButton(text, act, spoken = text) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'quiet';
    button.textContent = text;
    button.ariaLabel = spoken;
    button.addEventListener('click', act, { signal });
    return button;
  }

  function listRules() {
    find('ul').replaceChildren(...savedRules().map((one) => {
      const item = document.createElement('li');
      const [title, about] = [document.createElement('strong'), document.createElement('span')];
      title.textContent = one.name; // someone typed it, so it only ever goes in as text
      about.className = 'small';
      about.textContent = shortRule(one.rule);
      item.append(title, about, makeButton('Use', () => onUse(one.rule, one.name), `Use ${one.name}`), makeButton('Delete', () => remove(one), `Delete ${one.name}`));
      return item;
    }));
    listRacers();
  }

  function remove({ name: gone, rule: its }) {
    deleteRule(gone);
    listRules();
    say(`Deleted ${gone}.`, () => {
      saveRule(gone, its);
      listRules();
      say(`${gone} is back.`);
      name.focus();
    });
    find('.said button').focus(); // the pressed button is gone
  }

  on(find('form'), 'submit', (event) => {
    event.preventDefault();
    const problem = saveRule(name.value || name.placeholder, rule);
    if (!problem) name.value = '';
    listRules();
    say(problem || `Saved ${savedRules().at(-1).name}. This browser keeps up to ${MOST}.`);
  });

  // --- The race ---

  const racers = () => [
    { value: NOW, name: 'the rule above', rule },
    ...savedRules().map((one) => ({ value: `saved ${one.name}`, ...one })),
    ...Object.entries(RIVALS).map(([id, rival]) => ({ value: `rival ${id}`, name: `${rival.name}'s rule`, rule: rival.rule })),
  ];
  const chosen = (select) => racers().find(({ value }) => value === select.value);

  // Fill both lists, keeping what was chosen if it still exists.
  function listRacers() {
    const all = racers();
    [first, second].forEach((select, i) => {
      const was = select.value;
      select.replaceChildren(...all.map(({ value, name: title }) => new Option(title, value)));
      const saved = all.find(({ value }) => value.startsWith('saved'));
      select.value = all.some(({ value }) => value === was) ? was : i === 0 ? NOW : (saved ?? all[1]).value;
      showChoice(select);
    });
  }

  // Work out the race. If it runs, the result waits until both have crossed the line.
  async function race(runs) {
    raced = true;
    const pair = [chosen(first), chosen(second)];
    const profits = await Promise.all(pair.map((one) => year.profitsOf(one.rule)));
    if (signal.aborted) return;
    const names = pair.map((one) => (one.value === NOW ? 'Your rule' : one.name));
    const { headline, detail } = describeRace(...names, compare(...profits));
    find('.track').hidden = false;
    writeFinish(names, profits, headline, detail);
    if (!runs) {
      chart.show(year.days, profits);
      return;
    }
    find('.finish').hidden = true;
    find('.winner').textContent = '';
    chart.run(year.days, profits, () => {
      find('.finish').hidden = false;
      find('.winner').textContent = `${headline}. ${detail}`;
    });
  }

  function writeFinish(names, profits, headline, detail) {
    find('.finish h3').textContent = headline;
    find('.finish p').textContent = detail;
    find('.finish tbody').replaceChildren(...profits.map((its, i) => {
      const { average, worst, games } = sumUp(its);
      const row = document.createElement('tr');
      const title = document.createElement('th');
      title.scope = 'row';
      title.className = i ? 'second' : 'first';
      title.textContent = names[i];
      row.append(title);
      for (const cents of [average, worst, average * games]) {
        const cell = row.insertCell();
        cell.textContent = signed(cents);
        cell.className = colorOf(cents);
      }
      return row;
    }));
  }

  on(find('.go'), 'click', () => race(true));
  on(find('.line-up'), 'input', ({ target }) => {
    showChoice(target);
    if (raced) race(true);
  });

  listRules();
  return {
    // The rule on the page has settled.
    show(newRule) {
      rule = newRule;
      const same = savedRules().find((one) => sameRule(one.rule, rule));
      name.placeholder = same ? same.name : nameFor(rule);
      if (raced && [first.value, second.value].includes(NOW)) race(false);
    },
  };
}
