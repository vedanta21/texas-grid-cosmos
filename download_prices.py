"""Download ERCOT day-ahead prices from 2024 through today into one file.

Usage: .venv/bin/python download_prices.py

Tomorrow's prices are added too, once ERCOT has posted them (about 1:30 PM).

Only whole days are saved. If ERCOT posts one with a price missing, or never posts it, that day
is asked for again for a week, and the days after it still come in.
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
DAYS_BACK = 7  # how long a missing day is asked for again. ERCOT takes the daily reports down after a month
REPORT = "DAMSPNP4190"  # what ERCOT calls the daily reports
ORIGINAL_REQUEST = requests.Session.request


class FirstPosted(Ercot):
    """If ERCOT posts a daily report twice, keep the prices that came first.

    The library puts both versions in one table and sorts it by hour alone, which mixes them.
    """

    def read_docs(self, docs, **settings):
        if not docs or not all(REPORT in doc.constructed_name for doc in docs):
            return super().read_docs(docs, **settings)
        table = super().read_docs(sorted(docs, key=lambda doc: doc.publish_date), **settings)
        return table.drop_duplicates(["Interval Start", "SettlementPoint"])


def connect():
    # Python from python.org has no list of trusted websites' certificates, so
    # secure downloads can fail. Point it at the standard list from certifi.
    os.environ.setdefault("SSL_CERT_FILE", certifi.where())
    # The library notes down every page it visits. Keep only its warnings and errors.
    logging.getLogger("gridstatus").setLevel(logging.WARNING)
    # It would wait forever for a page that never comes. It downloads in two ways, so tell both.
    socket.setdefaulttimeout(STUCK_SECONDS)
    requests.Session.request = partialmethod(ORIGINAL_REQUEST, timeout=STUCK_SECONDS)
    return FirstPosted()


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


def is_whole(daily, day, zones):
    """Whether a day has a price for every hour in every load zone, and none is blank."""
    hours = pd.date_range(day, day + pd.DateOffset(days=1), freq="h", inclusive="left")
    there = daily[daily["Location"].isin(zones) & daily["SPP"].notna()]
    if len(there) < len(hours) * len(zones):
        print(f"ERCOT's report for {day:%Y-%m-%d} has {len(there)} of its {len(hours) * len(zones)} prices, so it isn't used")
        return False
    return True


def days_to_get(prices, last):
    """The days through this one that the saved prices lack: every newer one, and any hole in the week before it."""
    days = prices["Interval Start"].dt.normalize()
    first = max(days.min(), min(days.max() + pd.DateOffset(days=1), last - pd.DateOffset(days=DAYS_BACK)))
    saved = set(days.unique())
    return [day for day in pd.date_range(first, last, freq="D") if day not in saved]


def download_days(ercot, prices):
    """Download the daily reports that the saved prices lack, through tomorrow's if it's out."""
    today = texas_now().normalize()
    zones = prices.loc[prices["Location Type"] == "Load Zone", "Location"].unique()
    parts = []
    for day in days_to_get(prices, today + pd.DateOffset(days=1)):
        daily = download_day(ercot, day)
        if daily is not None and is_whole(daily, day, zones):
            parts.append(daily[daily["Location Type"].isin(REGION_TYPES)])
            print(f"Added {day:%Y-%m-%d} from the daily report")
        elif day > today:
            print(f"{day:%Y-%m-%d} isn't posted yet")
        elif day < today - pd.DateOffset(days=1):  # it may never come, and the newer days still count
            print(f"ERCOT still has no day-ahead prices for {day:%Y-%m-%d}, so that day stays empty.")
        else:  # the next forecast can't be made without it
            raise NoDataFoundException(f"ERCOT has no day-ahead prices for {day:%Y-%m-%d}, and they should be out.")
    return parts


def save_prices(parts):
    prices = pd.concat(parts).sort_values(["Interval Start", "Location"])
    save_table(prices, PRICES_FILE)
    print(f"Saved {len(prices):,} rows to {PRICES_FILE}")


def add_new_days():
    """Add only the days the saved file is missing. Much faster than starting over."""
    prices = load_prices()
    if prices["Interval End"].max() < texas_now() - pd.Timedelta(days=DAYS_BACK):
        main()  # daily reports don't stay up forever, so use the yearly files
        return
    new = download_days(connect(), prices)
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
    save_prices(parts + download_days(ercot, pd.concat(parts)))


if __name__ == "__main__":
    main()
