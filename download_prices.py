"""Download ERCOT day-ahead prices from 2024 through today into one file.

Usage: .venv/bin/python download_prices.py

Tomorrow's prices are added too, once ERCOT has posted them (about 1:30 PM).
"""

import logging
import os
import socket
from functools import partialmethod

import certifi
import pandas as pd
import requests
from gridstatus import Ercot, Markets, NoDataFoundException

from prices import FIRST_YEAR, PRICES_FILE, load_prices, save_table, texas_now

REGION_TYPES = ["Load Zone", "Trading Hub"]
STUCK_SECONDS = 60  # give up on a download that sends nothing for this long
ORIGINAL_REQUEST = requests.Session.request


def connect():
    # Python from python.org has no list of trusted websites' certificates, so
    # secure downloads can fail. Point it at the standard list from certifi.
    os.environ.setdefault("SSL_CERT_FILE", certifi.where())
    # The library notes down every page it visits. Keep only its warnings and errors.
    logging.getLogger("gridstatus").setLevel(logging.WARNING)
    # It would wait forever for a page that never comes. It downloads in two ways, so tell both.
    socket.setdefaulttimeout(STUCK_SECONDS)
    requests.Session.request = partialmethod(ORIGINAL_REQUEST, timeout=STUCK_SECONDS)
    return Ercot()


def download_day(ercot, day):
    """One day's prices from the daily reports, or None if they aren't out.

    The library finds a report by the date it came out, normally the day before. One that
    came out after midnight is a date later, together with the next day's.
    """
    for listed in (day, day + pd.DateOffset(days=1)):
        try:
            daily = ercot.get_spp(date=listed, market=Markets.DAY_AHEAD_HOURLY)
        except NoDataFoundException:
            continue
        daily = daily[daily["Interval Start"].dt.normalize() == day].drop_duplicates()
        if daily.duplicated(["Interval Start", "Location"]).any():
            print(f"ERCOT posted two versions of {day:%Y-%m-%d}. Run download_prices.py next week for the final prices.")
            daily = daily.drop_duplicates(["Interval Start", "Location"])
        if len(daily):
            return daily
    return None


def download_days(ercot, day):
    """Download the daily reports from one day through today, and tomorrow's if it's out."""
    today = texas_now().normalize()
    parts = []
    while day <= today + pd.DateOffset(days=1):
        daily = download_day(ercot, day)
        if daily is None:
            if day <= today:
                raise NoDataFoundException(f"ERCOT has no day-ahead prices for {day:%Y-%m-%d}, and they should be out.")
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
    if first_missing < texas_now() - pd.Timedelta(days=7):
        main()  # daily reports don't stay up forever, so use the yearly files
        return
    new = download_days(connect(), first_missing)
    if new:
        save_prices([prices, *new])


def main():
    ercot = connect()
    today = texas_now().normalize()

    # Any other error stops the script here, before anything is saved.
    parts = []
    for year in range(FIRST_YEAR, today.year + 1):
        try:
            table = ercot.get_dam_spp(year)
        except NoDataFoundException:
            # Early in January the new year's file may not exist yet. The daily
            # reports below cover it. A finished year must have a file.
            if year < today.year:
                raise
            break
        # Or it exists before last year's is finished. Then the daily reports have to fill
        # the days in between, so they cover the new year too.
        if parts and not table["Interval Start"].min() <= parts[-1]["Interval End"].max():
            print(f"Left out the {year} file, because the one before it isn't finished")
            break
        parts.append(table)

    # This year's file runs a few days behind, so add the days it lacks.
    save_prices(parts + download_days(ercot, parts[-1]["Interval End"].max()))


if __name__ == "__main__":
    main()
