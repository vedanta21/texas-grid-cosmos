"""Compare settings for the bot on the year before its test.

Usage: .venv/bin/python choose_settings.py

If you try many settings and keep the best one, part of its score is luck. So
this only looks at the year before the 12 months the bot is graded on. The rule
was fixed first: keep whichever settings have the smallest average miss.
"""

from concurrent.futures import ProcessPoolExecutor
from functools import cache

import pandas as pd

from bot import BOT_INPUTS, CHOOSING_START, INPUT_GROUPS, MEMORIES, TEST_START, walk_forward
from inputs import build_inputs, check_no_late_inputs
from prices import TEXAS_TIME, load_prices, load_weather
from score import mean_absolute_error
from score_report import mark_expensive

# The bot grew one idea at a time, so take them away again, the newest first.
NO_SUNSHINE = [name for name in BOT_INPUTS if name not in INPUT_GROUPS["sunshine"]]
ONE_CITY = [name for name in NO_SUNSHINE if "texas_" not in name]
NO_EXTREMES = [name for name in ONE_CITY if "_below_" not in name and "_above_" not in name]

# Name, inputs, whether prices are squeezed, and how many days each version remembers.
CHOICES = [
    ("raw prices", NO_EXTREMES, False, [365]),
    ("squeezed prices", NO_EXTREMES, True, [365]),
    ("+ extreme cold and heat", ONE_CITY, True, [365]),
    ("+ all of Texas's temperature", NO_SUNSHINE, True, [365]),
    ("+ sunshine", BOT_INPUTS, True, [365]),
    ("the same, but remembering half a year", BOT_INPUTS, True, [182]),
    ("the same, but remembering two years", BOT_INPUTS, True, [730]),
    ("all three memories, averaged", BOT_INPUTS, True, MEMORIES),
]
PENALTIES = [0.3, 1, 3, 10, 30]


@cache
def inputs_before_the_test():
    """Everything from the test window on is dropped, so nothing here can see it."""
    inputs, known_at = build_inputs(load_prices(), load_weather())
    check_no_late_inputs(inputs, known_at)
    return inputs[inputs["Interval Start"] < pd.Timestamp(TEST_START, tz=TEXAS_TIME)]


def try_settings(settings):
    """Forecast the whole year with one choice and penalty, then grade it."""
    (name, inputs_used, squeezed, memories), penalty = settings
    inputs = inputs_before_the_test()
    last_day = inputs["Interval Start"].max().strftime("%Y-%m-%d")
    table = walk_forward(inputs, CHOOSING_START, last_day, inputs_used, squeezed, penalty, memories)

    real, forecast, expensive = table["SPP"], table["Forecast"], mark_expensive(table)
    result = {
        "settings": name,
        "penalty": penalty,
        "all": mean_absolute_error(real, forecast),
        "normal": mean_absolute_error(real[~expensive], forecast[~expensive]),
        "expensive": mean_absolute_error(real[expensive], forecast[expensive]),
    }
    return result, table.index


def main():
    # Each combination runs in its own process, so they finish sooner.
    with ProcessPoolExecutor() as pool:
        done = list(pool.map(try_settings, [(c, p) for c in CHOICES for p in PENALTIES]))

    hours = done[0][1]
    if not all(hours.equals(other) for _, other in done):
        raise ValueError("Settings can only be compared on the same hours.")

    results = pd.DataFrame(result for result, _ in done)
    print(f"Average miss in $/MWh, from {CHOOSING_START} to the day before {TEST_START}.")
    print(f"Every row is graded on the same {len(hours):,} zone-hours.\n")
    print(results.to_string(index=False, float_format="%.2f", formatters={"penalty": "{:g}".format}))
    best = results.loc[results["all"].idxmin()]
    print(f"\nSmallest average miss: {best['settings']}, penalty {best['penalty']:g}")


if __name__ == "__main__":
    main()
