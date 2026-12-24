"""Load the saved prices and weather forecasts. Shared by the other scripts."""

import warnings
from pathlib import Path

import pandas as pd

# pandas 2.3.3 triggers this inside its own code. Our versions are pinned.
warnings.filterwarnings("ignore", "The 'generic' unit for NumPy timedelta", DeprecationWarning)

DATA_DIR = Path(__file__).parent / "data"
PRICES_FILE = DATA_DIR / "dam_prices.csv"
WEATHER_FILE = DATA_DIR / "weather_forecasts.csv"
URI_FILE = DATA_DIR / "uri_prices.csv"  # February 2021, for the website only
REALTIME_FILE = DATA_DIR / "realtime_prices.csv"  # for comparing only; Polaris never sees them
FIRST_YEAR = 2024
TEXAS_TIME = "US/Central"


def load_prices():
    return read_with_times(PRICES_FILE, ["Time", "Interval Start", "Interval End"])


def load_weather():
    return read_with_times(WEATHER_FILE, ["Interval Start"])


def load_realtime():
    return read_with_times(REALTIME_FILE, ["Interval Start"])


def save_table(table, path):
    """Write a CSV to a second file, then swap it in.

    If the script is interrupted halfway, the old file is still there in one piece.
    """
    path.parent.mkdir(exist_ok=True)
    fresh = path.with_name(path.name + ".new")
    table.to_csv(fresh, index=False)
    fresh.replace(path)


def read_with_times(path, time_columns):
    table = pd.read_csv(path)

    # A CSV stores times as plain text. Texas is 6 hours behind UTC in winter
    # and 5 in summer, so read everything as UTC first, then convert.
    for column in time_columns:
        table[column] = pd.to_datetime(table[column], utc=True).dt.tz_convert(TEXAS_TIME)

    return table
