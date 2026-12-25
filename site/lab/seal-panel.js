// The button that opens the sealed year, the one question it asks, and what it says after.

import { loadSealedDays } from '../js/data.js';
import { onPress } from '../js/press.js';
import { sumUp } from '../market/year.js';
import { playDays, sameRule } from './practice.js';
import { firstLook, isFirst, openSeal } from './seal.js';
import { describeGrade } from './words.js';

const PANEL = /* html */ `
  <div class="closed">
    <button class="action" type="button">Open the sealed year</button>
    <p class="problem-here small" role="alert"></p>
  </div>
  <div class="ask" hidden>
    <p>This grades your rule on days it has never seen. Only the first look is clean.</p>
    <button class="action" type="button">Open it</button>
    <button class="no quiet" type="button">Not yet</button>
  </div>
  <p class="grade" tabindex="-1" hidden><strong></strong> <span></span></p>
  <button class="first quiet" type="button" hidden>Go back to my first look</button>
`;

const WHY = 'Keep changing a rule until this year looks good too, and a good score here stops meaning anything.';

// onGrade(score) shows a sealed score beside the practice one, or takes it away with null.
// onUse(rule) puts a rule on the page.
export function createSealPanel(box, { onGrade, onUse, page, signal }) {
  box.innerHTML = PANEL;
  const find = (selector) => box.querySelector(selector);
  const on = (selector, action) => find(selector).addEventListener('click', action, { signal });
  const open = find('.closed .action');
  let rule = null; // the one on the page
  let practice = null; // and its practice score
  let graded = null; // the rule whose grade is showing

  function turnTo(name) {
    for (const part of ['closed', 'ask', 'grade']) find(`.${part}`).hidden = part !== name;
    const first = firstLook();
    find('.first').hidden = name === 'ask' || !first?.rule || isFirst(rule);
  }

  // The rule on the page has settled. Its own first look comes back by itself.
  async function show(newRule, newPractice) {
    [rule, practice] = [newRule, newPractice];
    if (graded && sameRule(graded, rule)) return;
    if (isFirst(rule)) await grade();
    else if (find('.ask').hidden) turnTo('closed');
  }

  // The rule is changing, so a grade for the old one can't stay.
  function clear() {
    if (!graded) return;
    graded = null;
    onGrade(null);
    turnTo('closed');
  }

  async function grade() {
    const asked = rule;
    open.disabled = true;
    find('.problem-here').textContent = '';
    try {
      const { score, peeked } = await openSeal(asked, async () => sumUp(await playDays(await loadSealedDays(), asked)));
      if (signal.aborted || !sameRule(asked, rule)) return;
      graded = asked;
      find('.grade strong').textContent = peeked ? 'Already peeked.' : 'First look.';
      find('.grade span').textContent = peeked ? WHY : describeGrade(practice, score);
      onGrade(score);
      turnTo('grade');
    } catch (error) {
      if (signal.aborted) return;
      console.error(error);
      find('.problem-here').textContent = `The sealed year didn't open. ${error.message}`;
      turnTo('closed');
    } finally {
      open.disabled = false;
    }
  }

  // The pressed button makes way for the grade, so the keyboard goes there too.
  const gradeAndGo = () => void grade().then(() => find('.grade').focus());

  // Ask once. After the first look there's nothing left to keep clean.
  onPress(open, page, () => {
    if (firstLook()) {
      gradeAndGo();
      return;
    }
    turnTo('ask');
    find('.ask .action').focus();
  }, signal);
  onPress(find('.ask .action'), page, gradeAndGo, signal);
  on('.no', () => {
    turnTo('closed');
    open.focus();
  });
  on('.first', () => onUse(firstLook().rule));

  return { show, clear };
}
