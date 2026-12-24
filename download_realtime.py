"""Download ERCOT's real-time prices from 2024 on, averaged to whole hours.

Usage: .venv/bin/python download_realtime.py

The auction sets each hour's price the day before. On the day itself, the real-time
market sets a new one every 15 minutes, for the power people really use. Polaris never
sees these prices. They're only for comparing, in realtime.py.

ERCOT's yearly file runs a few days behind, so the newest days are missing until you run
this again.
"""

import pandas as pd
from gridstatus import NoDataFoundException, utils
from gridstatus.ercot import HISTORICAL_RTM_LOAD_ZONE_AND_HUB_PRICES_RTID as YEARLY_REPORT

from download_prices import connect
from places import CITIES
from prices import FIRST_YEAR, REALTIME_FILE, TEXAS_TIME, save_table

QUARTERS = 4  # each hour has four 15-minute prices


def download_year(ercot, year):
    """One year of ERCOT's own table, with its own column names."""
    document = ercot._get_document(report_type_id=YEARLY_REPORT, constructed_name_contains=f"{year}.zip")
    months = pd.read_excel(utils.get_zip_file(document.url), sheet_name=None)
    return pd.concat(months.values(), ignore_index=True)


def hourly_prices(ercot, table):
    """Average each hour's four prices, for the 8 load zones.

    ERCOT gives every zone two prices: a plain one, marked LZ, and one weighted by how
    much energy was used, marked LZEW. They're half a cent apart on average, and we use
    the plain one. (gridstatus can load these files by itself, but it drops the marks.)
    """
    plain = table[(table["Settlement Point Type"] == "LZ") & table["Settlement Point Name"].isin(CITIES)]
    quarters = ercot.parse_doc(plain.copy())
    # Round down in UTC, where no hour ever happens twice.
    hour = quarters["Interval Start"].dt.tz_convert("UTC").dt.floor("h").dt.tz_convert(TEXAS_TIME)
    grouped = quarters.groupby([hour, "Settlement Point Name"])["Settlement Point Price"]
    hourly = grouped.agg(["mean", "count"]).reset_index()
    hourly.columns = ["Interval Start", "Location", "Real Time", "Quarters"]
    if (hourly["Quarters"] > QUARTERS).any():
        raise ValueError("Some hours have more than four 15-minute prices.")
    # An hour that lacks one of its prices is left out. Nothing is ever filled in.
    hourly = hourly[hourly["Quarters"] == QUARTERS].drop(columns="Quarters")
    return hourly.round({"Real Time": 4})


def report_gaps(prices):
    """Say which hours between the first and the last are missing for any zone."""
    times = prices["Interval Start"]
    expected = pd.date_range(times.min(), times.max(), freq="h")
    counts = prices.groupby("Interval Start").size().reindex(expected, fill_value=0)
    short = counts[counts != len(CITIES)]
    print(f"Hours expected: {len(expected):,} x {len(CITIES)} zones, from {times.min()} to {times.max()}")
    print(f"Hours missing a zone: {len(short)}")
    for hour in short.index:
        print(f"  {hour}")


def main():
    ercot = connect()
    parts = []
    this_year = pd.Timestamp.now(tz=TEXAS_TIME).year
    for year in range(FIRST_YEAR, this_year + 1):
        try:
            table = download_year(ercot, year)
        except NoDataFoundException:
            if year < this_year:
                raise  # a finished year must have a file
            print(f"{year}'s file isn't posted yet")
            continue
        parts.append(hourly_prices(ercot, table))
        print(f"{year} done", flush=True)

    prices = pd.concat(parts).sort_values(["Interval Start", "Location"], ignore_index=True)
    save_table(prices, REALTIME_FILE)
    print(f"Saved {len(prices):,} rows to {REALTIME_FILE}")
    report_gaps(prices)


if __name__ == "__main__":
    main()
