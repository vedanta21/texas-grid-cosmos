"""Load the saved ERCOT prices. Shared by the other scripts."""

from pathlib import Path

import pandas as pd

PRICES_FILE = Path(__file__).parent / "data" / "dam_prices.csv"
FIRST_YEAR = 2024
TEXAS_TIME = "US/Central"


def load_prices():
    prices = pd.read_csv(PRICES_FILE)

    # A CSV stores times as plain text. Texas is 6 hours behind UTC in winter
    # and 5 in summer, so read everything as UTC first, then convert.
    for column in ["Time", "Interval Start", "Interval End"]:
        prices[column] = pd.to_datetime(prices[column], utc=True).dt.tz_convert(TEXAS_TIME)

    return prices
