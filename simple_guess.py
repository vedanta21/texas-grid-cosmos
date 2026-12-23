"""The simple guess: the price at the same local hour, 7 calendar days earlier.

Usage: .venv/bin/python simple_guess.py

When it's available: ERCOT posts a day's prices around 1:30 PM the day before.
A price from 7 days earlier has been public for more than 6 days by the 10 AM
deadline, so this guess never looks into the future.
"""

import pandas as pd

from prices import load_prices


def add_simple_guess(prices):
    """Return the load zone prices with a "Simple Guess" column added.

    The guess is blank (NaN) when there is no such hour 7 days earlier.
    """
    zones = prices[prices["Location Type"] == "Load Zone"].sort_values("Interval Start")

    # The time a clock on the wall in Texas would show, with no UTC offset.
    # Subtracting 7 days from it always lands on the same clock hour.
    clock_time = zones["Interval Start"].dt.tz_localize(None)
    zones = zones.assign(clock_time=clock_time, week_ago=clock_time - pd.DateOffset(days=7))

    # The prices to look up. In fall, 1 AM happens twice, so keep the first.
    # The rows are in time order, so the first one listed happened first.
    earlier = zones.drop_duplicates(["Location", "clock_time"], keep="first")
    earlier = earlier[["Location", "clock_time", "SPP"]].rename(
        columns={"clock_time": "week_ago", "SPP": "Simple Guess"}
    )

    # A "left" merge keeps every row of zones, and leaves the guess blank when
    # nothing matches, such as 2 AM on the spring day that skips it.
    result = zones.merge(earlier, on=["Location", "week_ago"], how="left")
    return result.drop(columns=["clock_time", "week_ago"])


def main():
    guesses = add_simple_guess(load_prices())
    blank = guesses[guesses["Simple Guess"].isna()]

    print(f"Load zone hours: {len(guesses):,}")
    print(f"Blank guesses:   {len(blank):,}")
    print("\nBlank guesses by day, all 8 zones together")
    for day, count in blank.groupby(blank["Interval Start"].dt.date).size().items():
        print(f"  {day}: {count}")


if __name__ == "__main__":
    main()
