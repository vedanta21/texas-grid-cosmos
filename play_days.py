"""Make the hidden days for Make a Market.

Usage: .venv/bin/python play_days.py   (checks how often the likely ranges hold)

In this game a contract pays one day's average real-time price in one zone. The day
plays out in turns of 3 hours, and after each turn its real prices come in. The auction's
prices for the whole day are there from the start, and so is a likely range: where the
day's average could still land. It shrinks as the hours come in.

What's known, and when:
  the auction's prices         about 1:30 PM the day before
  Polaris's forecast           made with what was known by 10 AM the day before
  yesterday's real prices      each one when its hour ends, so all of them by midnight
  the likely range             at the start of each turn, from the 90 days before and from
                               the hours of this day that are already over

A day that lacks any of its prices is left out. Nothing is ever filled in.
"""

import math

import numpy as np
import pandas as pd

from bot import CHOOSING_START, FORECASTS_FILE, TEST_START, squeeze, unsqueeze
from export_bot_data import SCHEMA_VERSION
from places import CITIES
from prices import TEXAS_TIME, load_prices, load_realtime, read_with_times
from ranges import PROMISE, middle_misses
from simple_guess import load_zones_only, same_hour_earlier
from site_files import numbers, save

HOURS_EACH = 3
TURNS = 24 // HOURS_EACH

# Chosen on 2024 and the practice year, from 30, 60, 90 and 180 days.
DAYS_BACK = 90
FEWEST_DAYS = 60  # don't trust a range that comes from fewer than this

SEED = 2026
PRICES = ["Auction", "Real Time", "Polaris", "Yesterday"]
ONE_DAY = pd.Timedelta(days=1)

# The year that also chose the bot's settings. The year after it is the bot's own test, so no
# game uses it.
PRACTICE = (CHOOSING_START, f"{pd.Timestamp(TEST_START) - ONE_DAY:%Y-%m-%d}")


# --- The prices ---


def zone_hours(prices, real_time, forecasts):
    """One row for each zone and hour: the auction's price, the real one, and what Polaris said."""
    table = load_zones_only(prices)[["Interval Start", "Location", "SPP"]].rename(columns={"SPP": "Auction"})
    said = forecasts[["Interval Start", "Location", "Forecast"]].rename(columns={"Forecast": "Polaris"})
    for more in (real_time, said):
        table = table.merge(more, on=["Interval Start", "Location"], how="left")
    return finish(table)


def finish(table):
    """Add yesterday's real price at the same clock hour, and the day and turn of each hour."""
    clock = table["Interval Start"].dt.tz_localize(None)
    return table.assign(
        Yesterday=same_hour_earlier(table, 1, ["Real Time"])["Real Time"],
        Day=clock.dt.normalize(), Hour=clock.dt.hour, Turn=clock.dt.hour // HOURS_EACH,
    )


# --- The likely range ---


def likely_ranges(table):
    """Where each day's average could still land, at the start of each turn.

    At any moment the average is made of hours that are over, whose prices are known, and
    hours to come. The auction's prices are the market's own guess at those. So look at the
    90 days before this one: from the same turn on, how far from the auction's average did
    the rest of each day land? Drop the most extreme tenth at each end, and add what's left
    to this day's auction prices.

    Misses are measured on squeezed prices, so an expensive day gets a wider range. The
    result has a row for each zone and day, and a column for each end and turn.
    """
    days = table.groupby(["Day", "Location"])
    hours, columns = days.size(), {}
    for turn in range(TURNS):
        to_come = table["Turn"] >= turn
        rest = table[to_come].groupby(["Day", "Location"])
        left, auction = rest.size(), squeeze(rest["Auction"].mean())
        # min_count: with any price missing, the whole day teaches nothing.
        real = rest["Real Time"].agg(lambda prices: prices.sum(min_count=len(prices)) / len(prices))
        lowest, highest = past_misses((squeeze(real) - auction).unstack())
        over = table["Real Time"].where(~to_come, 0).groupby([table["Day"], table["Location"]]).sum(min_count=1)
        for end, miss in {"Low": lowest, "High": highest}.items():
            at_the_end = unsqueeze(auction + miss.reindex(auction.index.get_level_values("Day")).to_numpy())
            columns[end, turn] = (over + left * at_the_end) / hours
    return pd.DataFrame(columns)


def past_misses(misses):
    """For each day, the lowest and highest miss of the 90 days before it, without the extremes.

    misses has a row for each day and a column for each zone. A day never sees its own row.
    """
    days, values = misses.index, misses.to_numpy()
    ends = pd.DataFrame(np.nan, index=days, columns=["Low", "High"])
    for i, day in enumerate(days):
        past = values[days.searchsorted(day - DAYS_BACK * ONE_DAY) : i]
        past = past[~np.isnan(past).any(axis=1)]
        if len(past) >= FEWEST_DAYS:
            ends.loc[day] = middle_misses(past.ravel())
    return ends["Low"], ends["High"]


