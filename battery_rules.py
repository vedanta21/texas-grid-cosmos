"""The rules of the battery in the game: how much it moves, and what that costs to the cent.

site/game/battery.js has the same rules for the browser. tests/battery_cases.json has cases that
both must get exactly right.

The battery can move 100 megawatts and hold 200 megawatt-hours (MWh). In one turn, which is
15 minutes, it can buy 25 MWh or sell 25 MWh. It keeps 85% of what it buys, so a full turn of
charging adds 21.25 MWh. Counting in steps of 1.25 MWh makes all of that whole numbers:

  full        160 steps   200 MWh
  one charge   17 steps   21.25 MWh kept, from 25 MWh bought
  one sale     20 steps   25 MWh sold

Near full or near empty, a turn moves only what fits. Prices are whole cents for each MWh, and so
is all money. Nothing is ever a fraction of a cent, so every sum comes out exactly.

battery.py is another battery. It weighs Polaris's forecasts in dollars, and counts in other steps.
"""

from typing import NamedTuple

FULL, CHARGE_STEPS, SELL_STEPS = 160, 17, 20
CHARGE, HOLD, SELL = "C", "H", "S"  # a day's moves are written as one letter for each turn


class Trade(NamedTuple):
    """One unbroken run of selling, or what was left in the battery at midnight."""

    first: int  # the turn it began
    last: int  # the turn it ended
    steps: int
    cents: int  # what came in, minus what that power had cost


class Day(NamedTuple):
    profit: int  # cents
    levels: list  # steps in the battery after each turn
    money: list  # the profit so far after each turn, in cents
    trades: list  # they add up to the profit
    leftover: Trade | None  # power still there at midnight is worth nothing


def divide(top, bottom):
    """Divide whole numbers and round to the nearest one. A half rounds up."""
    return (2 * top + bottom) // (2 * bottom)


def turn(level, move, price):
    """One turn at this price. Return the new level, and the cents that came in (or went out, below 0)."""
    if move == CHARGE:
        steps = min(CHARGE_STEPS, FULL - level)
        return level + steps, -divide(price * steps * 25, 17)
    if move == SELL:
        steps = min(SELL_STEPS, level)
        return level - steps, divide(price * steps * 5, 4)
    if move != HOLD:
        raise ValueError(f"{move!r} isn't a move. The battery knows {CHARGE}, {HOLD} and {SELL}.")
    return level, 0


def play(moves, prices):
    """A whole day, or the part of it that these moves and prices cover."""
    if len(moves) != len(prices):
        raise ValueError(f"There are {len(moves)} moves for {len(prices)} prices.")
    level = profit = paid = 0  # paid is what the power in the battery cost
    levels, money, trades, run = [], [], [], None
    for i, (move, price) in enumerate(zip(moves, prices)):
        before = level
        level, cents = turn(level, move, price)
        profit += cents
        if level < before:
            sold = before - level
            cost = divide(paid * sold, before)  # its share, at the battery's average cost
            paid -= cost
            first, _, steps, gain = run or (i, i, 0, 0)
            run = Trade(first, i, steps + sold, gain + cents - cost)
        else:
            paid -= cents
            if run:
                trades.append(run)
            run = None
        levels.append(level)
        money.append(profit)
    if run:
        trades.append(run)
    leftover = Trade(len(prices), len(prices), level, -paid) if level else None
    return Day(profit, levels, money, trades, leftover)
