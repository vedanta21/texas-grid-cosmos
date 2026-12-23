"""Download ERCOT day-ahead prices from 2024 through today into one file.

Usage: .venv/bin/python download_prices.py
"""

import os

import certifi
import pandas as pd
from gridstatus import Ercot, Markets, NoDataFoundException

from prices import FIRST_YEAR, PRICES_FILE, TEXAS_TIME

REGION_TYPES = ["Load Zone", "Trading Hub"]


def main():
    # Python from python.org has no list of trusted websites' certificates, so
    # secure downloads can fail. Point it at the standard list from certifi.
    os.environ.setdefault("SSL_CERT_FILE", certifi.where())

    ercot = Ercot()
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
    day = parts[-1]["Interval End"].max()
    while day <= today:
        daily = ercot.get_spp(date=day, market=Markets.DAY_AHEAD_HOURLY)
        parts.append(daily[daily["Location Type"].isin(REGION_TYPES)])
        print(f"Added {day:%Y-%m-%d} from the daily report")
        day += pd.DateOffset(days=1)

    prices = pd.concat(parts).sort_values(["Interval Start", "Location"])
    PRICES_FILE.parent.mkdir(exist_ok=True)
    prices.to_csv(PRICES_FILE, index=False)
    print(f"Saved {len(prices):,} rows to {PRICES_FILE}")


if __name__ == "__main__":
    main()
