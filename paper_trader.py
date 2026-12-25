"""The Paper Trader: sell power in the auction, and buy it back at the real-time price.

Usage: .venv/bin/python paper_trader.py

This tests one simple idea on the past, with play money. For every hour of every day, sell
1 megawatt-hour in the auction, spread evenly over the 8 load zones. Then buy it back at
the real-time price. An hour makes the auction's price minus the real-time price, averaged
over the zones, and a day makes what its hours make, added up.

The idea does the same thing every day. It uses no forecast and chooses nothing, so there's
nothing it could peek at. For the record, the auction's prices come out about 1:30 PM the
day before, and each real-time price when its hour ends.

A day that lacks any of its prices is left out. Nothing is ever filled in.
"""

import numpy as np
import pandas as pd

from export_bot_data import SCHEMA_VERSION
from play_days import hours_in
from prices import load_prices, load_realtime
from simple_guess import load_zones_only
from site_files import SITE_DATA, numbers, save

STORM = ("2026-01-23", "2026-01-31")  # the days that the page can take out


def daily_results(prices, real_time):
    """One row for each day that has all of its prices: both markets' averages, and what the idea made."""
    auction = load_zones_only(prices)[["Interval Start", "Location", "SPP"]]
    rows = auction.merge(real_time, on=["Interval Start", "Location"], validate="one_to_one").dropna()
    days = rows.groupby(rows["Interval Start"].dt.strftime("%Y-%m-%d"))
    table = days[["SPP", "Real Time"]].mean()
    # If even one zone lacks one hour's price, this comes out below the 23, 24 or 25 it should be.
    hours = days.size() / auction["Location"].nunique()
    table["Made"] = ((table["SPP"] - table["Real Time"]) * hours).round(2)
    return table[hours == [hours_in(pd.Timestamp(day)) for day in table.index]]


def export_paper(prices, real_time, folder):
    """Write paper.json, where every list has one entry per day. Return the same days as a table."""
    table = daily_results(prices, real_time)
    lost = [day for day in pd.date_range(*STORM).strftime("%Y-%m-%d") if day not in table.index]
    if lost:
        raise ValueError(f"The page can take the storm out, but these of its days lack a price: {', '.join(lost)}")
    lists = {"auction": "SPP", "real": "Real Time", "made": "Made"}
    contents = {"schema_version": SCHEMA_VERSION, "storm": STORM, "days": table.index.tolist()}
    save(contents | {name: numbers(table[column]) for name, column in lists.items()}, folder / "paper.json")
    return table


# --- A summary, to check the page against ---


def sum_up(made):
    """What a list of daily results says. The page works the same numbers out again by itself."""
    totals = np.concatenate([[0], made.cumsum()])  # before the first day, and then after each one
    falls = totals - np.maximum.accumulate(totals)  # how far each is below the highest one so far
    low = falls.argmin()
    high = totals[: low + 1].argmax()
    names = ["the start", *made.index]
    return {
        "Days": len(made),
        "Total": made.sum(),
        "Average a day": made.mean(),
        # Two standard errors: how far luck alone could easily move that average.
        "Luck": 2 * made.std() / len(made) ** 0.5,
        "Worst drop": falls[low],
        "Worst day": made.min(),
        "Dropped from": names[high],
        "Dropped to": names[low],
        "Worst day was": made.idxmin(),
    }


def dollars(amount):
    return f"{'-' if amount < 0 else ''}${abs(amount):,.2f}"


def main():
    table = export_paper(load_prices(), load_realtime(), SITE_DATA)
    made = table["Made"]
    first, last = made.index[0], made.index[-1]
    in_storm = (made.index >= STORM[0]) & (made.index <= STORM[1])

    parts = {"All days": made.index >= first}
    parts |= {year: made.index.str.startswith(year) for year in made.index.str[:4].unique()}
    parts["Last 12 months"] = made.index > f"{pd.Timestamp(last) - pd.DateOffset(years=1):%Y-%m-%d}"
    names, rows = [], []
    for name, part in parts.items():
        names.append(name)
        rows.append(sum_up(made[part]))
        if (part & in_storm).any():
            names.append("  without the storm")
            rows.append(sum_up(made[part & ~in_storm]))

    print("Sell 1 megawatt-hour in the auction for every hour, and buy it back at the real-time price.\n")
    money = ["Total", "Average a day", "Luck", "Worst drop", "Worst day"]
    print(pd.DataFrame(rows, index=names).to_string(formatters=dict.fromkeys(money, dollars)))
    missing = (pd.Timestamp(last) - pd.Timestamp(first)).days + 1 - len(made)
    print(f"\n{first} to {last}. Days left out because a price is missing: {missing}")
    storm, total = made[in_storm].sum(), made.sum()
    print(f"The storm's {in_storm.sum()} days, {STORM[0]} to {STORM[1]}, made {dollars(storm)} of {dollars(total)}: {storm / total:.1%}")
    for name, day in {"Best": made.idxmax(), "Worst": made.idxmin()}.items():
        sold, paid, result = (dollars(amount) for amount in table.loc[day])
        print(f"{name} day: {day}. The auction averaged {sold} and real time {paid}, so it made {result}.")


if __name__ == "__main__":
    main()
