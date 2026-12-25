// Turns a game of Live Day into sentences. Money comes in as whole cents.

import { formatClock, formatDay } from '../js/data.js';
import { formatPrice } from '../js/scale.js';
import { expected, whatIsKnown } from '../market/day.js';
import { explainProfit, LIMIT } from '../market/market.js';
import { RIVALS } from '../market/rules.js';
import { YOU } from '../market/year.js';
import { biggestMoment, isOver, knownNow, standings, turnsOver, whereItCameFrom, worthNow } from './game.js';

export const money = (cents) => formatPrice(cents / 100);

// A gain always shows its sign, so nobody has to rely on its color.
export const signed = (cents) => (cents > 0 ? `+${money(cents)}` : money(cents));

export const colorOf = (cents) => (cents > 0 ? 'up' : cents < 0 ? 'down' : '');

// During the game, whole dollars are easier to compare at a glance.
export function signedWhole(cents) {
  const text = formatPrice(cents / 100, true);
  return cents >= 50 ? `+${text}` : text;
}

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const nth = (place) => `${place}${['st', 'nd', 'rd'][place - 1] ?? 'th'}`;

// --- The clock ---

const clockWord = (hour) => (hour % 24 === 0 ? 'midnight' : hour === 12 ? 'noon' : formatClock(hour));

export const endOf = (turn, turns) => clockWord((turn + 1) * (24 / turns));

// A turn's hours, like "3 to 6 AM" or "9 AM to noon"
export function hoursOf(turn, turns) {
  const [from, to] = [turn, turn + 1].map((at) => clockWord(at * (24 / turns)));
  const half = (word) => word.split(' ')[1];
  return half(from) && half(from) === half(to) ? `${from.split(' ')[0]} to ${to}` : `${from} to ${to}`;
}

const capital = (text) => text[0].toUpperCase() + text.slice(1);

// --- The two lines at the top ---
//
// The first is about you, and the second is about the day. place is { city } for a zone,
// or { spread: true } for West Texas against Houston.

export function openingLines(place, isDaily) {
  if (place.spread) {
    return ['A hidden day: will West Texas pay more than Houston?', 'Each contract pays the difference, which can be below $0.'];
  }
  if (isDaily) {
    return [`Everyone gets this hidden day in ${place.city}.`, "Each contract pays the day's average price, and one try counts."];
  }
  return [`A hidden day in ${place.city}: what will power cost?`, "Each contract pays the day's average. Buy below, sell above."];
}

export function linesNow(game, place) {
  return [aboutYou(game), aboutTheDay(game, place)];
}

function aboutYou({ market }) {
  const { contracts } = market.traders[YOU];
  const many = Math.abs(contracts);
  if (many === LIMIT) {
    return contracts > 0 ? `You own ${LIMIT}, the most you can. Lower your prices.` : `You owe ${LIMIT}, the most you can. Raise your prices.`;
  }
  if (contracts > 0) return `You own ${many}, so you want the price to rise.`;
  if (contracts < 0) return `You owe ${many}, so you want the price to fall.`;
  const traded = market.visits.some(({ trader }) => trader === YOU);
  return traded ? "You own none and owe none, so you're safe." : 'Nobody took your prices. Try a smaller gap.';
}

const mean = (numbers) => numbers.reduce((sum, number) => sum + number, 0) / numbers.length;

function aboutTheDay(game, place) {
  const { turn, turns, finished, newest, auction, size } = knownNow(game);
  const first = finished.length - newest.length;
  const surprise = mean(newest) - mean(auction.slice(first, finished.length));
  const hours = capital(hoursOf(turn - 1, turns));
  const amount = formatPrice(Math.abs(surprise), Math.abs(surprise) >= 10);
  const small = Math.abs(surprise) < size / 20;
  const what = small
    ? `${hours} went about as the auction guessed.`
    : `${hours} came in ${amount} ${surprise > 0 ? 'above' : 'below'} the auction's guess.`;
  if (place.spread) return what;

  // The auction says when the dearest hours should be. Point them out just before, when
  // anything can still happen, and just after, when most of the doubt is gone.
  const dearest = auction.indexOf(Math.max(...auction));
  const next = whatIsKnown(game.day, turn, turns).finished.length;
  const later = turn + 1 < turns ? whatIsKnown(game.day, turn + 1, turns).finished.length : auction.length;
  if (dearest >= next && dearest < later) return `${what} The dearest hours come next, so leave room.`;
  if (dearest >= first && dearest < finished.length) return `${what} The dearest hours are over, so you can tighten up.`;
  return what;
}

// --- The end ---

export function resultOf(game) {
  const mine = standings(game).find(({ trader }) => trader === YOU);
  const amount = signed(mine.worth);
  const count = game.market.traders.length;
  if (count === 1) return `You finished with ${amount}`;
  const ties = standings(game).filter(({ place }) => place === mine.place).length > 1;
  if (mine.place === 1) return ties ? `You tied for 1st, with ${amount}` : `You won, with ${amount}`;
  return `You came ${ties ? 'joint ' : ''}${nth(mine.place)} of\u00a0${count}, with\u00a0${amount}`; // no line ends inside these
}

