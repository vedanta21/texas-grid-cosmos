// Everything the Desk says. Prices come in as whole cents per MWh, and money as dollars.

import { formatPrice } from '../js/scale.js';
import { clockAt } from './candles.js';

export const price = (cents) => formatPrice(cents / 100);
export const dollars = (amount) => formatPrice(amount, true);

// A gain always shows its sign, so nobody has to rely on its color.
export const signed = (amount) => (Math.round(amount) > 0 ? `+${dollars(amount)}` : dollars(amount));
export const signedPrice = (cents) => (cents > 0 ? `+${price(cents)}` : price(cents));
export const colorOf = (amount) => (Math.round(amount) > 0 ? 'up' : Math.round(amount) < 0 ? 'down' : '');

export const contracts = (count) => `${count} contract${count === 1 ? '' : 's'}`;

// clock lists the day's hours, because on two days a year one is missing or comes twice.
export const timeAt = (minute, clock) => (minute < clock.length * 60 ? clockAt(minute, clock) : 'midnight');

// --- Before the first trade ---

// With the ticket's own few words, a beginner reads no more than 30 before trading.
export const GOAL = "Will today's average power price end higher or lower than the market thinks?";
export const WELCOME = "Contracts pay today's average. Higher? Buy. Lower? Sell.";

// Labels for the pictures in the briefing, and where the numbers come from
export const auctionText = (lowest, highest) => `Yesterday's auction, from ${dollars(lowest.cents / 100)} at ${lowest.time} to ${dollars(highest.cents / 100)} at ${highest.time}.`;
export const BRIEFING_NOTE = 'Weather as forecast two days before. Wind and solar power are our own estimates from it.';

// --- The ticket ---

export const ABOUT_TYPE = {
  market: '',
  limit: 'Waits until it gets this price or a better one.',
  stop: 'Waits until the price gets this far, then trades right away.',
};

export const GOING_SHORT = 'Shorting wins if prices fall.';
export const KEEPS_EXITS = 'Your take-profit and stop-loss will cover these too.';
export const NO_LIMIT = 'No limit set';
export const plannedLoss = (risk) => `about ${dollars(10 * Math.round(risk / 10))}`; // a jump can always make it more

export function buttonFor({ side, type, size }) {
  const what = `${side === 'buy' ? 'Buy' : 'Sell'} ${contracts(size)}`;
  return type === 'market' ? what : `${what} at this price`;
}

// Why the button is off, in a sentence that says what to change
export function problemText(problem, { side, room, margin }) {
  const up = side === 'buy';
  return {
    size: 'Choose a whole number of contracts.',
    step: 'Prices go in steps of 5 cents.',
    stop: `A stop to ${side} has to be ${up ? 'above' : 'below'} the price now.`,
    take: `Your take-profit has to be ${up ? 'above' : 'below'} the price.`,
    loss: `Your stop-loss has to be ${up ? 'below' : 'above'} the price.`,
    money: `Each contract ties up ${dollars(margin)} of your account. You have room for ${room ? `${room} more` : 'no more'}.`,
    over: 'The day is over.',
  }[problem] ?? '';
}

// --- Your account ---

export function positionText({ position }, entry) {
  if (!position) return 'You have no contracts.';
  // Short enough to leave room for "Close it now" on the same line of a phone
  return `${position > 0 ? 'Own' : 'Short'} ${contracts(Math.abs(position))} from ${price(entry)}.`;
}

export const aboutMargin = ({ margin }) => `Margin is the money that holds your contracts, ${dollars(margin)} for each. If your account falls below half of it, they're closed for you.`;

export function orderText({ side, type, left, price: at, take, loss, role }) {
  if (role === 'take') return `Take-profit: ${side} ${left} at ${price(at)}`;
  if (role === 'loss') return `Stop-loss: ${side} ${left} at ${price(at)}`;
  const what = `${side === 'buy' ? 'Buy' : 'Sell'} ${left}`;
  if (type === 'market') return `${what} as soon as someone trades`;
  const exits = [take !== null && `take-profit ${price(take)}`, loss !== null && `stop-loss ${price(loss)}`].filter(Boolean).join(' and ');
  return `${what} ${type === 'stop' ? 'if it reaches' : 'at'} ${price(at)}${exits ? `, then ${exits}` : ''}`;
}

const DID = { buy: 'Bought', sell: 'Sold' };

