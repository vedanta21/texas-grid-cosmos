"""What a strategy may know at each turn of a game day. This is the only way from a day's file to a strategy.

A turn is 15 minutes. At turn 0 the day is just beginning, and a choice made at turn t earns the
price of those next 15 minutes, which nobody has seen yet. When each part came out:

  prices         each one when its 15 minutes are over
  left           what Texas needed minus wind and sun, for each hour that's over. ERCOT shows all three
                 live. Ours are the final figures, so they can differ a little from what was on screen
  expected_left  the same thing as our own models saw it by 7 AM the day before, for every hour
  auction        the day-ahead prices, about 1:30 PM the day before, for every hour
  polaris        Polaris's forecast of those, made with what was known by 10 AM the day before
  past           the days before this one, whole, so by midnight

The player sees prices, left and expected_left. The auction and Polaris's forecast are for strategies.
"""

from typing import NamedTuple

ORDINARY = list(range(24))


class Known(NamedTuple):
    turn: int
    turns: int  # 96, or 92 and 100 on the two days when the clocks change
    clock: int  # the hour on a Texas clock, from 0 to 23
    zone: str
    level: int  # steps in the battery now, from 0 to 160 (battery_rules.py)
    prices: list  # cents for each MWh, one for each turn that's over
    left: list  # megawatts, one for each hour that's over
    expected_left: list  # megawatts, for every hour of the day
    auction: list  # cents, for every hour
    polaris: list  # cents, for every hour
    past: list  # PastDay, oldest first. Empty where the downloads aren't there


class PastDay(NamedTuple):
    prices: list  # cents, one for each turn of that day
    auction: list  # cents, one for each hour


def left_over(power):
    """What's left for other power plants after wind and sun, for each hour, in megawatts."""
    return [need - wind - solar for need, wind, solar in zip(power["demand"], power["wind"], power["solar"], strict=True)]


def known_at(day, turn, level=0, past=()):
    """Everything out by the start of this turn, and nothing later."""
    turns = len(day["prices"])
    if not 0 <= turn < turns:
        raise ValueError(f"This day has turns 0 to {turns - 1}, and no turn {turn}.")
    return Known(
        turn=turn, turns=turns, clock=day.get("clock", ORDINARY)[turn // 4], zone=day["zone"], level=level,
        prices=day["prices"][:turn], left=left_over(day["grid"])[: turn // 4], expected_left=left_over(day["expected"]),
        auction=list(day["auction"]), polaris=list(day["polaris"]), past=list(past),
    )
