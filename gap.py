"""Forecast the gap between West Texas's price and Houston's, hour by hour.

Usage: .venv/bin/python gap.py

When the power lines between two regions are full, cheap power can't get across, and
the regions pay different prices. The gap here is West Texas's price minus Houston's,
so it's below $0 when West Texas is cheaper.

One way to predict it is to subtract Polaris's two forecasts. But then both of their
misses end up in the answer. So this trains the same kind of model on the gap itself.
Its price inputs are past gaps, and its weather inputs are the forecasts for both places.
"""

import pandas as pd

from bot import BOT_INPUTS, CHOOSING_START, FORECASTS_FILE, INPUT_GROUPS, TEST_END, TEST_START, walk_forward
from inputs import build_inputs, check_no_late_inputs
from prices import TEXAS_TIME, load_prices, load_weather, read_with_times
from score import mean_absolute_error

WEST, HOUSTON = "LZ_WEST", "LZ_HOUSTON"

# Chosen on the year before the test, from 3, 10, 30 and 100. It's stronger than
# Polaris's 3, because gaps are noisier than prices and there are more inputs.
PENALTY = 30

# Below this many dollars, it hardly matters which side is cheaper.
SMALL_GAP = 2


def build_gap_inputs(inputs, known_at):
    """Turn the rows for the two zones into one row per hour.

    Both arguments come from build_inputs. The result is another pair like them, except
    that SPP and the price inputs are now gaps. A gap is known once both prices are.
    """
    (west, houston), (west_known, houston_known) = [
        [table[table["Location"] == zone].set_index("Interval Start") for zone in (WEST, HOUSTON)]
        for table in (inputs, known_at)
    ]
    gaps = pd.DataFrame({"Location": "West minus Houston", "SPP": west["SPP"] - houston["SPP"], "hour": west["hour"]})
    known = pd.DataFrame({"Location": gaps["Location"]})

    for name in BOT_INPUTS:
        if name in INPUT_GROUPS["recent prices"]:
            gaps[name] = west[name] - houston[name]
            known[name] = west_known[name].where(west_known[name] > houston_known[name], houston_known[name])
        elif "city_" in name:  # each zone has its own city, so keep both
            for side, table, times in [("west", west, west_known), ("houston", houston, houston_known)]:
                gaps[name.replace("city", side)] = table[name]
                known[name.replace("city", side)] = times[name]
        else:  # the same for every zone
            gaps[name] = west[name]
            if name in west_known:
                known[name] = west_known[name]
    return gaps.reset_index(), known.reset_index()


def forecast_gaps(inputs, known_at, first_day=CHOOSING_START, last_day=TEST_END):
    """Forecast every hour's gap, next to the real one and two simple guesses."""
    gaps, gaps_known = build_gap_inputs(inputs, known_at)
    check_no_late_inputs(gaps, gaps_known)
    names = [name for name in gaps if name not in ("Interval Start", "Location", "SPP", "hour")]
    forecasts = walk_forward(gaps, first_day, last_day, names=names, penalty=PENALTY)
    return pd.DataFrame({
        "Interval Start": forecasts["Interval Start"],
        "Real": forecasts["SPP"],
        "Forecast": forecasts["Forecast"],
        "Yesterday": gaps["price_1_days_ago"],
        "Last Week": gaps["price_7_days_ago"],
    }).loc[forecasts.index].dropna().reset_index(drop=True)


def right_side(real, forecast):
    """How often the forecast says which side is cheaper, when the gap is big enough to matter."""
    matters = real.abs() >= SMALL_GAP
    return ((forecast > 0) == (real > 0))[matters].mean()


def middle_day(gaps):
    """The middle real gap and the middle forecast at each hour of the day.

    The middle one (the median) is used because a few storm days would pull an average away.
    """
    return gaps.groupby(gaps["Interval Start"].dt.hour)[["Real", "Forecast"]].median()


def in_the_test(gaps):
    first, last = (pd.Timestamp(day, tz=TEXAS_TIME) for day in (TEST_START, TEST_END))
    return gaps[gaps["Interval Start"].between(first, last + pd.DateOffset(days=1), inclusive="left")]


def main():
    gaps = forecast_gaps(*build_inputs(load_prices(), load_weather()))
    said = read_with_times(FORECASTS_FILE, ["Interval Start"]).pivot(index="Interval Start", columns="Location", values="Forecast")
    gaps["Subtracting"] = (said[WEST] - said[HOUSTON]).reindex(gaps["Interval Start"]).to_numpy()
    gaps = gaps.dropna()

    test = in_the_test(gaps)
    before = gaps[gaps["Interval Start"] < pd.Timestamp(TEST_START, tz=TEXAS_TIME)]
    ways = {"Forecast": "This model", "Subtracting": "Polaris's two, subtracted", "Yesterday": "Yesterday's gap", "Last Week": "Last week's gap"}
    for title, rows in [("The year before, which chose the penalty", before), ("The test year", test)]:
        real = rows["Real"]
        print(f"\n{title}: {len(rows):,} hours. West Texas was cheaper in {(real < 0).mean():.0%} of them.")
        for column, name in ways.items():
            print(f"  {name:26} misses by ${mean_absolute_error(real, rows[column]):5.2f}, names the cheaper side {right_side(real, rows[column]):.1%}")

    print("\nThe middle gap at each hour of the test year (below $0, West Texas is cheaper)")
    print(middle_day(test).round(2).to_string())


if __name__ == "__main__":
    main()
