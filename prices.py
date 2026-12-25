"""Load the saved prices and weather forecasts. Shared by the other scripts."""

import os
import warnings
from contextlib import contextmanager
from pathlib import Path

import pandas as pd

# pandas 2.3.3 triggers this inside its own code. Our versions are pinned.
warnings.filterwarnings("ignore", "The 'generic' unit for NumPy timedelta", DeprecationWarning)

DATA_DIR = Path(__file__).parent / "data"
PRICES_FILE = DATA_DIR / "dam_prices.csv"
WEATHER_FILE = DATA_DIR / "weather_forecasts.csv"
POWER_FILE = DATA_DIR / "power.csv"  # what Texas really used, and what wind and sun really gave
POWER_FORECASTS_FILE = DATA_DIR / "power_forecasts.csv"  # what power.py expected of them
URI_FILE = DATA_DIR / "uri_prices.csv"  # February 2021, for the website only
REALTIME_FILE = DATA_DIR / "realtime_prices.csv"  # for comparing only; Polaris never sees them
QUARTERS_FILE = DATA_DIR / "realtime_quarters.csv"  # the same prices every 15 minutes, for the Desk
FIRST_YEAR = 2024
TEXAS_TIME = "US/Central"


def texas_now():
    return pd.Timestamp.now(tz=TEXAS_TIME)


def load_prices():
    return read_with_times(PRICES_FILE, ["Time", "Interval Start", "Interval End"])


def load_weather():
    return read_with_times(WEATHER_FILE, ["Interval Start"])


def load_power():
    return read_with_times(POWER_FILE, ["Interval Start"])


def load_power_forecasts():
    made_from = max(path.stat().st_mtime for path in (WEATHER_FILE, POWER_FILE))
    if not POWER_FORECASTS_FILE.exists() or POWER_FORECASTS_FILE.stat().st_mtime < made_from:
        raise SystemExit("There's newer weather or newer power readings. Run this first: .venv/bin/python power.py")
    return read_with_times(POWER_FORECASTS_FILE, ["Interval Start", "Known At"])


def load_realtime():
    return read_with_times(REALTIME_FILE, ["Interval Start"])


def load_quarters():
    return read_with_times(QUARTERS_FILE, ["Interval Start"])


@contextmanager
def swapped_in(path):
    """Give a second file to write to, then swap it in for the first.

    It works like open(): `with swapped_in(path) as fresh:`, and then write to fresh. If the
    script is interrupted halfway, the old file is still there in one piece. The second
    file's name has the running program's number in it, so two runs at once don't share it.
    """
    path.parent.mkdir(exist_ok=True)
    fresh = path.with_name(f"{path.name}.{os.getpid()}.new")
    try:
        yield fresh
        fresh.replace(path)
    finally:
        fresh.unlink(missing_ok=True)  # it's only still there if something went wrong


def save_table(table, path):
    """Write a CSV in one piece."""
    with swapped_in(path) as fresh:
        table.to_csv(fresh, index=False)


def read_with_times(path, time_columns):
    table = pd.read_csv(path)

    # A CSV stores times as plain text. Texas is 6 hours behind UTC in winter
    # and 5 in summer, so read everything as UTC first, then convert.
    for column in time_columns:
        table[column] = pd.to_datetime(table[column], utc=True).dt.tz_convert(TEXAS_TIME)

    return table
