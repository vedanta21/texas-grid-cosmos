"""The prices and weather that come with the code, so a fresh copy can forecast right away.

frozen/ holds what was known before the live record began, and never changes: the day-ahead
prices since 2024 (prices.csv.gz), those of February 2021 for the map (uri_prices.csv.gz) and
the weather forecasts (weather.csv.gz). live_prices.csv and live_weather.csv have the days since
then. unpack() puts all of it where the downloads go, so only what's newer has to be downloaded.
freeze.py made the frozen files.
"""

import pandas as pd

from live_record import load_real, load_used_weather
from places import CITIES
from prices import DATA_DIR, PRICES_FILE, URI_FILE, WEATHER_FILE, load_prices, load_weather, read_with_times, save_table

FROZEN = DATA_DIR.parent / "frozen"
FROZEN_PRICES = FROZEN / "prices.csv.gz"
FROZEN_URI = FROZEN / "uri_prices.csv.gz"
FROZEN_WEATHER = FROZEN / "weather.csv.gz"


def unpack():
    """Fill data/ with what comes with the code. What's already there is kept, and only added to."""
    if not PRICES_FILE.exists():
        save_table(as_table(read_with_times(FROZEN_PRICES, ["Interval Start"])), PRICES_FILE)
    if not URI_FILE.exists():
        save_table(as_table(read_with_times(FROZEN_URI, ["Interval Start"])), URI_FILE)
    if not WEATHER_FILE.exists():
        save_table(read_with_times(FROZEN_WEATHER, ["Interval Start"]), WEATHER_FILE)
    add_newer(load_prices(), load_real(), as_table, "Location", PRICES_FILE)
    add_newer(load_weather(), load_used_weather(), lambda rows: rows, "Place", WEATHER_FILE)


def saved_prices():
    """Every price in the repo, as ERCOT first posted it. Unlike data/, this is the same on every computer."""
    frozen, real = read_with_times(FROZEN_PRICES, ["Interval Start"]), load_real()
    return as_table(pd.concat([frozen, real.drop(columns="Saved At")]) if len(real) else frozen)


def add_newer(saved, record, shape, order, path):
    """Add the record's lines that are newer than everything in a file."""
    if len(record) and record["Interval Start"].max() > saved["Interval Start"].max():
        newer = record[record["Interval Start"] > saved["Interval Start"].max()].drop(columns="Saved At")
        save_table(pd.concat([saved, shape(newer)]).sort_values(["Interval Start", order]), path)


def as_table(wide):
    """Turn a line per hour with a column for each zone into the shape of the downloads: a line per price."""
    table = wide.melt("Interval Start", [*CITIES], var_name="Location", value_name="SPP")
    hour = table["Interval Start"]
    table = table.assign(**{
        "Time": hour, "Interval End": hour + pd.Timedelta(hours=1), "Location Type": "Load Zone", "Market": "DAY_AHEAD_HOURLY",
    })
    table = table[["Time", "Interval Start", "Interval End", "Location", "Location Type", "Market", "SPP"]]
    return table.sort_values(["Interval Start", "Location"], ignore_index=True)


def as_lines(prices):
    """The other way around: a line per hour, with a column for each zone."""
    zones = prices[prices["Location"].isin(CITIES)]
    return zones.pivot(index="Interval Start", columns="Location", values="SPP")[[*CITIES]].reset_index()
