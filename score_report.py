"""Score the simple guess over the last 12 months, by load zone and month.

Usage: .venv/bin/python score_report.py
"""

import pandas as pd

from prices import load_prices
from score import mean_absolute_error, relative_error
from simple_guess import add_simple_guess

EXPENSIVE_SHARE = 0.05


def last_12_months(table):
    """Keep the 12 months that end with the last day in the table."""
    end = table["Interval Start"].max().normalize() + pd.DateOffset(days=1)
    start = end - pd.DateOffset(years=1)
    return table[table["Interval Start"] >= start]


def mark_expensive(table):
    """Say which hours are in each zone's most expensive 5%, by real price.

    This is only for grading. It uses the real prices, so it must never be an
    input to a forecast.
    """
    cutoff = table.groupby("Location")["SPP"].transform(
        lambda prices: prices.quantile(1 - EXPENSIVE_SHARE)
    )
    return table["SPP"] > cutoff


def compare_forecasts(actual, model, simple_guess):
    """Grade two forecasts on the same hours.

    pandas skips blanks when it averages. Without this step, a forecast that is
    blank in a hard hour would dodge that hour while the other one is graded.
    """
    usable = actual.notna() & model.notna() & simple_guess.notna()
    actual, model, simple_guess = actual[usable], model[usable], simple_guess[usable]
    return {
        "hours": int(usable.sum()),
        "model error": mean_absolute_error(actual, model),
        "simple guess error": mean_absolute_error(actual, simple_guess),
        "relative error": relative_error(actual, model, simple_guess),
    }


def error_table(table):
    """Return the simple guess's error in $/MWh: a row per month, a column per zone."""
    table = table.dropna(subset=["SPP", "Simple Guess"])
    month = table["Interval Start"].dt.strftime("%Y-%m").rename("Month")

    def error(rows):
        return mean_absolute_error(rows["SPP"], rows["Simple Guess"])

    columns = ["SPP", "Simple Guess"]
    by_month = table.groupby([month, "Location"])[columns].apply(error).unstack()
    # Average over the hours, not over the months, so short months count less.
    by_month.loc["All"] = table.groupby("Location")[columns].apply(error)
    return by_month


def main():
    table = last_12_months(add_simple_guess(load_prices()))
    expensive = mark_expensive(table)

    first, last = table["Interval Start"].min(), table["Interval Start"].max()
    print(f"Simple guess, {first:%Y-%m-%d} to {last:%Y-%m-%d}")
    print("Average miss in $/MWh. A dash means there were no such hours.")

    for title, rows in [
        ("All hours", table),
        ("Normal hours (cheapest 95% in each zone)", table[~expensive]),
        ("Expensive hours (top 5% in each zone)", table[expensive]),
    ]:
        print(f"\n{title}: {rows['Simple Guess'].notna().sum():,} zone-hours")
        print(error_table(rows).rename(columns=lambda zone: zone.removeprefix("LZ_"))
              .to_string(float_format="%.2f", na_rep="-"))

    print("\nWhere the top 5% starts, in $/MWh")
    print(table[expensive].groupby("Location")["SPP"].min().round(2).to_string())


if __name__ == "__main__":
    main()
