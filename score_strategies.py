"""Score a strategy and every rival of the battery game.

Usage: .venv/bin/python score_strategies.py                          the starter, on the game's days
       .venv/bin/python score_strategies.py my_strategy              yours
       .venv/bin/python score_strategies.py my_strategy --all-zones  on all 8 zones
       .venv/bin/python score_strategies.py my_strategy --sealed     on the sealed year (logged)

The game's days come with the code, so scoring on them works on a fresh copy. known.past is then
empty. --all-zones and --sealed need the downloads.

A name is "starter", or a file here with a decide(known) in it.

The year after the practice year is sealed. A strategy is only honestly tested there if it wasn't
changed to fit it, so every time it's scored gets a line in sealed_log.csv: when, which strategy,
a fingerprint of its file (a hash) and the score.
"""

import argparse
import csv
import hashlib
import importlib
import inspect
from pathlib import Path

import pandas as pd

import game_days
import strategies
from battery_rules import play
from bot import FORECASTS_FILE, TEST_END, TEST_START
from desk_days import by_name, expected_facts, load_expected
from play_days import hours_in
from prices import PRICES_FILE, QUARTERS_FILE, TEXAS_TIME, load_power, texas_now

SEALED_LOG = Path(__file__).parent / "sealed_log.csv"
LOG_COLUMNS = ["Time", "Strategy", "Code", "Zone Days", "Dollars", "Share of Best"]
PLAYERS = ["polaris", "auction", "same", "strategy", "best"]


def find_strategy(name):
    if name == "starter":
        return strategies.starter
    return importlib.import_module(name.removesuffix(".py")).decide


def fingerprint(decide):
    """A short code made from the strategy's file. Any change to the file changes it."""
    return hashlib.sha256(Path(inspect.getsourcefile(decide)).read_bytes()).hexdigest()[:16]


# --- The days to score ---


def saved_days():
    """The game's days with the rivals' moves as saved, and each day's `past` where the downloads are there."""
    days = game_days.load_days()
    if not all(path.exists() for path in (QUARTERS_FILE, PRICES_FILE, FORECASTS_FILE)):
        return days, lambda day: []
    return days, game_days.pasts(game_days.whole_prices(*game_days.load_market()))


def zone_year(first, last):
    """Every zone's whole day from first to last, with the rivals' moves, and the function for `past`.

    A day is whole with all its prices and Polaris's forecast. What Texas needed and what wind
    and sun gave can still have blank hours, and known.left then has blanks (nan) there.
    """
    end = f"{pd.Timestamp(last) + pd.Timedelta(days=1):%Y-%m-%d}"
    quarters, auction, said = game_days.load_market(end)
    every = game_days.whole_prices(quarters, auction, said)
    grid = by_name(game_days.before(load_power(), end))
    expected = expected_facts(game_days.before(load_expected(), end))
    days = []
    for (date, _), entry in every.items():
        if not (first <= date <= last and "polaris" in entry):
            continue
        hours = pd.date_range(pd.Timestamp(date, tz=TEXAS_TIME), periods=hours_in(pd.Timestamp(date)), freq="h")
        figures = {part: {what: hourly.reindex(hours).tolist() for what, hourly in columns.items()} for part, columns in {"grid": grid, "expected": expected}.items()}
        days.append(entry | figures)
    for day, moves in zip(days, strategies.rival_moves(days, game_days.same_plans(quarters))):
        day["moves"] = moves
    return days, game_days.pasts(every)


# --- The score ---


def score(days, past, decide):
    """For each player: what it made each day, in cents."""
    made = {name: [] for name in PLAYERS}
    for day in days:
        moves = day["moves"] | {"strategy": strategies.run_strategy(decide, day, past(day))}
        for name in PLAYERS:
            made[name].append(play(moves[name], day["prices"]).profit)
    return made


def summarize(made):
    """One row for each player: dollars, share of the best, and how its days went."""
    best = sum(made["best"])
    return {
        name: {
            "dollars": sum(cents) / 100,
            "share": sum(cents) / best,
            "beat": sum(mine > theirs for mine, theirs in zip(cents, made["polaris"])),
            "lost": sum(mine < 0 for mine in cents),
            "worst": min(cents) / 100,
        }
        for name, cents in made.items()
    }


def show(rows, days, name):
    dates = [day["day"] for day in days]
    print(f"{len(days):,} days, {min(dates)} to {max(dates)}. A 100 MW battery with 200 MWh.\n")
    print(f"{'':<22}{'Dollars':>14}{'Of best':>9}{'Beat Polaris':>14}{'Lost money':>12}{'Worst day':>12}")
    for player, row in rows.items():
        label = f"strategy: {name}" if player == "strategy" else player
        print(f"{label:<22}{row['dollars']:>14,.0f}{row['share']:>9.1%}{row['beat']:>14,}{row['lost']:>12,}{row['worst']:>12,.0f}")


def write_log(path, line):
    new = not path.exists()
    with open(path, "a", newline="") as file:
        writer = csv.writer(file, lineterminator="\n")
        if new:
            writer.writerow(LOG_COLUMNS)
        writer.writerow(line)


def score_sealed(decide, name, log=None):
    """Score on the sealed year. The line goes into the log before anything is shown, even if it fails."""
    started = [f"{texas_now():%Y-%m-%d %H:%M:%S %z}", name, fingerprint(decide)]
    line = started + ["", "", "failed"]
    try:
        days, past = zone_year(TEST_START, TEST_END)
        rows = summarize(score(days, past, decide))
        mine = rows["strategy"]
        line = started + [len(days), f"{mine['dollars']:.2f}", f"{mine['share']:.4f}"]
    finally:
        write_log(log or SEALED_LOG, line)
    return rows, days


def main(words=None):
    parser = argparse.ArgumentParser(description="Score a battery strategy against the game's rivals.")
    parser.add_argument("strategy", nargs="?", default="starter")
    where = parser.add_mutually_exclusive_group()
    where.add_argument("--all-zones", action="store_true", help="the practice year in all 8 zones")
    where.add_argument("--sealed", action="store_true", help="the year after it, and write that into the log")
    asked = parser.parse_args(words)
    decide = find_strategy(asked.strategy)

    if asked.sealed:
        rows, days = score_sealed(decide, asked.strategy)
    else:
        days, past = zone_year(game_days.FIRST_DAY, game_days.LAST_DAY) if asked.all_zones else saved_days()
        rows = summarize(score(days, past, decide))
    show(rows, days, asked.strategy)


if __name__ == "__main__":
    main()
