// One round of the game: the clock, the switch on your battery and the moves it made.
//
// The switch says charge, hold or sell, and stays there until you change it. Every 15 minutes of
// the day are one turn. When a turn ends, its price comes out and the switch's move earns it. So
// whatever you choose always earns a price that nobody has seen yet.
//
// Everything here goes through whatIsKnown(), so a round can't show what's still to come.

import { CHARGE, CHARGE_STEPS, FULL, HOLD, play, SELL, SELL_STEPS } from './battery.js';
import { MINUTES, reveal, turnsIn, whatIsKnown } from './known.js';

export function openRound(day, { sky = null, moves = '', minute = 0, move = HOLD } = {}) {
  const round = { day, sky, moves, move, length: turnsIn(day) * MINUTES };
  // The moves say how many turns are over, so a kept game can't have a clock that disagrees.
  round.minute = Math.min(Math.max(minute, moves.length * MINUTES), (moves.length + 1) * MINUTES - 0.001, round.length);
  return settle(round);
}

export const isOver = ({ minute, length }) => minute >= length;

// A full battery can't charge and an empty one can't sell. Each frees the switch again.
export const canDo = ({ me }, move) => (move === CHARGE ? me.level < FULL : move === SELL ? me.level > 0 : true);

// Work out what's known and where the battery stands. Only the end of a turn changes either.
function settle(round) {
  const known = whatIsKnown(round.day, round.sky, round.moves.length);
  const result = play(round.moves, known.prices);
  const level = result.levels.at(-1) ?? 0;
  const paid = result.leftover ? -result.leftover.cents : 0; // what the power inside cost
  round.known = known;
  round.me = { ...result, level, paid };
  if (!canDo(round, round.move)) round.move = HOLD;
  return round;
}

export function choose(round, move) {
  if (isOver(round) || !canDo(round, move)) return false;
  round.move = move;
  return true;
}

// Let some minutes pass, and say how many turns ended.
export function advance(round, minutes) {
  round.minute = Math.min(round.minute + Math.max(0, minutes), round.length);
  const before = round.moves.length;
  while ((round.moves.length + 1) * MINUTES <= round.minute) {
    round.moves += round.move;
    settle(round); // one turn at a time, because a full battery changes the next move
  }
  return round.moves.length - before;
}

// The minutes until the battery is full or empty if the switch stays where it is, or null.
export function minutesToGo({ move, me }) {
  if (move === CHARGE) return Math.ceil((FULL - me.level) / CHARGE_STEPS) * MINUTES;
  if (move === SELL) return Math.ceil(me.level / SELL_STEPS) * MINUTES;
  return null;
}

// The score, once the day is over.
export function score(round) {
  const hidden = reveal(round.day, round.known.turn);
  const { best } = hidden.profits;
  return { ...hidden, profit: round.me.profit, share: best > 0 ? round.me.profit / best : null };
}
