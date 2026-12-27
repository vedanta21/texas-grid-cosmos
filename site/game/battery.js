// The rules of the battery in the game: how much it moves, and what that costs to the cent.
//
// battery_rules.py has the same rules and explains them. tests/battery_cases.json has cases that
// both must get exactly right. Levels count steps of 1.25 megawatt-hours, and money is whole cents.

export const FULL = 160;
export const CHARGE_STEPS = 17;
export const SELL_STEPS = 20;
export const [CHARGE, HOLD, SELL] = ['C', 'H', 'S'];

// Divide whole numbers and round to the nearest one. A half rounds up.
export const divide = (top, bottom) => Math.floor((2 * top + bottom) / (2 * bottom));

// One turn at this price: the new level, and the cents that came in (or went out, below 0).
export function turn(level, move, price) {
  if (move === CHARGE) {
    const steps = Math.min(CHARGE_STEPS, FULL - level);
    return { level: level + steps, cents: 0 - divide(price * steps * 25, 17) }; // 0 - x, because -0 isn't 0 everywhere
  }
  if (move === SELL) {
    const steps = Math.min(SELL_STEPS, level);
    return { level: level - steps, cents: divide(price * steps * 5, 4) };
  }
  if (move !== HOLD) throw new RangeError(`${move} isn't a move. The battery knows ${CHARGE}, ${HOLD} and ${SELL}.`);
  return { level, cents: 0 };
}

// A whole day, or the part of it that these moves and prices cover. A trade is one unbroken run of
// selling: what came in, minus what that power had cost. The trades and the leftover add up to the profit.
export function play(moves, prices) {
  if (moves.length !== prices.length) throw new RangeError(`There are ${moves.length} moves for ${prices.length} prices.`);
  let [level, profit, paid, run] = [0, 0, 0, null]; // paid is what the power in the battery cost
  const [levels, money, trades] = [[], [], []];
  for (let i = 0; i < prices.length; i++) {
    const before = level;
    const { level: after, cents } = turn(level, moves[i], prices[i]);
    level = after;
    profit += cents;
    if (level < before) {
      const sold = before - level;
      const cost = divide(paid * sold, before); // its share, at the battery's average cost
      paid -= cost;
      run ??= { first: i, last: i, steps: 0, cents: 0 };
      run = { first: run.first, last: i, steps: run.steps + sold, cents: run.cents + cents - cost };
    } else {
      paid -= cents;
      if (run) trades.push(run);
      run = null;
    }
    levels.push(level);
    money.push(profit);
  }
  if (run) trades.push(run);
  const leftover = level ? { first: prices.length, last: prices.length, steps: level, cents: 0 - paid } : null;
  return { profit, levels, money, trades, leftover };
}
