"""Load the saved ERCOT prices. Shared by the other scripts."""

from pathlib import Path

import pandas as pd

DATA_DIR = Path(__file__).parent / "data"
TEXAS_TIME = "US/Central"


def load_prices(year):
    prices = pd.read_csv(DATA_DIR / f"dam_prices_{year}.csv")

    # A CSV stores times as plain text. Texas is 6 hours behind UTC in winter
    # and 5 in summer, so read everything as UTC first, then convert.
    for column in ["Time", "Interval Start", "Interval End"]:
        prices[column] = pd.to_datetime(prices[column], utc=True).dt.tz_convert(TEXAS_TIME)

    return prices
