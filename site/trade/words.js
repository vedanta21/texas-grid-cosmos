// Turns a game of Make a Market into sentences. Money comes in as whole cents.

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
    // Your other price can't trade before this one makes room.
    return contracts > 0 ? `You own ${LIMIT}, the most you can. Lower your sell price.` : `You owe ${LIMIT}, the most you can. Raise your buy price.`;
  }
  if (contracts > 0) return `You own ${many}, so you want the price to rise.`;
  if (contracts < 0) return `You owe ${many}, so you want the price to fall.`;
  return hasTraded({ market }) ? "You own none and owe none, so you're safe." : 'No trades yet. Smaller gaps win more visitors.';
}

const hasTraded = ({ market }) => market.visits.some(({ trader }) => trader === YOU);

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

  if (turn === turns - 1) return `${what} ${atStake(game)}`;
  const missed = game.market.visits.filter(({ round, full }) => round === turn && full.includes(YOU)).length;
  if (missed > 0) return `${what} You had no room for ${plural(missed, 'more visitor')}.`;

  // The auction says when the dearest hours should be. The light can move the most then. Once
  // they're over, say so only if it expects every hour that's left to be clearly cheaper.
  const dearest = auction.indexOf(Math.max(...auction));
  const next = finished.length;
  const later = whatIsKnown(game.day, turn + 1, turns).finished.length;
  if (dearest >= next && dearest < later) return `${what} Its dearest hours come next, so a wide gap is safer.`;
  const cheaper = auction[dearest] - Math.max(...auction.slice(next)) > size / 4;
  if (dearest >= first && dearest < next && cheaper) return `${what} It expects cheaper hours: you can narrow your gap.`;
  return what;
}

// What the last turn is about: where you'd end if nobody traded with you again. The likely
// range is right about 8 times in 10.
function atStake(game) {
  const { cash, contracts } = game.market.traders[YOU];
  if (contracts === 0) return `Last turn: only a new trade can change your ${signedWhole(cash)}.`;
  const { low, high } = knownNow(game);
  const [from, to] = [low, high].map((price) => cash / 100 + contracts * price).sort((a, b) => a - b);
  return `Last turn: so far you'd likely end at ${signedWhole(Math.floor(from) * 100)} to ${signedWhole(Math.ceil(to) * 100)}.`;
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

// Does a rule move its prices further than the one before did, for each contract it holds?
const leansMore = (rule, before) => before.lean === 'none' || rule.lean === 'lot';

// What to learn, in one sentence: the one change that would have helped your style the most,
// over a year of days. It comes from bestChange() in ../market/style.js.
const CHANGES = {
  gap: (rule, before) => (rule.gap > before.gap ? 'Leave a wider gap' : 'Leave a smaller gap'),
  narrow: (rule) => (rule.narrow ? 'Tighten your gap as the light narrows' : 'Keep your gap as wide at night as in the morning'),
  lean: (rule, before) =>
    leansMore(rule, before)
      ? 'Lower both prices when you own too many, and raise them when you owe'
      : 'Move your prices less when you hold contracts',
  start: () => 'Start from the auction, and correct it with the hours that are over',
  storm: (rule) => (rule.storm === 'double' ? 'Double your gap on stormy days' : 'Keep your usual gap on stormy days'),
};

export function lessonFrom({ before, change }, rule, game) {
  const { games, average, luck, worst } = change ? change.more : before;
  const days = `over ${games} past days`;
  const share = `a game, give or take ${money(Math.round(luck))} of luck`; // an average never comes without it
  if (!change) {
    const start = average > luck ? 'Your style holds up' : 'No single change clearly helps your style';
    return `${start}: ${days} it averages ${signed(Math.round(average))} ${share}, and its worst day is ${signed(worst)}.`;
  }
  const what = CHANGES[change.part](change.rule, rule);
  const lead = leadOf(change, rule, game);
  const advice = lead ? `${lead}, but ${what[0].toLowerCase()}${what.slice(1)}` : what;
  return `${advice}: ${days}, that adds ${money(Math.round(average))} ${share}, and costs ${money(Math.max(0, -worst))} on its worst day.`;
}

// The lesson is about a whole year, so it can go against the game you just played. Then it
// starts by saying so.
function leadOf(change, rule, game) {
  if (!hasTraded(game)) return 'Nobody traded with you this time';
  const { kind, gain } = biggestMoment(game) ?? {};
  const holdLess = change.part === 'lean' && leansMore(change.rule, rule);
  return holdLess && kind === 'move' && gain > 0 ? 'Holding on paid off this time' : '';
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

// Before the first turn there's only the picture to tell, and your two prices.
export const describeStart = (game, { buy, sell }) => `${aboutTheLight(game)} You buy at ${money(buy)} and sell at ${money(sell)}.`;

function aboutTheLight(game) {
  const known = knownNow(game);
  return `A contract is worth about ${formatPrice(expected(known))} now, and will likely pay from ${formatPrice(known.low)} to ${formatPrice(known.high)}.`;
}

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
    : `${aboutTheLight(game)} ${linesNow(game, place).join(' ')}`;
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
