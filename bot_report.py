"""Grade the bot over its 12-month test, next to two simple guesses.

Usage: .venv/bin/python bot_report.py
"""

import numpy as np
import pandas as pd

from bot import TEST_END, TEST_START, walk_forward
from inputs import build_inputs, check_no_late_inputs
from prices import load_prices, load_weather
from score import mean_absolute_error
from score_report import mark_expensive
from simple_guess import load_zones_only, same_hour_earlier

RIVALS = ["Forecast", "Last Week", "Yesterday"]


def add_simple_guesses(forecasts, prices):
    """Add the same hour's price from 7 days earlier and from 1 day earlier.

    Both were public by the deadline. Yesterday's prices, for example, were posted
    the afternoon before yesterday.
    """
    hour = ["Interval Start", "Location"]
    zones = load_zones_only(prices)[[*hour, "SPP"]]
    # Tomorrow has no prices of its own yet, but its guesses are known. So add its hours too.
    zones = zones.merge(forecasts[hour], on=hour, how="outer")
    zones["Last Week"] = same_hour_earlier(zones, 7, ["SPP"])["SPP"]
    zones["Yesterday"] = same_hour_earlier(zones, 1, ["SPP"])["SPP"]
    return forecasts.merge(zones[[*hour, "Last Week", "Yesterday"]], on=hour, how="left")


def keep_shared_hours(table):
    """Keep only hours with a real price and all three forecasts.

    pandas skips blanks when it averages. Without this, a forecast that is blank in
    a hard hour would dodge that hour while the others are graded on it.
    """
    return table.dropna(subset=["SPP", *RIVALS]).reset_index(drop=True)


def grade(table):
    """Return each forecast's average miss, for all, normal and expensive hours."""
    expensive = mark_expensive(table)
    rows = {"All hours": table, "Normal hours": table[~expensive], "Expensive hours": table[expensive]}
    return pd.DataFrame(
        {
            name: {
                "Hours": len(hours),
                **{rival: mean_absolute_error(hours["SPP"], hours[rival]) for rival in RIVALS},
            }
            for name, hours in rows.items()
        }
    ).T


def shuffle_prices(prices, seed):
    """Deal out each zone's real prices again in a random order."""
    random = np.random.default_rng(seed)
    shuffled = prices.copy()
    shuffled["SPP"] = prices.groupby("Location")["SPP"].transform(lambda p: random.permutation(p))
    return shuffled


def shuffled_check(prices, weather, first_day, last_day, seed=0):
    """Train and grade the bot on shuffled prices. Return its miss and the average's.

    With the order gone there is nothing left to learn, so the bot can't honestly
    beat guessing the average of the prices it trained on. If it does, then some
    input must be giving away the answer.
    """
    inputs, _ = build_inputs(shuffle_prices(load_zones_only(prices), seed), weather)
    table = walk_forward(inputs, first_day, last_day)
    return (
        mean_absolute_error(table["SPP"], table["Forecast"]),
        mean_absolute_error(table["SPP"], table["Typical"]),
    )


def worst_days(table, count=5):
    """The days with the biggest average miss, and the worst single hour in each."""
    miss = (table["SPP"] - table["Forecast"]).abs()
    day = table["Interval Start"].dt.strftime("%Y-%m-%d")
    average = miss.groupby(day).mean().nlargest(count)
    worst = table.loc[miss.groupby(day).idxmax()[average.index]]
    return worst.assign(**{"Average Miss": average.to_numpy()})


def show(table):
    return table.to_string(float_format=lambda number: f"{number:,.2f}")


def main():
    prices, weather = load_prices(), load_weather()
    inputs, known_at = build_inputs(prices, weather)
    check_no_late_inputs(inputs, known_at)

    forecasts = walk_forward(inputs, TEST_START, TEST_END)
    table = keep_shared_hours(add_simple_guesses(forecasts, prices))
    print(f"The bot from {TEST_START} to {TEST_END}, average miss in $/MWh")
    print("Expensive hours are the top 5% in each zone. Lower is better.\n")
    print(show(grade(table)))

    print("\nBy zone")
    by_zone = {zone: grade(rows.reset_index(drop=True)).loc["All hours"] for zone, rows in table.groupby("Location")}
    print(show(pd.DataFrame(by_zone).T))

    print("\nBy month")
    month = table["Interval Start"].dt.strftime("%Y-%m")
    by_month = {name: grade(rows.reset_index(drop=True)).loc["All hours"] for name, rows in table.groupby(month)}
    print(show(pd.DataFrame(by_month).T))

    print("\nIts 5 worst days, and the worst hour in each")
    print(show(worst_days(table)[["Interval Start", "Location", "SPP", "Forecast", "Average Miss"]]))

    bot, average = shuffled_check(prices, weather, TEST_START, TEST_END)
    print(f"\nTrained on shuffled prices, the bot misses by {bot:.2f}.")
    print(f"Guessing the average of those prices misses by {average:.2f}.")
    print("Passed: with nothing to learn, it's no better." if bot >= average else "FAILED: something is leaking.")


if __name__ == "__main__":
    main()
