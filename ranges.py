"""Give each forecast a likely range, and check that it holds as often as it claims.

Usage: .venv/bin/python ranges.py

A likely range should hold the real price 8 times out of 10. It's built from the bot's
own misses over the 14 days before, at the same hour and the hours on either side. That
makes 42 misses. Sort them and drop the 3 lowest and the 3 highest. The forecast plus
the lowest miss left is the bottom of the range, and the forecast plus the highest is
the top.

Why that should work: 42 sorted numbers leave 43 places where the next one could land,
counting both ends. If the next miss is like the last 42, every place is equally likely,
and the range covers 35 of the 43, or 81%. This is called conformal prediction. It only
works while tomorrow is like the past two weeks, so main() checks it on real prices.

Everything here is known in time. The newest misses are from the day before the forecast
day. That day's prices were posted the afternoon before it, about 20 hours before the
deadline, and its forecast was made earlier still.
"""

import numpy as np
import pandas as pd

from bot import FORECASTS_FILE, TEST_END, TEST_START, squeeze, unsqueeze
from bot_report import add_simple_guesses, keep_shared_hours
from prices import load_prices, read_with_times
from score_report import mark_expensive

PROMISE = 0.8  # the share of real prices a range should hold
DAYS_BACK = 14
SIDES = (-1, 0, 1)  # the hour before, the hour itself and the hour after
FEWEST_MISSES = 30  # don't trust a range that comes from fewer than this


def middle_misses(past):
    """The lowest and highest miss left after dropping the same few at each end."""
    past = np.sort(past)
    places = len(past) + 1
    dropped = int(places * (1 - PROMISE) / 2 + 1e-9) - 1  # the tiny extra undoes rounding
    return past[dropped], past[-1 - dropped]


def add_ranges(table, guess="Forecast"):
    """Add each forecast's likely range, as "Low" and "High".

    Each one uses only misses from days before its own, so every row of a day could be
    worked out before that day's deadline. Misses are measured on squeezed prices, so
    an expensive hour gets a wider range.
    """
    clock = table["Interval Start"].dt.tz_localize(None)
    day, hour = clock.dt.normalize().to_numpy(), clock.dt.hour.to_numpy()
    said = squeeze(table[guess].to_numpy(dtype=float))
    miss = squeeze(table["SPP"].to_numpy(dtype=float)) - said
    low, high = np.full(len(table), np.nan), np.full(len(table), np.nan)

    for zone in table.groupby("Location").indices.values():
        zone = zone[np.argsort(day[zone], kind="stable")]
        known = zone[~np.isnan(miss[zone])]
        for each in range(24):
            rows = zone[hour[zone] == each]
            near = known[np.isin(hour[known], [(each + side) % 24 for side in SIDES])]
            first = np.searchsorted(day[near], day[rows] - np.timedelta64(DAYS_BACK, "D"))
            end = np.searchsorted(day[near], day[rows])  # stops before the day itself
            for row, a, b in zip(rows, first, end):
                if b - a >= FEWEST_MISSES:
                    low[row], high[row] = middle_misses(miss[near[a:b]])

    # After two weeks of misses on the same side, the forecast itself could be left out
    # of its own range. Stretch the range to include it. np.minimum keeps blanks blank.
    low, high = np.minimum(low, 0), np.maximum(high, 0)
    return table.assign(Low=unsqueeze(said + low), High=unsqueeze(said + high))


def held(table):
    """True for each real price that landed in its likely range.

    Prices come in whole cents, and so do the ranges people see. So $22.90 is inside
    a range that starts at $22.901, because the site shows that as $22.90.
    """
    return table["SPP"].between(table["Low"].round(2), table["High"].round(2))


def load_both_years():
    """Two years of forecasts and simple guesses, on the hours where all are known."""
    return keep_shared_hours(add_simple_guesses(read_with_times(FORECASTS_FILE, ["Interval Start"]), load_prices()))


def describe(table, rival):
    """Print how often the ranges held, and how wide they had to be."""
    inside = held(table)
    below = (table["SPP"] < table["Low"].round(2)).mean()
    print(f"  Held {inside.mean():.1%} of {len(table):,} prices. {below:.1%} were below it and {1 - below - inside.mean():.1%} above.")
    expensive = mark_expensive(table)
    print(f"  Normal hours: {inside[~expensive].mean():.1%}. Expensive hours, the top 5%: {inside[expensive].mean():.1%}.")
    groups = {
        "month": table["Interval Start"].dt.strftime("%Y-%m"),
        "zone": table["Location"],
        "hour": table["Interval Start"].dt.hour,
    }
    for name, group in groups.items():
        by = inside.groupby(group).mean()
        print(f"  By {name}, from {by.min():.0%} ({by.idxmin()}) to {by.max():.0%} ({by.idxmax()}).")
    width, rival_width = (one["High"] - one["Low"] for one in (table, rival))
    print(f"  Half the ranges were narrower than ${width.median():.2f}. The average was ${width.mean():.2f}.")
    print(
        f"  Built around yesterday's price instead, they held {held(rival).mean():.1%}, "
        f"with half narrower than ${rival_width.median():.2f} and an average of ${rival_width.mean():.2f}."
    )


def main():
    both = load_both_years()
    bot, yesterday = add_ranges(both), add_ranges(both, "Yesterday")
    in_test = both["Interval Start"].dt.strftime("%Y-%m-%d").between(TEST_START, TEST_END)
    ready = bot["Low"].notna() & yesterday["Low"].notna()  # the first two weeks have no past misses yet
    print(f"A likely range should hold the real price {PROMISE:.0%} of the time.\n")
    print("The year before the test, which DAYS_BACK and SIDES were chosen on")
    describe(bot[ready & ~in_test].reset_index(drop=True), yesterday[ready & ~in_test].reset_index(drop=True))
    print(f"\nThe test, {TEST_START} to {TEST_END}")
    describe(bot[ready & in_test].reset_index(drop=True), yesterday[ready & in_test].reset_index(drop=True))


if __name__ == "__main__":
    main()
