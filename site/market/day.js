// A hidden day, and what anyone can know about it at each turn.
//
// A contract pays the day's average real-time price. The day plays out in turns of a few
// hours, and after each turn that turn's real prices come in. whatIsKnown() is the only
// way from a day's prices to the people trading it. It hands over the auction's prices and
// the hours that are already over, and never a later one. So people, Polaris, the rivals
// and the Lab's rules all see the same thing, and nobody can peek.
//
// The better-informed visitors are the one exception, and the game says so.

import { seededRandom } from '../js/random.js';
import { openMarket } from './market.js';

export const TURNS = 8; // of 3 hours each
const RANGE_HOURS = 3; // play_days.py gives a likely range for every 3 hours

// The clock hour that each price is for. On the two clock-change days, 2 AM is missing or
// 1 AM happens twice, and the day brings its own list.
const ORDINARY = Array.from({ length: 24 }, (_, hour) => hour);
export const clockOf = ({ clock }) => clock ?? ORDINARY;

const sum = (numbers) => numbers.reduce((total, number) => total + number, 0);
const mean = (numbers) => sum(numbers) / numbers.length;

const SMALLEST_SIZE = 10; // dollars. Near $0, or below it, a gap is sized as if the price were this.
const STORM = 100; // dollars. A day is stormy if the auction expects an hour at least this dear.

// How many of the day's hours are over when a turn begins
export const hoursOver = (day, turn, turns = TURNS) => clockOf(day).filter((hour) => hour < turn * (24 / turns)).length;

// turn counts from 0. Prices are in dollars, as in the data files.
export function whatIsKnown(day, turn, turns = TURNS) {
  const { auction, polaris, yesterday, low, high } = day;
  const range = (turn * (24 / turns)) / RANGE_HOURS;
  return {
    turn,
    turns,
    hours: auction.length,
    finished: day.real.slice(0, hoursOver(day, turn, turns)), // real prices, as far as they're out
    newest: day.real.slice(hoursOver(day, Math.max(0, turn - 1), turns), hoursOver(day, turn, turns)), // the last turn's
    auction,
    polaris, // its forecast of the auction's prices, made before the auction
    yesterday, // real prices, by the same clock hour
    low: low[range], // where the day's average will likely land, worked out before this turn
    high: high[range],
    firstWidth: high[0] - low[0],
    // A gap of 20% means 20% of this. In the spread game the auction's prices are only a
    // difference, so those days bring the price of power along.
    size: Math.max(Math.abs(day.size ?? mean(auction)), SMALLEST_SIZE),
    stormy: (day.peak ?? Math.max(...auction)) >= STORM,
  };
}

// The day's average, in dollars, if each hour still to come costs what this list says
export const averageWith = ({ finished, hours }, guess) => (sum(finished) + sum(guess.slice(finished.length))) / hours;

// What the market itself expects the day to average: the hours that are over, then the auction
export const expected = (known) => averageWith(known, known.auction);

// What a contract pays, in whole cents. Add up cents, because dollars like 0.1 aren't exact.
export const realAverage = ({ real }) => Math.round(sum(real.map((price) => Math.round(price * 100))) / real.length);

// --- The visitors ---
//
// Some are better informed: they nearly know what the contract will pay. The rest guess
// around what the market expects at that moment. Both are surer as the day fills in,
// because there's less left to guess.

export const VISITORS = 8; // in each turn

// These and the rivals' rules were chosen together on the practice year, so that careful
// play wins about half the games against three rivals and no single gap is best on most days.
const INFORMED_SHARE = 0.2; // 1 in 5
const RANDOM_MISS = 2; // the furthest off a random visitor can be, in halves of the likely range
const INFORMED_MISS = 0.15; // the same for a better-informed one
const SMALLEST_DOUBT = 50; // cents

// Everyone who will visit is decided before the day begins, so they don't depend on what
// anyone posts, and every trader gets the same people.
export function inviteVisitors(day, seed, turns = TURNS) {
  const random = seededRandom(seed);
  const real = realAverage(day);
  return Array.from({ length: turns }, (_, turn) => {
    const known = whatIsKnown(day, turn, turns);
    const doubt = Math.max(SMALLEST_DOUBT, ((known.high - known.low) / 2) * 100);
    return Array.from({ length: VISITORS }, () => {
      const informed = random() < INFORMED_SHARE;
      // Like rolling two dice: small misses are common and the furthest are rare.
      const miss = (random() + random() - 1) * (informed ? INFORMED_MISS : RANDOM_MISS) * doubt;
      return { informed, value: Math.round((informed ? real : expected(known) * 100) + miss), pick: random() };
    });
  }).flat();
}

export const openDay = (day, seed, names, turns = TURNS) =>
  openMarket({ names, visitors: inviteVisitors(day, seed, turns), rounds: turns });

// What one trader can see now: the day so far, and their own position
export function seenBy(day, turns = TURNS) {
  const known = Array.from({ length: turns }, (_, turn) => whatIsKnown(day, turn, turns));
  return ({ round, traders }, trader) => ({ ...known[round - 1], contracts: traders[trader].contracts });
}
