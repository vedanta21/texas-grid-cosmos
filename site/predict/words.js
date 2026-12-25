// The words of the prediction game: the few you see before your first move, and the one
// sentence at the end about what to learn.

import { closerOf, missOf, winnerOf } from './market.js';

// Besides the question and its clues, these are all the words on the screen before you first
// move the moon. Together they're never more than 25, and a test counts them for every question.
export const HIDDEN_DAY = 'Hidden day';
export const HINT = 'Drag the moon';
export const [NO, YES] = ['No', 'Yes'];

// What you're buying, taught the first time you buy it
export const teachShares = (percent) => {
  const side = percent > 50 ? 'yes' : 'no';
  return `You're buying ${side} shares. Each pays $1 if it's ${side}.`;
};

const CLOSER = { you: 'You were closer.', polaris: 'Polaris was closer.' };
export const describeCloser = (round) => CLOSER[closerOf(round)] ?? 'You were equally close.';
export const CONTEST = 'Whoever is closer over all five days wins.'; // said once, after the first answer

// --- What to learn from a game ---

const sureOf = (percent) => Math.max(percent, 100 - percent); // 20% yes is 80% sure of no
const leansTo = (percent) => (percent === 50 ? null : percent > 50);

// Three habits to try. Each one turns a call you made into the one you'd have made with it.
// before is the answer to the same question on the day before, or null if it has none.
const HABITS = [
  {
    use: ({ yours }) => Math.min(70, Math.max(30, yours)),
    say: ({ day, yours, answer }) =>
      `Save your surest calls for your strongest clues: on day ${day} you said ${yours}%, and the answer was ${answer}.`,
  },
  {
    use: ({ yours, its }) => (sureOf(its) > sureOf(yours) && [null, leansTo(its)].includes(leansTo(yours)) ? its : yours),
    say: (call) => `Go further when the clues are strong: on day ${call.day} ${compare(call)}`,
  },
  {
    use: ({ yours, before }) => (before !== null && leansTo(yours) === !before ? 100 - yours : yours),
    say: ({ day, yours, answer }) =>
      `Start from the day before: for day ${day} that was a ${answer}, you said ${yours}%, and it was ${answer} again.`,
  },
];
const WORTH_IT = 0.05; // the smallest total of misses that a habit has to save, 0.01 on your score

// One sentence from the game's own numbers. If you won, it's about the day that won it. If you
// didn't, try every habit on your five calls, and name the one that would have helped the most.
export function describeLesson({ rounds, questions }) {
  const calls = rounds.map((round, i) => ({
    day: i + 1,
    yours: round.you.percent,
    its: round.polaris.percent,
    answer: round.answer ? 'yes' : 'no',
    before: questions[i].before,
    right: leansTo(round.you.percent) === round.answer,
    miss: (percent) => missOf(percent, round.answer),
  }));
  const lead = ({ miss, yours, its }) => miss(its) - miss(yours); // how much closer you were
  if (winnerOf(rounds) === 'you') {
    const good = most(calls, (call) => (call.right ? lead(call) : 0));
    if (good.right && lead(good) > 0) return `Keep reading clues the way you did on day ${good.day}: ${compare(good)}`;
    const calm = most(calls, (call) => (sureOf(call.yours) <= 60 ? lead(call) : 0));
    if (sureOf(calm.yours) <= 60 && lead(calm) > 0) return `Stay near 50% when you aren't sure: on day ${calm.day} ${compare(calm)}`;
  }
  const tries = HABITS.map(({ use, say }) => {
    const saved = (call) => call.miss(call.yours) - call.miss(use(call));
    return { total: calls.reduce((sum, call) => sum + saved(call), 0), say, day: most(calls, saved) };
  });
  const best = most(tries, ({ total }) => total);
  if (best.total >= WORTH_IT) return best.say(best.day);
  const apart = most(calls, (call) => Math.abs(lead(call)));
  return `Look where you and Polaris differ most: on day ${apart.day} ${compare(apart)}`;
}

const compare = ({ yours, its, answer }) => `you said ${yours}%, Polaris said ${its}%, and the answer was ${answer}.`;

// The one with the largest score. The first one wins a tie.
const most = (list, score) => list.reduce((best, one) => (score(one) > score(best) ? one : best));
