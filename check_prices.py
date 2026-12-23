"""Check one year of saved prices for gaps, repeats and clock-change problems.

Usage: .venv/bin/python check_prices.py 2025
"""

import sys

import pandas as pd

from prices import TEXAS_TIME, load_prices


def main():
    year = int(sys.argv[1]) if len(sys.argv) > 1 else 2025
    prices = load_prices(year)
    hours = prices["Interval Start"]

    print(f"Rows:       {len(prices):,}")
    print(f"First hour: {hours.min()}")
    print(f"Last hour:  {hours.max()}")

    print("\nRegions")
    for kind, group in prices.groupby("Location Type"):
        names = sorted(group["Location"].unique())
        print(f"  {kind} ({len(names)}): {', '.join(names)}")

    # Build the list of hours a full year should have, without looking at the
    # data. Then see which of those hours each region doesn't have.
    expected = pd.date_range(
        f"{year}-01-01", f"{year + 1}-01-01", freq="h", tz=TEXAS_TIME, inclusive="left"
    )
    missing = 0
    unexpected = 0
    for region, group in prices.groupby("Location"):
        gaps = expected.difference(group["Interval Start"])
        extras = pd.DatetimeIndex(group["Interval Start"]).difference(expected)
        missing += len(gaps)
        unexpected += len(extras)
        if len(gaps):
            print(f"  {region} is missing {len(gaps)} hours, first at {gaps[0]}")

    print(f"\nHours expected per region:    {len(expected):,}")
    print(f"Missing hours, all regions:   {missing}")
    print(f"Hours outside {year}:           {unexpected}")
    print(f"Blank prices:                 {prices['SPP'].isna().sum()}")

    # A duplicate is the same region at the same moment, listed twice.
    repeats = prices.duplicated(subset=["Interval Start", "Location"]).sum()
    print(f"Duplicate region-hours:       {repeats}")

    # Every day should have 24 hours, except the two days the clocks change.
    hours_per_day = count_hours_per_day(prices)
    print("\nDays without exactly 24 hours")
    for day, count in hours_per_day[hours_per_day != 24].items():
        print(f"  {day}: {count} hours")

    print("\nPrices in $/MWh")
    summary = prices.groupby("Location")["SPP"].agg(["mean", "median", "min", "max"])
    summary["hours below $0"] = (prices["SPP"] < 0).groupby(prices["Location"]).sum()
    print(summary.round(2).to_string())


def count_hours_per_day(prices):
    """Count the different hours that appear on each Texas calendar day."""
    unique_hours = prices["Interval Start"].drop_duplicates()
    return unique_hours.groupby(unique_hours.dt.date).count()


if __name__ == "__main__":
    main()
