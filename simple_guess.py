"""The simple guess: the price at the same local hour, 7 calendar days earlier.

Usage: .venv/bin/python simple_guess.py

When it's available: ERCOT posts a day's prices around 1:30 PM the day before.
A price from 7 days earlier has been public for more than 6 days by the 10 AM
deadline, so this guess never looks into the future.
"""

import pandas as pd

from prices import load_prices


def same_hour_earlier(zones, days, columns):
    """Look up columns for the same zone and clock hour, some days earlier.

    The result lines up with the rows of zones. It is blank (NaN) when that
    hour doesn't exist, such as 2 AM on the spring day that skips it.
    """
    # The time a clock on the wall in Texas would show, with no UTC offset.
    # Subtracting whole days from it always lands on the same clock hour.
    clock_time = zones["Interval Start"].dt.tz_localize(None)

    # The rows to look up. In fall, 1 AM happens twice, so keep the first one.
    earlier = zones.assign(clock_time=clock_time).sort_values("Interval Start")
    earlier = earlier.drop_duplicates(["Location", "clock_time"], keep="first")
    earlier = earlier.set_index(["Location", "clock_time"])[columns]

    wanted = pd.MultiIndex.from_arrays(
        [zones["Location"], clock_time - pd.DateOffset(days=days)]
    )
    return earlier.reindex(wanted).set_axis(zones.index)


def load_zones_only(prices):
    """Keep the 8 load zones, in time order."""
    zones = prices[prices["Location Type"] == "Load Zone"]
    return zones.sort_values(["Interval Start", "Location"], ignore_index=True)


def add_simple_guess(prices):
    """Return the load zone prices with a "Simple Guess" column added."""
    zones = load_zones_only(prices)
    zones["Simple Guess"] = same_hour_earlier(zones, 7, ["SPP"])["SPP"]
    return zones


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