# --- The days ---


def make_days(table, first, last):
    """Every playable day from first to last, ready for the site."""
    ranges = likely_ranges(table)
    chosen = []
    for day, rows in table[table["Day"].between(first, last)].groupby("Day"):
        zone = zone_of(day, rows["Location"].unique())
        hours = rows[rows["Location"] == zone].sort_values("Interval Start")
        likely = ranges.loc[(day, zone)]
        if len(hours) != hours_in(day) or hours[PRICES].isna().any(axis=None) or likely.isna().any():
            continue
        entry = {"day": f"{day:%Y-%m-%d}", "zone": zone}
        if len(hours) != 24:
            entry["clock"] = hours["Hour"].tolist()  # a clock change: 2 AM is missing, or 1 AM happens twice
        entry |= {name: numbers(hours[column]) for name, column in zip(["auction", "real", "polaris", "yesterday"], PRICES)}
        chosen.append(entry | {"low": numbers(likely["Low"]), "high": numbers(likely["High"])})
    return chosen


def zone_of(day, zones):
    """The zone that's played on this day. The same day always gets the same one, in every game."""
    return sorted(zones)[np.random.default_rng([SEED, day.toordinal()]).integers(len(zones))]


def hours_in(day):
    """23 when the clocks go forward, 25 when they go back, and 24 on every other day."""
    start, end = (moment.tz_localize(TEXAS_TIME) for moment in (day, day + ONE_DAY))
    return round((end - start) / pd.Timedelta(hours=1))


def check_days(days, first, last, zones):
    """Stop with an error if a hidden day breaks a rule the game relies on."""
    names = [entry["day"] for entry in days]
    if names != sorted(set(names)):
        raise ValueError("The hidden days are out of order, or one is there twice.")
    for entry in days:
        def problem(text):
            raise ValueError(f"{entry['day']}: {text}")

        if not first <= entry["day"] <= last:
            problem(f"this day isn't between {first} and {last}")
        if entry["zone"] not in zones:
            problem(f"no such zone as {entry['zone']}")
        clock = entry.get("clock", list(range(24)))
        if len(clock) != hours_in(pd.Timestamp(entry["day"])):
            problem(f"it has {len(clock)} hours")
        if clock != sorted(clock) or {hour // HOURS_EACH for hour in clock} != set(range(TURNS)):
            problem("its hours don't fill every turn")
        for name, length in {"auction": len(clock), "real": len(clock), "polaris": len(clock), "yesterday": len(clock), "low": TURNS, "high": TURNS}.items():
            values = entry[name]
            if len(values) != length or not all(value is not None and math.isfinite(value) for value in values):
                problem(f"{name} should have {length} prices, with no blanks")
        if not all(low <= high for low, high in zip(entry["low"], entry["high"])):
            problem("a likely range is upside down")


def export_play(prices, real_time, forecasts, folder):
    """Write play.json. Return how many days it has."""
    first, last = PRACTICE
    days = make_days(zone_hours(prices, real_time, forecasts), first, last)
    check_days(days, first, last, CITIES)
    save({"schema_version": SCHEMA_VERSION, "first": first, "last": last, "days": days}, folder / "play.json")
    return len(days)


# --- Checking the likely ranges ---


def how_often_they_held(table, first, last):
    """For each turn: the share of days whose real average landed in the range, and its usual width."""
    ranges = likely_ranges(table)
    real = table.groupby(["Day", "Location"])["Real Time"].agg(lambda prices: prices.mean(skipna=False))
    ready = ranges.notna().all(axis=1) & real.notna()
    ready &= ranges.index.get_level_values("Day").to_series().between(first, last).to_numpy()
    ranges, real = ranges[ready], real[ready]
    rows = {}
    for turn in range(TURNS):
        low, high = ranges["Low", turn], ranges["High", turn]
        rows[turn + 1] = {
            "held": real.between(low, high).mean(), "below it": (real < low).mean(), "above it": (real > high).mean(),
            "usual width": (high - low).median(),
        }
    return pd.DataFrame(rows).T, len(real)


def main():
    table = zone_hours(load_prices(), load_realtime(), read_with_times(FORECASTS_FILE, ["Interval Start"]))
    first, last = PRACTICE
    result, count = how_often_they_held(table, first, last)
    print(f"The likely range should hold a day's real average {PROMISE:.0%} of the time, at every turn.")
    print(f"\n{first} to {last}: {count:,} days, counting each zone, and {len(make_days(table, first, last))} of them picked for the game")
    print(result.to_string(formatters={"usual width": "${:.2f}".format} | {name: "{:.1%}".format for name in result if name != "usual width"}))


if __name__ == "__main__":
    main()
