// Puts rules and their results into words. Money comes in as cents.

import { formatDay } from '../js/data.js';
import { formatPrice } from '../js/scale.js';
import { LEANS } from '../market/rules.js';

// The parts of the sentence that are chosen from a list
export const CHOICES = {
  start: { auction: "the auction's prices", polaris: "Polaris's forecast", yesterday: "yesterday's prices", newest: 'the newest prices' },
  narrow: { true: 'narrower as the day fills in', false: 'the same all day' },
  lean: { none: "don't lean", little: 'lean a little', lot: 'lean a lot' },
  storm: { same: 'keep my gap', double: 'double my gap', out: 'stay out' },
};

export const percent = (share) => `${Math.round(share * 100)}%`;

// What each part means, in one line, for the moment you change it
export const HINTS = {
  start: 'Your best guess at the hours still to come. Your two prices go around it.',
  gap: "How far your sell price is above your buy price, as a share of the day's price.",
  narrow: 'Later in the day there is less left to guess, so your prices can move closer.',
  lean: 'Leaning lowers both prices while you own contracts, and raises both while you owe some.',
  storm: 'The auction expects an hour at $100 or more. Those are the pointed stars.',
};

export const sayRule = ({ start, gap, narrow, lean, storm }) =>
  `Start from ${CHOICES.start[start]}. Leave a gap of ${percent(gap)}, ${CHOICES.narrow[narrow]}. ` +
  `When I hold too many, ${CHOICES.lean[lean]}. On stormy days, ${CHOICES.storm[storm]}.`;

// A rule in a few words, for a list
const STARTS = { auction: 'Auction', polaris: 'Polaris', yesterday: 'Yesterday', newest: 'Newest prices' };
const LEANING = { none: 'no lean', little: 'leans a little', lot: 'leans a lot' };
const STORMY = { same: 'same in storms', double: 'doubles in storms', out: 'out in storms' };

export const shortRule = ({ start, gap, narrow, lean, storm }) =>
  `${STARTS[start]}, ${percent(gap)}${narrow ? ' and narrowing' : ''}, ${LEANING[lean]}, ${STORMY[storm]}`;

// A name to begin with, if you don't type one
export const nameFor = ({ start, gap }) => `${STARTS[start]} ${percent(gap)}`;

// One change to a rule, as something to try
export function describeChange(from, to) {
  if (from.start !== to.start) return `Start from ${CHOICES.start[to.start]}`;
  if (from.gap !== to.gap) return `Leave a ${to.gap > from.gap ? 'wider' : 'tighter'} gap of ${percent(to.gap)}`;
  if (from.narrow !== to.narrow) return to.narrow ? 'Narrow your gap as the day fills in' : 'Keep your gap the same all day';
  if (from.lean !== to.lean) return { none: "Don't lean", little: 'Lean a little', lot: 'Lean a lot' }[to.lean];
  return { same: 'Keep your gap on stormy days', double: 'Double your gap on stormy days', out: 'Stay out on stormy days' }[to.storm];
}

// --- Money and shares ---

// An average isn't a whole number of cents, so round it first. "|| 0" turns the -0 that
// a computer makes from -0.3 into a plain 0. Big amounts go without their cents.
const wholeCents = (cents) => Math.round(cents) || 0;
export const money = (cents) => formatPrice(wholeCents(cents) / 100, Math.abs(cents) >= 100000);
export const signed = (cents) => (wholeCents(cents) > 0 ? `+${money(cents)}` : money(cents));
export const colorOf = (cents) => ['down', '', 'up'][Math.sign(wholeCents(cents)) + 1];

// Never 100% unless it's every game, and never 0% unless it's none of them
export const shareWon = ({ won }) =>
  `${Math.min(won < 1 ? 99 : 100, Math.max(won > 0 ? 1 : 0, Math.round(won * 100)))}%`;

// The numbers beside the stars, from sumUp() in year.js
export const describeScore = (score) => ({
  average: signed(score.average),
  won: shareWon(score),
  worst: signed(score.worst),
  luck: `\u00b1${money(score.luck)}`,
  games: `${score.games} games`,
});

export const sayScore = (score) =>
  `Average ${signed(score.average)} a game. ${shareWon(score)} of ${score.games} games made money. ` +
  `The worst day was ${signed(score.worst)}. ${money(score.luck)} either way could be luck.`;

const DATE = { month: 'short', day: 'numeric', year: 'numeric' };
export const shortDate = (day) => formatDay(day, DATE);
export const longDate = (day) => formatDay(day, { ...DATE, month: 'long' });

// --- The sealed year ---

// How the grade compares with practice. Two separate averages are each a little off by luck,
// and together by the square root of both squared.
export function describeGrade(practice, sealed) {
  const less = practice.average - sealed.average;
  const luck = Math.hypot(practice.luck, sealed.luck);
  if (wholeCents(less) === 0) return 'It made exactly as much a game as on the practice year.';
  const how = `${money(Math.abs(less))} ${less > 0 ? 'less' : 'more'}`;
  return `On these days this rule made ${how} a game than on the practice year. ` +
    (Math.abs(less) > luck ? "That's more than luck explains." : 'Luck alone could explain that.');
}

// --- The two lessons ---

export const describeOften = ({ score, winners, worstDays, worstDay }) =>
  `This rule made money in ${winners} of ${score.games} games, and still lost ${money(-score.average)} a game. ` +
  (worstDays === 1
    ? `One day, ${longDate(worstDay)}, cost more than all ${winners} made.`
    : `Its ${worstDays} worst days cost more than all ${winners} made.`);

export function describeBest(months) {
  const worse = months.filter(({ there, rest }) => rest.average < there.average).length;
  const lost = months.filter(({ rest }) => rest.average < 0).length;
  const mean = (part) => months.reduce((total, month) => total + month[part].average, 0) / months.length;
  return `Every month has its own winner. They averaged ${signed(mean('there'))} a game in the month that chose them, and ` +
    `${signed(mean('rest'))} on the rest of the year. ${worse} of ${months.length} did worse there, and ${lost} lost money.`;
}

// --- Races ---

// ahead is compare() in year.js: how much more the first rule made, on the same games
export function describeRace(first, second, ahead) {
  const { average, luck, games } = ahead;
  if (average === 0 && luck === 0) return { headline: "It's a tie", detail: `They made exactly the same in all ${games} games.` };
  const winner = average > 0 ? first : second;
  if (Math.abs(average) <= luck) {
    return {
      headline: 'Too close to call',
      detail: `${winner} made ${money(Math.abs(average))} more a game, but luck could be ${money(luck)} either way, over ${games} games.`,
    };
  }
  return { headline: `${winner} won`, detail: `By ${money(Math.abs(average))} a game, plus or minus ${money(luck)}, over ${games} games.` };
}

// --- Behind "More" ---

// An example of the gap, on a day that costs $30
export const describeGap = (gap) =>
  `A ${percent(gap)} gap on a $30 day means buying at ${money(3000 * (1 - gap / 2))} and selling at ${money(3000 * (1 + gap / 2))}.`;

export const describeLean =
  `Each contract you own moves both your prices down, so visitors would rather buy from you. Each one you owe moves both up. ` +
  `A little is ${percent(LEANS.little)} of the gap, and a lot is ${percent(LEANS.lot)}.`;
