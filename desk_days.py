"""Write one small file for each day that the Desk can replay.

Usage: .venv/bin/python desk_days.py   (writes only these files; export_site_data.py writes them too)

Every day comes from the practice year, and gets one zone, the same as in Make a Market. A day
that lacks a price, a forecast or a reading is left out. Nothing is ever filled in. The files
are numbered in a shuffled order, so a number says nothing about the date.

What's in a file, and when each part became known:
  auction     the auction's hourly prices, about 1:30 PM the day before
  quarters    the real price of each 15 minutes, when they end
  prices      the fair price at the start of each 15 minutes (desk_price.py), from both of those
  terms       the day's usual price and what trading costs, worked out from the auction's prices
  weather     hourly forecasts for the zone's city and for the wind country, two days before
  expected    how much power Texas should need each hour, and how much wind and sun should give:
              what power.py makes of such forecasts and of older real figures. Known by 7 AM the
              day before. A figure that wasn't known before 10 AM stops this with an error
  grid        demand, wind and solar power for each hour. Traders didn't have these real figures
              on the day itself: they're published the next morning, and the page says so
  usual       the same hour's average over the last 30 days: the forecasts up to the day before,
              and the real figures up to two days before
  setups      the Playbook's setups that fit this day and passed on the days before it (playbook.py),
              each from the minute its rule fits

index.json has what's the same for every day: how many there are, how far a typical one moves
from its 6 AM price, and which setups were tried. It's the fewest days any of them was tested on,
because the real number for a day would tell you its date.
"""

import numpy as np
import pandas as pd

from desk_price import AT_OPEN, FIRST_DAY, LAST_DAY, ONE_DAY, STOP_SLIP, add_fair_price, half_gap, load_rows
from export_bot_data import SCHEMA_VERSION
from inputs import deadline
from places import CITIES, WIND_AREAS
from play_days import SEED, hours_in, zone_of
from playbook import SETUPS, find_trades, setups_for
from prices import POWER_FORECASTS_FILE, load_power, load_weather, read_with_times
from site_files import SITE_DATA, save

MARGIN = 0.25  # the share of a contract's value that a player needs for each one
SMALLEST_MARGIN = 250  # dollars
MONTH = 30  # days that "usual" looks back on
CONTRACT = 100  # MWh, so a cent of price is a dollar for each contract

# How old the newest facts are when a day begins, in days. The forecasts for the day before are
# there, but the grid's real figures for it only come out the next morning.
NEWEST = {"weather": 1, "grid": 2}


def load_expected():
    """What power.py expected of demand, wind and solar power, in gigawatts.

    load_power_forecasts() stops when there's newer weather than that, because a forecast of tomorrow
    needs the newest. These days are long over, so nothing newer changes what was expected of them.
    And daily.py gets newer weather every day, right before it writes these files.
    """
    if not POWER_FORECASTS_FILE.exists():
        raise SystemExit("The Desk needs what was expected of wind and sun. Run this first: .venv/bin/python power.py")
    return read_with_times(POWER_FORECASTS_FILE, ["Interval Start", "Known At"])


# --- The parts of a file ---


def cents(prices):
    return [round(price * 100) for price in prices]


def terms_of(size):
    """What trading costs that day. size is the auction's average price, in dollars per MWh."""
    gap = round(half_gap(size) * 100)
    return {
        "usual": round(size * 100),
        "halfGap": gap,
        "fee": 2 * gap,  # see desk_price.py for why it's twice as much
        "slip": round(STOP_SLIP * size * 100),  # how far past its price a stop-loss usually trades
        "margin": max(50 * round(MARGIN * size * CONTRACT / 50), SMALLEST_MARGIN),
    }


def hourly_facts(weather, power):
    """What the panels show, for each zone: {part: {name: a value for every hour}}."""
    table = weather.pivot(index="Interval Start", columns="Place")
    # Sunshine is the average over the hour before its time, so the 7 AM hour gets 8 AM's.
    sun = table["Sunshine"].reindex(table.index + pd.Timedelta(hours=1)).set_axis(table.index)
    wind = table["Wind Speed"][[name for name, *_ in WIND_AREAS]].mean(axis=1, skipna=False)
    return {
        zone: {"weather": {"temperature": table["Temperature"][city], "sun": sun[city], "wind": wind}, "grid": by_name(power)}
        for zone, (city, *_) in CITIES.items()
    }


def expected_facts(expected):
    """What power.py expected, in megawatts, for all of Texas. Stop with an error if any of it came too late."""
    late = expected[~(expected["Known At"] < deadline(expected["Interval Start"]))]  # a blank time counts as late
    if len(late):
        raise ValueError(f"What was expected of {late['Interval Start'].iloc[0]} wasn't known before 10 AM the day before.")
    return {name: 1000 * hourly for name, hourly in by_name(expected).items()}


def by_name(power):
    """A table of demand, wind and solar power as {name: a value for every hour}."""
    hourly = power.set_index("Interval Start")
    return {"demand": hourly["Demand"], "wind": hourly["Wind Power"], "solar": hourly["Solar Power"]}


