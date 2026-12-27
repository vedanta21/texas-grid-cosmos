// What a player may know at any moment of a hidden day.
//
// whatIsKnown() is the only way from a day's file to the screen, the 3D scene and the running
// scores. It never hands over anything later, so nobody can peek. The date, the day-ahead prices,
// Polaris's forecast and everyone's moves come from reveal(), and only once the day is over.
//
// A turn is 15 minutes. turn counts the ones that are over: 0 at midnight, and 96 at the end of an
// ordinary day. A choice made at turn t earns prices[t], which isn't here yet.
// known.py says when each part came out. Prices are whole cents, and power is in megawatts.

import { play } from './battery.js';

export const MINUTES = 15; // in a turn

const ORDINARY = Array.from({ length: 24 }, (_, hour) => hour);
export const clockOf = ({ clock }) => clock ?? ORDINARY; // the two days when the clocks change bring their own

export const turnsIn = ({ prices }) => prices.length;

// What's left for other power plants after wind and sun, for each hour.
const leftOver = ({ demand, wind, solar }) => demand.map((need, hour) => need - wind[hour] - solar[hour]);

// sky comes from openSky (sky-file.js). Without one, everything but the weather is there.
export function whatIsKnown(day, sky, turn) {
  const over = Math.min(Math.max(Math.floor(turn) || 0, 0), day.prices.length);
  const hours = Math.floor(over / 4); // the hours that are over
  const prices = day.prices.slice(0, over);
  const grid = Object.fromEntries(['demand', 'wind', 'solar'].map((name) => [name, day.grid[name].slice(0, hours)]));
  return {
    turn: over,
    turns: day.prices.length,
    zone: day.zone,
    clock: clockOf(day),
    starts: day.starts, // only for working out where the sun is. It would give the date away, so never show it
    prices,
    expected: leftOver(day.expected), // for the whole day, because it was out the day before
    left: leftOver(grid),
    grid,
    polaris: play(day.moves.polaris.slice(0, over), prices).profit, // its money so far, and not its next move
    // The weather at the start of each hour that has begun. The hour that starts now is in.
    sky: sky && sky.upTo(Math.min(hours + 1, day.prices.length / 4)),
  };
}

// Everything that was hidden.
export function reveal(day, turn) {
  if (!(turn >= day.prices.length)) throw new RangeError("The day isn't over yet."); // no turn at all isn't enough either
  const { day: date, auction, polaris, moves, profits, reason } = day;
  return { date, auction, polaris, moves, profits, reason };
}
