"""Who plays the battery game, and how each of them chooses.

battery_rules.py has the rules, and known.py says what a strategy may know at each turn. A day's
moves are a string with one letter for each turn: C, H or S.

The rivals, and what each one plans its day on:

  best      the real prices. Nobody knew them ahead of time, so it shows the most anyone could earn
  auction   the day-ahead prices, out about 1:30 PM the day before
  polaris   Polaris's forecast of those, made with what was known by 10 AM the day before
  same      no prices of the day at all. It does the same at the same time every day, planned
            once on the year before the practice year

`starter` is different. It chooses one turn at a time, as the player does.
"""

from functools import partial

import numpy as np

from battery_rules import CHARGE, FULL, HOLD, SELL, SELL_STEPS, divide, turn
from known import known_at

# --- The most a day could earn ---

MOVES = (HOLD, CHARGE, SELL)  # holding comes first, so it wins a tie
WORDS = {"charge": CHARGE, "hold": HOLD, "sell": SELL}

LEVELS = np.arange(FULL + 1)
# The level after each move from each level. It doesn't depend on the price, so the rules are asked once.
AFTER = np.array([[turn(level, move, 0)[0] for level in range(FULL + 1)] for move in MOVES])
BOUGHT, SOLD = AFTER[1] - LEVELS, LEVELS - AFTER[2]


def plan_many(days):
    """The best moves for many days of the same length at once, if their prices were certain.

    Prices are whole cents. It works backward from midnight: for each turn and each level, it
    finds the most that the rest of the day can earn, using the answers it already has for the
    turn after. Power left at midnight earns nothing. Then it walks forward and takes the best
    move every time. This is called dynamic programming. The money is battery_rules.turn's,
    worked out for all levels in one go.
    """
    prices = np.asarray(days, dtype=np.int64)
    count, turns = prices.shape
    rest = np.zeros((count, len(LEVELS)), dtype=np.int64)
    choices = np.zeros((turns, count, len(LEVELS)), dtype=np.int8)
    for t in reversed(range(turns)):
        price = prices[:, t : t + 1]
        worth = np.stack([
            rest,
            rest[:, AFTER[1]] - divide(price * BOUGHT * 25, 17),
            rest[:, AFTER[2]] + divide(price * SOLD * 5, 4),
        ])
        choices[t] = worth.argmax(axis=0)  # the first of equals
        rest = worth.max(axis=0)

    level, taken = np.zeros(count, dtype=int), np.zeros((count, turns), dtype=int)
    for t in range(turns):
        taken[:, t] = choices[t, np.arange(count), level]
        level = AFTER[taken[:, t], level]
    return ["".join(MOVES[move] for move in day) for day in taken]


def best_plan(prices):
    """The moves that earn the most, if these prices were certain."""
    return plan_many([prices])[0]


# --- The rivals ---


def quarters(hourly):
    """An hourly price for each of the hour's 4 turns."""
    return [price for price in hourly for _ in range(4)]


# What each of these plans a day on. `same` isn't here, because it never looks at the day.
PLANNED_ON = {
    "best": lambda day: day["prices"],
    "auction": lambda day: quarters(day["auction"]),
    "polaris": lambda day: quarters(day["polaris"]),
}


def same_plan(averages):
    """The plan `same` uses every day, from the average real price of each clock hour, 0 to 23."""
    return best_plan(quarters(averages))


def same_moves(plan, day):
    """That plan on one day, by clock hour and quarter. 2 AM can be missing, and 1 AM can happen twice."""
    clock = day.get("clock", range(24))
    return "".join(plan[hour * 4 + quarter] for hour in clock for quarter in range(4))


def rival_moves(days, plans):
    """Every rival's moves for each day. plans holds the plan of `same` for each zone."""
    moves = [{"same": same_moves(plans[day["zone"]], day)} for day in days]
    by_length = {}
    for i, day in enumerate(days):
        by_length.setdefault(len(day["prices"]), []).append(i)
    for name, planned_on in PLANNED_ON.items():
        for rows in by_length.values():
            for i, plan in zip(rows, plan_many([planned_on(days[i]) for i in rows])):
                moves[i][name] = plan
    return moves


# --- Playing a strategy ---


def run_strategy(decide, day, past=()):
    """Ask decide() what to do at each turn of a day, and return the moves it made."""
    level, moves = 0, []
    for t in range(len(day["prices"])):
        answer = decide(known_at(day, t, level, past))
        if not isinstance(answer, str) or answer not in WORDS:
            raise ValueError(f'At turn {t} the answer was {answer!r}. It has to be "charge", "hold" or "sell".')
        moves.append(WORDS[answer])
        level, _ = turn(level, moves[-1], day["prices"][t])
    return "".join(moves)


# --- A simple strategy to start from ---

# Its few numbers, chosen on the practice year.
STRETCH_HOURS = 3  # how long the cheap stretch is
CHARGE_BY = 17  # it has to be over by this hour of the day (5 PM)
FIRST_ASK = 1.5  # the asking price right after the stretch, times the dearest day-ahead price
LAST_ASK = 0.0  # and just before midnight: almost anything will do


def starter(known, hours=STRETCH_HOURS, charge_by=CHARGE_BY, first_ask=FIRST_ASK, last_ask=LAST_ASK):
    """Buy when power should be cheap, then sell when someone pays what you ask.

    1. The day-ahead prices (known.auction) came out the day before. Find the few hours in a
       row where they add up to the least, early enough to leave an evening to sell in.
    2. Charge during those hours until the battery is full.
    3. After that, name a price you want. Start high, and lower it a little every 15 minutes
       until midnight. Sell whenever the last price reached it.
    4. Power left at midnight is worth nothing, so in the very last turns sell at any price.
    """
    # Step 1. An hour here is the day's first, second, third and so on. On most days that's the clock hour.
    starts = range(charge_by - hours + 1)
    start = min(starts, key=lambda first: sum(known.auction[first : first + hours]))
    end = start + hours

    hour = known.turn // 4
    if hour < end:  # step 2
        return "charge" if hour >= start and known.level < FULL else "hold"
    if known.level == 0:
        return "hold"

    # Step 4. A turn sells 20 steps, so this many turns empty the battery.
    turns_to_empty = -(-known.level // SELL_STEPS)  # divided, and rounded up
    if known.turns - known.turn <= turns_to_empty:
        return "sell"

    # Step 3. gone is 0 when the stretch ends, and close to 1 just before midnight.
    gone = (known.turn - 4 * end) / (known.turns - 4 * end)
    asking = max(known.auction) * (first_ask - (first_ask - last_ask) * gone)
    return "sell" if known.prices[-1] >= asking else "hold"


def with_numbers(**numbers):
    """The starter with other numbers, for trying them out."""
    return partial(starter, **numbers)
