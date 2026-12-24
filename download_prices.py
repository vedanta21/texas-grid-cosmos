"""Download ERCOT day-ahead prices from 2024 through today into one file.

Usage: .venv/bin/python download_prices.py

Tomorrow's prices are added too, once ERCOT has posted them (about 1:30 PM).
"""

import logging
import os

import certifi
import pandas as pd
from gridstatus import Ercot, Markets, NoDataFoundException

from prices import FIRST_YEAR, PRICES_FILE, TEXAS_TIME, load_prices, save_table

REGION_TYPES = ["Load Zone", "Trading Hub"]


def connect():
    # Python from python.org has no list of trusted websites' certificates, so
    # secure downloads can fail. Point it at the standard list from certifi.
    os.environ.setdefault("SSL_CERT_FILE", certifi.where())
    # The library notes down every page it visits. Keep only its warnings and errors.
    logging.getLogger("gridstatus").setLevel(logging.WARNING)
    return Ercot()


def download_days(ercot, day):
    """Download the daily reports from one day through today, and tomorrow's if it's out."""
    today = pd.Timestamp.now(tz=TEXAS_TIME).normalize()
    parts = []
    while day <= today + pd.DateOffset(days=1):
        try:
            daily = ercot.get_spp(date=day, market=Markets.DAY_AHEAD_HOURLY)
        except NoDataFoundException:
            if day <= today:
                raise  # these were posted yesterday or earlier, so they must exist
            print(f"{day:%Y-%m-%d} isn't posted yet")
            break
        parts.append(daily[daily["Location Type"].isin(REGION_TYPES)])
        print(f"Added {day:%Y-%m-%d} from the daily report")
        day += pd.DateOffset(days=1)
    return parts


def save_prices(parts):
    prices = pd.concat(parts).sort_values(["Interval Start", "Location"])
    save_table(prices, PRICES_FILE)
    print(f"Saved {len(prices):,} rows to {PRICES_FILE}")


def add_new_days():
    """Add only the days the saved file is missing. Much faster than starting over."""
    prices = load_prices()
    first_missing = prices["Interval End"].max()
    if first_missing < pd.Timestamp.now(tz=TEXAS_TIME) - pd.Timedelta(days=7):
        main()  # daily reports don't stay up forever, so use the yearly files
        return
    new = download_days(connect(), first_missing)
    if new:
        save_prices([prices, *new])


def main():
    ercot = connect()
    today = pd.Timestamp.now(tz=TEXAS_TIME).normalize()

    # Any other error stops the script here, before anything is saved.
    parts = []
    for year in range(FIRST_YEAR, today.year + 1):
        try:
            parts.append(ercot.get_dam_spp(year))
        except NoDataFoundException:
            # Early in January the new year's file may not exist yet. The daily
            # reports below cover it. A finished year must have a file.
            if year < today.year:
                raise

    # This year's file runs a few days behind, so add the days it lacks.
    save_prices(parts + download_days(ercot, parts[-1]["Interval End"].max()))


if __name__ == "__main__":
    main()
