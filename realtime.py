"""How close do the auction and Polaris come to the real-time price?

Usage: .venv/bin/python realtime.py

Two markets price power in Texas. The auction sets a price for each hour the day before,
and that's what Polaris predicts. On the day itself, the real-time market sets a price
every 15 minutes for the power people really use. The auction's price is the market's own
best guess at that one, made by companies with money at stake.

So this grades both of them, and yesterday's auction price, against the real-time price.
Polaris's forecasts are the same as everywhere else. They were made for the auction's
price, before the auction closed, and never saw a real-time price.
"""

import pandas as pd

from bot import CHOOSING_START, FORECASTS_FILE, TEST_START
from bot_report import add_simple_guesses, keep_shared_hours
from prices import TEXAS_TIME, load_prices, load_realtime, read_with_times
from score import mean_absolute_error

GUESSES = {"auction": "SPP", "bot": "Forecast", "yesterday": "Yesterday"}


def grade_real_time(graded, real_time):
    """The average miss of each guess, over every hour whose real-time price is out.

    graded has a row per zone and hour, with the auction's price, Polaris's forecast and
    yesterday's price. real_time comes from load_realtime.
    """
    rows = graded.merge(real_time, on=["Interval Start", "Location"])
    real, auction = rows["Real Time"], rows["SPP"]
    days = rows.groupby(rows["Interval Start"].dt.strftime("%Y-%m-%d"))[["SPP", "Real Time"]].mean()
    widest = (days["SPP"] - days["Real Time"]).abs().idxmax()
    return {
        "first": days.index.min(),
        "last": days.index.max(),
        "hours": len(rows),
        "misses": {name: round(mean_absolute_error(real, rows[column]), 2) for name, column in GUESSES.items()},
        "auction_average": round(auction.mean(), 2),
        "real_average": round(real.mean(), 2),
        "auction_higher": round(float((auction > real).mean()), 6),
        # The day when the two markets were furthest apart, averaged over its hours and all zones.
        "widest": {
            "day": widest,
            "auction": round(days.at[widest, "SPP"], 2),
            "real": round(days.at[widest, "Real Time"], 2),
        },
    }


def main():
    forecasts = read_with_times(FORECASTS_FILE, ["Interval Start"])
    graded = keep_shared_hours(add_simple_guesses(forecasts, load_prices()))
    real_time = load_realtime()
    in_test = graded["Interval Start"] >= pd.Timestamp(TEST_START, tz=TEXAS_TIME)
    for name, part in {f"The year before the test, from {CHOOSING_START}": graded[~in_test], "The test": graded[in_test]}.items():
        found = grade_real_time(part, real_time)
        print(f"\n{name}: {found['hours']:,} prices, {found['first']} to {found['last']}")
        for guess, miss in found["misses"].items():
            print(f"  {guess:10} misses the real-time price by ${miss:.2f} on average")
        print(f"  The auction averaged ${found['auction_average']:.2f} and real time ${found['real_average']:.2f}.")
        print(f"  The auction's price was the higher one in {found['auction_higher']:.0%} of hours.")
        widest = found["widest"]
        print(f"  They were furthest apart on {widest['day']}: ${widest['auction']:.0f} against ${widest['real']:.0f}.")


if __name__ == "__main__":
    main()
