// Turns the Trading Floor's numbers into sentences. Money comes in as whole cents.

import { formatPrice } from '../js/scale.js';
import { LIMIT } from './market.js';

const COUNTS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];

export const money = (cents) => formatPrice(cents / 100);

// A gain always shows its sign, so nobody has to rely on its color.
export const signed = (cents) => (cents > 0 ? `+${money(cents)}` : money(cents));

export const colorOf = (cents) => (cents > 0 ? 'up' : cents < 0 ? 'down' : '');

// What the visitors of one round did, like "Two traders sold to you at $27.00.
// One bought at $35.00. Two walked away."
export function describeRound(visits) {
  const count = (test) => visits.filter(test).length;
  const sold = count(({ side }) => side === 1);
  const bought = count(({ side }) => side === -1);
  const turnedAway = count(({ atLimit }) => atLimit);
  const left = visits.length - sold - bought - turnedAway;
  if (left === visits.length) return `All ${COUNTS[left].toLowerCase()} visitors walked away.`;

  const priceOf = (wanted) => money(visits.find(({ side }) => side === wanted).price);
  const traders = (number) => `${COUNTS[number]} ${number === 1 ? 'trader' : 'traders'}`;
  const sentences = [];
  if (sold) sentences.push(`${traders(sold)} sold to you at ${priceOf(1)}.`);
  if (bought) sentences.push(sold ? `${COUNTS[bought]} bought at ${priceOf(-1)}.` : `${traders(bought)} bought from you at ${priceOf(-1)}.`);
  if (turnedAway) sentences.push(`${COUNTS[turnedAway]} had to leave, because you're at your limit of ${LIMIT} contracts.`);
  if (left) sentences.push(`${COUNTS[left]} walked away.`);
  return sentences.join(' ');
}

// One side of a round, for the table at the end: "2 at $27.00".
export const describeTrades = (count, price) => `${count} at ${money(price)}`;

// Why your position matters, without saying whether it's going well.
export function describePosition(contracts) {
  const number = Math.abs(contracts);
  const many = number === 1 ? '1 contract' : `${number} contracts`;
  if (contracts === 0) return 'You own nothing and owe nothing, so any real price is fine.';
  const ending = contracts > 0 ? 'a high price is good for you' : 'a low price is good for you';
  const limit = number < LIMIT ? '' : contracts > 0 ? " That's the most you can own." : " That's the most you can owe.";
  return `You ${contracts > 0 ? 'own' : 'owe'} ${many}, so ${ending}.${limit}`;
}

// What happened to the contracts still open at the end.
export function describeSettlement({ you, settlement }) {
  const number = Math.abs(you.contracts);
  if (number === 0) return 'You had no contracts left to settle.';
  const many = number === 1 ? 'contract' : `${number} contracts`;
  const which = you.contracts > 0 ? `Your last ${many}` : `The last ${many} you owed`;
  return `${which} settled at that price: ${signed(settlement)}.`;
}

export function describeWinner(yours, polaris) {
  if (yours === polaris) return "It's a tie";
  return yours > polaris ? `You win by ${money(yours - polaris)}` : `Polaris wins by ${money(polaris - yours)}`;
}

// What to try in the next game, from lookBack in market.js.
export function describeAdvice(advice) {
  if (advice === null) return '';
  const { habit, profit } = advice;
  const how =
    habit === 'lean'
      ? 'lean. With both prices lower while you owned contracts, and higher while you owed some,'
      : `try a ${habit} gap. Buying 20% below your middle price and selling 20% above it,`;
  const result = profit >= 0 ? `made ${money(profit)} from` : `lost only ${money(-profit)} to`;
  return `Next time, ${how} you'd have ${result} the same visitors.`;
}

// The short name a clue gets on the price scale.
const SHORT_NAMES = {
  'Over the past year': 'Past year',
  'The same day a week earlier': 'Week before',
  'Two days before': '2 days before',
  'The day before': 'Day before',
};

export function nameClue(text) {
  if (text.startsWith('Polaris')) return 'Polaris';
  const [when] = text.split(', the average price was');
  return SHORT_NAMES[when] ?? when;
}

// Read a typed price as cents. "$1,250.50", "-5" and "−$5" all work. So does "20,50",
// because many countries write cents after a comma, and phones there only offer a comma.
// Anything that isn't a number comes back as NaN.
export function readPrice(text) {
  const typed = text.replace(/[$\s]/g, '').replace('\u2212', '-');
  const plain = /,\d{1,2}$/.test(typed) ? typed.replaceAll('.', '').replace(',', '.') : typed.replaceAll(',', '');
  return plain === '' ? NaN : Math.round(Number(plain) * 100);
}
