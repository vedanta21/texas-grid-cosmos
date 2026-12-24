"""Say how likely a price spike is each day, and check that the chances come true.

Usage: .venv/bin/python spikes.py

A spike here is a day when some hour costs more than $100 per megawatt-hour, nearly
three times the average price. Polaris's forecast for the dearest hour isn't enough to
call one: when it says $90, the real price tops $100 on some days and not on others.

So look at what happened before. Out of the past year's forecasts, in all 8 zones, take
the 100 whose dearest hour was closest to this one's. If 23 of those days topped $100,
the chance is about 23%. This is called a nearest-neighbor method.

Everything here is known in time. The newest day it looks at is the one before the
forecast day, and ERCOT posted those prices the afternoon before that.
"""

import numpy as np
import pandas as pd

from bot import FORECASTS_FILE, TEST_END, TEST_START, squeeze
from prices import TEXAS_TIME, load_prices, read_with_times
from simple_guess import load_zones_only

MARK = 100  # dollars per megawatt-hour
ALIKE = 100  # how many past forecasts to look at
DAYS_BACK = 365
FEWEST_PAST = 800  # zone-days, or 100 days. With fewer, the "most alike" may not be alike at all


def dearest_hours(table):
    """One row for each zone and day: its highest forecast and its highest real price.

    "Interval Start" is the day's first hour. A day whose prices aren't out has a blank Real.
    """
    day = table["Interval Start"].dt.normalize()
    days = table.groupby([day, "Location"]).agg(Said=("Forecast", "max"), Real=("SPP", "max"))
    return days.reset_index()


def add_chances(days):
    """Add each day's chance of a spike, from the past forecasts most like it.

    Forecasts are compared after squeezing, so $20 against $30 counts as further apart
    than $200 against $210. A day without real prices gets a chance but teaches nothing.
    """
    day = days["Interval Start"].dt.tz_localize(None).to_numpy()
    said = squeeze(days["Said"].to_numpy(dtype=float))
    known, spike = days["Real"].notna().to_numpy(), (days["Real"] > MARK).to_numpy()
    chance = np.full(len(days), np.nan)
    for today in np.unique(day):
        past = np.flatnonzero(known & (day < today) & (day >= today - np.timedelta64(DAYS_BACK, "D")))
        if len(past) < FEWEST_PAST:
            continue
        for row in np.flatnonzero(day == today):
            alike = past[np.argsort(np.abs(said[past] - said[row]), kind="stable")[:ALIKE]]
            # Adding one yes and one no means it's never completely certain.
            chance[row] = (spike[alike].sum() + 1) / (len(alike) + 2)
    return days.assign(Chance=chance)


def add_simple_chances(days, prices):
    """Add two rivals that never look at a forecast.

    "How Often" is the share of the past year's days that had a spike. "Like Yesterday"
    only counts the days that came after a day like yesterday, with a spike or without.
    """
    zones = load_zones_only(prices)
    spike = zones.groupby([zones["Interval Start"].dt.normalize(), "Location"])["SPP"].max().unstack() > MARK
    before = spike.shift(1, fill_value=False)

    def share(yes, out_of):  # over the past year, with one yes and one no added
        past = lambda table: table.astype(float).rolling(DAYS_BACK).sum().shift(1)
        return (past(yes) + 1) / (past(out_of) + 2)

    rivals = {
        "How Often": share(spike, spike | ~spike),
        "Like Yesterday": share(spike & before, before).where(before, share(spike & ~before, ~before)),
    }
    table = pd.concat({name: rival.stack() for name, rival in rivals.items()}, axis=1)
    return days.join(table, on=["Interval Start", "Location"])


def judge(days, column="Chance"):
    """The Brier score: the average of (chance - what happened) squared. Lower is better."""
    return float(((days[column] - (days["Real"] > MARK)) ** 2).mean())


def how_they_came_true(days):
    """Group the days by the chance they were given, and count how many had a spike."""
    group = pd.cut(days["Chance"], [0, 0.05, 0.2, 0.4, 0.6, 0.8, 1])
    table = days.assign(Happened=days["Real"] > MARK).groupby(group, observed=True)
    return table.agg(Days=("Chance", "size"), Said=("Chance", "mean"), Happened=("Happened", "mean")).reset_index(drop=True)


def in_the_test(days):
    """The days of the bot's 12-month test."""
    return days[days["Interval Start"].dt.strftime("%Y-%m-%d").between(TEST_START, TEST_END)]


def describe(days):
    print(f"  {len(days):,} zone-days. A spike came on {(days['Real'] > MARK).mean():.1%}, and Polaris said {days['Chance'].mean():.1%} on average.")
    print(
        f"  Brier score: Polaris {judge(days):.3f}, going by yesterday {judge(days, 'Like Yesterday'):.3f}, "
        f"going by how often it happens {judge(days, 'How Often'):.3f}."
    )
    print(how_they_came_true(days).to_string(formatters={"Said": "{:.1%}".format, "Happened": "{:.1%}".format}))


def main():
    forecasts = read_with_times(FORECASTS_FILE, ["Interval Start"])
    days = add_simple_chances(add_chances(dearest_hours(forecasts)), load_prices()).dropna()
    print(f"The chance that some hour of the day costs more than ${MARK} per MWh")
    print("\nThe year before the test, which ALIKE and DAYS_BACK were chosen on")
    describe(days[days["Interval Start"] < pd.Timestamp(TEST_START, tz=TEXAS_TIME)])
    print(f"\nThe test, {TEST_START} to {TEST_END}")
    describe(in_the_test(days))


if __name__ == "__main__":
    main()
