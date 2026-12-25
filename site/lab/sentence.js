// The rule as one sentence. Each underlined part is an ordinary list, lying invisibly over its
// words, so mouse, touch, keyboard and screen readers all work the way they always do. The
// gap is a slider, and its line is the underline.

import { GAPS } from '../market/rules.js';
import { CHOICES, percent } from './words.js';

// A part, and the comma or full stop that has to stay on its line
export const partOf = (name, label, end = '', options = '') =>
  `<span class="keep"><span class="part ${name}"><span aria-hidden="true"></span>` +
  `<select name="${name}" aria-label="${label}">${options}</select></span>${end}</span>`;

const choose = (name, label, end) =>
  partOf(name, label, end, Object.entries(CHOICES[name]).map(([value, words]) => `<option value="${value}">${words}</option>`).join(''));

const SENTENCE = /* html */ `
  Start from ${choose('start', 'Start from', '.')}
  Leave a gap of <span class="keep"><span class="part gap"><span aria-hidden="true"></span><input name="gap" type="range" min="0"
  max="${GAPS.length - 1}" step="1" aria-label="Gap"></span>,</span>
  ${choose('narrow', 'The gap is', '.')}
  When I hold too many, ${choose('lean', 'When I hold too many', '.')}
  On stormy days, ${choose('storm', 'On stormy days', '.')}
`;

// onChange(rule) is called with a new rule at every change, and onVisit(name) with the part
// you're at, or with nothing once you leave the sentence.
export function createSentence(holder, { onChange, onVisit, signal }) {
  holder.innerHTML = SENTENCE;
  const on = (event, action) => holder.addEventListener(event, action, { signal });
  const control = (name) => holder.querySelector(`[name=${name}]`);

  function show({ start, gap, narrow, lean, storm }) {
    Object.entries({ start, narrow: String(narrow), lean, storm }).forEach(([name, value]) => (control(name).value = value));
    control('gap').value = GAPS.indexOf(gap);
    write();
  }

  // Put what each control says into the words under it
  function write() {
    for (const name of Object.keys(CHOICES)) showChoice(control(name));
    const gap = percent(GAPS[control('gap').value]);
    control('gap').previousElementSibling.textContent = gap;
    control('gap').setAttribute('aria-valuetext', gap);
  }

  const read = () => ({
    start: control('start').value,
    gap: GAPS[control('gap').value],
    narrow: control('narrow').value === 'true',
    lean: control('lean').value,
    storm: control('storm').value,
  });

  on('input', () => {
    write();
    onChange(read());
  });
  on('focusin', ({ target }) => onVisit(target.name));
  on('focusout', () => onVisit());

  return { show, part: (name) => control(name).parentElement };
}

// The chosen words of a list, shown in the sentence
export const showChoice = (select) => (select.previousElementSibling.textContent = select.selectedOptions[0]?.textContent ?? '');