// The newest thing that happened to you, from the game's fills and events
export function newsOf(game, fills, events) {
  const forced = events.find(({ what }) => what === 'forced');
  if (forced) return `Your account fell to ${dollars(forced.worth)}, below the ${dollars(forced.needed)} that ${contracts(Math.abs(forced.position))} need, so everything was closed.`;
  if (fills.length) {
    const { order, side, role } = fills.at(-1);
    const same = fills.filter((fill) => fill.order === order);
    const size = same.reduce((sum, fill) => sum + fill.size, 0);
    const average = same.reduce((sum, fill) => sum + fill.size * fill.price, 0) / size;
    const fee = same.reduce((sum, fill) => sum + fill.fee, 0);
    const what = `${DID[side]} ${size} at ${price(average)}`;
    const why = { take: 'Take-profit: ', loss: 'Stop-loss: ' }[role];
    const left = game.orders.find(({ id }) => id === order).left;
    return `${why ? why + what[0].toLowerCase() + what.slice(1) : what}, for a fee of ${dollars(fee)}${left ? `. ${left} still waiting` : ''}.`;
  }
  const canceled = events.find(({ what }) => what === 'canceled')?.why;
  return { you: 'Order canceled.', money: "An order was canceled, because your account can't hold that many contracts anymore." }[canceled] ?? '';
}

// --- Why the price moved ---

// One sentence about a big move, from what explain() in moves.js found. It stays up while the day
// goes on, so it only says what will still be true later.
export function moveText({ change, jump, from, minute, why, real, before, auctions }, clock) {
  const when = jump ? `at ${timeAt(minute, clock)}` : `between ${timeAt(from, clock)} and ${timeAt(minute, clock)}`;
  const other = why === 'miss' ? auctions : before;
  // Whole dollars are easier to read, unless they'd make two prices look the same.
  const [now, then] = [real, other].map((cents) => (Math.abs(real - other) < 200 ? price(cents) : dollars(cents / 100)));
  const reason = {
    miss: `, likely because power's real-time price was ${now}, not the auction's ${then}`,
    turn: `, likely because power's real-time price went from ${then} to ${now}`,
  }[why] ?? ', and nothing known so far says why';
  return `The price ${change > 0 ? 'rose' : 'fell'} ${price(Math.abs(change))} ${when}${reason}.`;
}

// --- What usually matters at this hour ---
//
// Checked against every day from March 2024 to December 2025. Power is cheapest around 9 to
// 11 AM, costs about twice the day's average around dusk, and nearly half of all quarter
// hours in the last hour before dark bring a big move.

export function clockLine(hour, dark) {
  if (hour >= 22) return 'Most of the day is known by now, so its average can hardly move.';
  if (hour >= dark + 2) return "It's dark, and power usually gets cheaper from here to midnight.";
  if (hour >= dark - 1) return 'Solar fades while homes switch on. Power usually costs the most around now, and big moves are most common.';
  if (hour >= dark - 4) return 'The sun is getting low, and power usually starts to cost more.';
  if (hour >= 11) return 'Solar farms are near full power, so this is usually a cheap part of the day.';
  if (hour >= 8) return 'Solar farms are starting up. Power is usually at its cheapest around now.';
  return 'Homes are waking up. The big moves usually come later, near sunset.';
}

// --- The conditions ---

// most is the biggest it usually gets that day. Next to nothing is always about usual, like solar power at night.
export function compared(value, usual, most = 0) {
  if (Math.max(value, usual) < 0.03 * most || !usual) return 'about usual';
  const share = value / usual;
  if (share < 0.7) return 'far below usual';
  if (share < 0.93) return 'below usual';
  if (share <= 1.07) return 'about usual';
  return share <= 1.3 ? 'above usual' : 'far above usual';
}

export const gigawatts = (megawatts) => `${(megawatts / 1000).toFixed(megawatts > 50 && megawatts < 9950 ? 1 : 0)} gigawatts`;

export const FORECAST_NOTE = 'as forecast two days before';
export { WEATHER_CREDIT } from '../js/weather.js'; // it says nothing about which day it is
export const GRID_NOTE = 'Real figures, after each hour ends. Published the next morning.';

export function playbookText({ names, days }) {
  return `Traders talk about setups like "${names.at(-2).toLowerCase()}". We looked for ${names.length} of them on ${days} or more earlier days. After costs, none did better than luck, so there's none to show.`;
}

export const setupRecord = ({ won, average, worst, days }) =>
  `Won on ${Math.round(won * 100)}% of ${days} days, ${signed(average)} on average, ${dollars(worst)} at worst.`;
