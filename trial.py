"""A new version of Polaris, waiting for a fair test.

Usage: .venv/bin/python trial.py   (run download_power.py and power.py first)

Polaris looks at the weather forecast itself. The new version has a second view too: what
that weather should do to demand, wind power and solar power (see power.py). Its forecast
is the average of both views.

Its first try failed. On the year for choosing settings it missed by $7.48, against $7.94
for Polaris. But on the test year it missed by $12.13, against $10.62. It was closer on 64%
of the days, and then came January 26, 2026, a storm colder than any it had learned from. It
said $8,233 for an hour that cost $2,003. So it didn't replace Polaris.

A larger penalty keeps it calmer, and does better in both years. But that was picked after
seeing them, so neither year can test it now. Only new days can. So everything here was fixed
on December 24, 2026, and this grades both versions on the days after.
"""

from concurrent.futures import ProcessPoolExecutor

import pandas as pd

from bot import BOT_INPUTS, INPUT_GROUPS, PENALTY, squeeze, unsqueeze, walk_forward
from bot_report import add_simple_guesses, keep_shared_hours
from inputs import LEFTOVER_ABOVE, build_inputs, check_no_late_inputs
from prices import load_power_forecasts, load_prices, load_weather
from score import mean_absolute_error

NEW_PENALTY = 10  # it was 0.3 in the first try

PAST = ("2024-12-24", "2026-12-23")  # these two years had a say in the version below
FIRST_NEW_DAY = "2026-12-26"  # the first day whose auction was still open
LAST_NEW_DAY = "2027-03-31"  # so the test has the rest of the winter, when prices are wildest

# The second view has the same prices and calendar as Polaris, but no weather.
EXPECTED = [
    "demand", "wind_power", "solar_power", "leftover_demand",
    *(f"leftover_demand_above_{mark}" for mark in LEFTOVER_ABOVE),
]
POWER_VIEW = [
    *INPUT_GROUPS["recent prices"], *EXPECTED, *(f"day_before_{name}" for name in EXPECTED),
    *INPUT_GROUPS["day of the week"], *INPUT_GROUPS["time of year"],
]


def average_views(views):
    """Average forecasts in squeezed units, where the models work, for the hours they all have."""
    squeezed = [squeeze(view["Forecast"]) for view in views]
    return unsqueeze(pd.concat(squeezed, axis=1, join="inner").mean(axis=1))


def both_versions(inputs, first_day, last_day):
    """Forecast every hour with Polaris and with the new version."""
    settings = [(BOT_INPUTS, PENALTY), (BOT_INPUTS, NEW_PENALTY), (POWER_VIEW, NEW_PENALTY)]
    # Each runs in its own process, so they finish sooner.
    with ProcessPoolExecutor() as pool:
        running = [pool.submit(walk_forward, inputs, first_day, last_day, names, penalty=penalty) for names, penalty in settings]
        polaris, *views = [job.result() for job in running]
    return polaris.assign(New=average_views(views))


def report(table):
    """Print each version's average miss, and how often the new one was closer."""
    miss = {name: (table[name] - table["SPP"]).abs() for name in ("Forecast", "New")}
    by_day = pd.DataFrame(miss).groupby(table["Interval Start"].dt.normalize()).mean()
    print(f"{len(by_day)} days, {len(table):,} zone-hours, average miss in $/MWh")
    for name, title in [("New", "The new version"), ("Forecast", "Polaris"), ("Yesterday", "Yesterday's price")]:
        print(f"  {title:18} {mean_absolute_error(table['SPP'], table[name]):6.2f}")
    print(f"The new version was closer on {(by_day['New'] < by_day['Forecast']).mean():.0%} of the days.")


def main():
    prices = load_prices()
    inputs, known_at = build_inputs(prices, load_weather(), power=load_power_forecasts())
    check_no_late_inputs(inputs, known_at)

    print(f"{PAST[0]} to {PAST[1]}. Both years had a say in the new version, so this is no test.")
    report(graded(inputs, prices, *PAST))

    print(f"\nThe test: days from {FIRST_NEW_DAY} to {LAST_NEW_DAY}. If the new version misses by less, it replaces Polaris.")
    last_day = min(f"{prices['Interval Start'].max():%Y-%m-%d}", LAST_NEW_DAY)
    if last_day < FIRST_NEW_DAY:
        print("None of them has prices yet.")
    else:
        report(graded(inputs, prices, FIRST_NEW_DAY, last_day))


def graded(inputs, prices, first_day, last_day):
    """Both versions' forecasts next to the real and simple prices, on the same hours."""
    table = both_versions(inputs, first_day, last_day)
    return keep_shared_hours(add_simple_guesses(table, prices)).dropna(subset=["New"])


if __name__ == "__main__":
    main()