def usual_before(hourly, day, newest):
    """Each clock hour's average over 30 days, the last of them `newest` days before this one."""
    clock = hourly.index.tz_localize(None)
    past = hourly[(clock >= day - (newest + MONTH - 1) * ONE_DAY) & (clock < day - (newest - 1) * ONE_DAY)]
    return past.groupby(past.index.hour).mean()


# --- The files ---


def make_day(day, rows, facts, expected, trades):
    """The file for one zone's day, or None if anything in it is missing."""
    hours = rows["Interval Start"].iloc[::4]
    clock = hours.dt.hour.tolist()
    entry = {"day": f"{day:%Y-%m-%d}", "zone": rows["Location"].iloc[0]}
    if len(clock) != 24:
        entry["clock"] = clock  # a clock change: 2 AM is missing, or 1 AM happens twice
    now = {part: {name: hourly.reindex(hours) for name, hourly in columns.items()} for part, columns in {**facts, "expected": expected}.items()}
    usual = {part: {name: usual_before(hourly, day, NEWEST[part]).reindex(clock) for name, hourly in columns.items()} for part, columns in facts.items()}
    everything = [rows["Fair"], *[column for parts in (now, usual) for columns in parts.values() for column in columns.values()]]
    if any(column.isna().any() for column in everything):
        return None
    ready = [(setup.pop("left"), setup) for setup in setups_for(day, entry["zone"], trades)]
    return entry | {
        "terms": terms_of(rows["Size"].iloc[0]),
        "auction": cents(rows["Auction"].iloc[::4]),
        "quarters": cents(rows["Real Time"]),
        "prices": cents(rows["Fair"]),
        **{part: {name: whole(column) for name, column in columns.items()} for part, columns in now.items()},
        "usual": {part: {name: whole(column) for name, column in columns.items()} for part, columns in usual.items()},
        # A setup counts as matching for the hour after its rule fits, because it was tested at that moment.
        "setups": [{"from": (minute := (len(rows) - left) * 15), "to": minute + 60, **setup} for left, setup in ready],
    }


def whole(column):
    return column.round().astype(int).tolist()


def make_days(rows, weather, power, expected):
    """Every day of the practice year that has everything, in order."""
    facts, expected, trades = hourly_facts(weather, power), expected_facts(expected), find_trades(rows, weather)
    days = []
    for day, zones in rows[rows["Day"].between(FIRST_DAY, LAST_DAY)].groupby("Day"):
        zone = zone_of(day, list(CITIES))
        mine = zones[zones["Location"] == zone].sort_values("Interval Start")
        if len(mine) and (entry := make_day(day, mine, facts[zone], expected, trades)):
            days.append(entry)
    return days


def check_days(days):
    """Stop with an error if a day breaks a rule the Desk relies on."""
    names = [entry["day"] for entry in days]
    if names != sorted(set(names)) or names[0] < f"{FIRST_DAY:%Y-%m-%d}" or names[-1] > f"{LAST_DAY:%Y-%m-%d}":
        raise ValueError("The Desk's days are out of order, or outside the practice year.")
    for entry in days:
        hours = hours_in(pd.Timestamp(entry["day"]))
        lengths = {"auction": hours, "quarters": hours * 4, "prices": hours * 4}
        lists = {name: entry[name] for name in lengths} | {f"{part} {name}": values for part in ("weather", "grid", "expected") for name, values in entry[part].items()}
        for name, values in lists.items():
            if len(values) != lengths.get(name, hours) or not all(isinstance(value, int) for value in values):
                raise ValueError(f"{entry['day']}: {name} should have {lengths.get(name, hours)} whole numbers")


def usual_move(days):
    """How far the day's average ends from the 6 AM price, in cents: half of all days end further away."""
    return round(np.median([abs(np.mean(entry["quarters"]) - entry["prices"][-AT_OPEN]) for entry in days]))


def days_before_the_first(rows):
    """How many days with a fair price come before the practice year. Every day was tested on at least these."""
    return rows.loc[rows["Fair"].notna() & (rows["Day"] < FIRST_DAY), "Day"].nunique()


def export_desk(rows, weather, power, folder):
    """Write desk/index.json and desk/1.json, desk/2.json and so on. Return how many days there are."""
    days = make_days(rows, weather, power, load_expected())
    check_days(days)
    folder = folder / "desk"
    for old in folder.glob("*.json"):
        old.unlink()
    for number, i in enumerate(np.random.default_rng(SEED).permutation(len(days)), start=1):
        save({"schema_version": SCHEMA_VERSION, **days[i]}, folder / f"{number}.json")
    tested = {"names": [setup.name for setup in SETUPS.values()], "days": days_before_the_first(rows)}
    save({"schema_version": SCHEMA_VERSION, "days": len(days), "usualMove": usual_move(days), "tested": tested}, folder / "index.json")
    return len(days)


def main():
    count = export_desk(add_fair_price(load_rows()), load_weather(), load_power(), SITE_DATA)
    print(f"Saved {count} of the practice year's {(LAST_DAY - FIRST_DAY) // ONE_DAY + 1} days for the Desk")


if __name__ == "__main__":
    main()