export function revealOf({ day, market }, place) {
  const date = formatDay(day.day);
  if (place.spread) {
    const more = market.real >= 0 ? 'more' : 'less';
    return `It was ${date}. West Texas paid ${money(Math.abs(market.real))} ${more} than Houston.`;
  }
  return `It was ${date}, and power averaged ${money(market.real)}.`;
}

// The biggest moment, as a time and what happened then
export function momentOf(game) {
  const moment = biggestMoment(game);
  if (!moment) return null;
  const { turn, kind, gain, held, moved, trades } = moment;
  const when = capital(hoursOf(turn, game.market.rounds));
  const what = {
    gap: gain > 0 ? `your gap earned the most, from ${plural(trades, 'trade')}` : "your prices were behind the light, and visitors took them",
    move: `the price ${moved > 0 ? 'rose' : 'fell'} while you ${held > 0 ? 'owned' : 'owed'} ${Math.abs(held)}`,
  }[kind];
  return { ...moment, text: `${when}: ${what}.`, amount: signed(gain) };
}

// What to learn, in one sentence: the one change that would have helped your style the most,
// over a year of days. It comes from bestChange() in ../market/style.js.
const CHANGES = {
  gap: (rule, before) => (rule.gap > before.gap ? 'Leave a wider gap' : 'Leave a smaller gap'),
  narrow: (rule) => (rule.narrow ? 'Tighten your gap as the light narrows' : 'Keep your gap as wide at night as in the morning'),
  lean: (rule, before) =>
    before.lean === 'none' || (before.lean === 'little' && rule.lean === 'lot')
      ? 'Lower both prices when you own too many, and raise them when you owe'
      : 'Move your prices less when you hold contracts',
  start: () => 'Start from the auction, and correct it with the hours that are over',
  storm: (rule) => (rule.storm === 'double' ? 'Double your gap on stormy days' : 'Keep your usual gap on stormy days'),
};

export function lessonFrom({ before, change }, rule) {
  const days = `over ${before.games} past days`;
  if (!change) return `Your style holds up: ${days}, no single change clearly beats it.`;
  return `${CHANGES[change.part](change.rule, rule)}: ${days}, that adds ${money(Math.round(change.more.average))} a game to your style.`;
}

export const spreadLesson = () =>
  "What you traded is called a spread: power can get dearer in both places at once, and your contracts won't move at all.";

// For "More": how your money was made, in two numbers that add up to the profit
export function accountOf(game) {
  const { gap, move } = whereItCameFrom(game);
  const { informed } = explainProfit(game.market);
  return { gap, move, profit: worthNow(game), informed };
}

// A rule in a few words, like "from the auction, 22% gap, leaning a little"
const STARTS = { auction: 'the auction', polaris: "Polaris's forecast", yesterday: "yesterday's prices", newest: 'the newest prices' };
const LEANS = { none: 'never leaning', little: 'leaning a little', lot: 'leaning a lot' };
export const styleOf = ({ start, gap, narrow, lean }) =>
  `from ${STARTS[start]}, ${Math.round(gap * 100)}% gap${narrow ? ' that narrows with the day' : ''}, ${LEANS[lean]}`;

// --- For screen readers: everything one turn changed ---

export function describeTurn(game, place) {
  const { market } = game;
  const turn = turnsOver(game);
  const mine = market.visits.filter(({ trader, round }) => trader === YOU && round === turn);
  const { buy, sell } = market.prices[turn - 1][YOU];
  const [bought, sold] = [1, -1].map((side) => mine.filter((visit) => visit.side === side).length);
  const trades = [bought && `You bought ${bought} at ${money(buy)}.`, sold && `You sold ${sold} at ${money(sell)}.`].filter(Boolean);
  if (trades.length === 0) trades.push('No visitor traded with you.');
  const { newest } = knownNow(game);
  const prices = `New prices, ${hoursOf(turn - 1, market.rounds)}: ${newest.map((price) => formatPrice(price)).join(', ')}.`;
  const order = standings(game).map(({ name, worth }) => `${name} ${signed(worth)}`).join(', ');
  const now = isOver(game)
    ? `${resultOf(game)}. ${revealOf(game, place)}`
    : `A contract is worth about ${formatPrice(expected(knownNow(game)))} now, and will likely pay from ${formatPrice(knownNow(game).low)} to ${formatPrice(knownNow(game).high)}. ${aboutYou(game)}`;
  return `${trades.join(' ')} ${prices} ${now} In order: ${order}.`;
}

export const introduce = (rival) => RIVALS[rival].says;

// Read a typed price as cents. "$1,250.50", "-5" and "−$5" all work. So does "20,50",
// because many countries write cents after a comma, and phones there only offer a comma.
// Anything that isn't a number comes back as NaN.
export function readPrice(text) {
  const typed = text.replace(/[$\s]/g, '').replace('\u2212', '-');
  const plain = /,\d{1,2}$/.test(typed) ? typed.replaceAll('.', '').replace(',', '.') : typed.replaceAll(',', '');
  return plain === '' ? NaN : Math.round(Number(plain) * 100);
}
