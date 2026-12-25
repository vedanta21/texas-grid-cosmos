// The Daily Challenge: one hidden day and one seed for each calendar date, the same for
// everyone. No server is needed, because the date alone decides both.

import { seededRandom } from '../js/random.js';
import { marksOf, standings } from './game.js';
import { signed } from './words.js';
import { formatDay } from '../js/data.js';
import { YOU } from '../market/year.js';

const FIRST = '2026-12-24'; // challenge number 1
const KEPT_AS = 'texas-grid-cosmos-daily';

// The calendar date in Texas, like 2026-12-24
export const todayInTexas = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

export const numberOf = (date) => 1 + Math.round((Date.parse(date) - Date.parse(FIRST)) / 86_400_000);

// Shuffle the hidden days once, always the same way, and take the next one each date. So no
// day comes back until every other has had its turn.
export function challengeOf(date, days) {
  const random = seededRandom(2026);
  const order = [...days];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const place = (((numberOf(date) - 1) % order.length) + order.length) % order.length;
  return { day: order[place], seed: Number(date.replaceAll('-', '')) };
}

// --- The one try that counts ---
//
// It's kept in this browser after every turn, so a reload can't start it over.

export function keptTry(date) {
  try {
    const kept = JSON.parse(localStorage.getItem(KEPT_AS));
    return kept?.date === date ? kept.game : null;
  } catch {
    return null;
  }
}

export function keepTry(date, game) {
  try {
    localStorage.setItem(KEPT_AS, JSON.stringify({ date, game }));
  } catch {
    // Some browsers refuse to store anything. Then today's try lasts until you leave.
  }
}

// --- The card to copy ---

export function cardOf(date, game) {
  const all = standings(game);
  const mine = all.find(({ trader }) => trader === YOU);
  const polaris = all.find(({ name }) => name === 'Polaris');
  const against = mine.worth > polaris.worth ? 'Beat Polaris' : mine.worth < polaris.worth ? 'Polaris won' : 'Tied with Polaris';
  const marks = marksOf(game).map((mark) => (mark > 0 ? '\u25b2' : mark < 0 ? '\u25bc' : '\u2013')).join('');
  return [
    `Texas Grid Cosmos, day ${numberOf(date)}`,
    `${formatDay(date, { month: 'long', day: 'numeric', year: 'numeric' })}: ${signed(mine.worth)} in play money`,
    `${against}, ${marks}`,
  ].join('\n');
}
