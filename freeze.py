"""Work out everything on the site that stays the same from now on, and keep it in frozen/.

Usage: .venv/bin/python freeze.py

It takes about a minute and needs every download, so it only runs by hand: when the model
changes, or when the games' hidden days do. The daily job then adds just what's new to it
(export_site_data.py). frozen/ is part of the repo, and running this again without a change
writes exactly the same files. So git shows what a change to the code does to the results.

  prices.csv.gz, uri_prices.csv.gz, weather.csv.gz   what was known before the live record began
  replays.csv.gz    the test year's forecasts, with their likely ranges and what pushed them
  chances.csv       and each day's chances of a price spike
  test.json         how the test went
  site/             the map's lines, and the hidden days of both games
"""

import gzip

import pandas as pd

import gap
import history
from bot import CHOOSING_START, INPUT_GROUPS, TEST_START, walk_forward
from desk_days import export_desk
from desk_price import add_fair_price, load_rows
from export_bot_data import SCHEMA_VERSION, choose_chances, results_of_test
from export_site_data import load_uri_prices, texas_lines
from inputs import build_inputs, check_no_late_inputs
from live_record import load_live
from play_days import export_play
from prices import TEXAS_TIME, load_power, load_prices, load_realtime, load_weather, swapped_in
from ranges import add_ranges
from site_files import save

FROZEN_SITE = history.FROZEN / "site"


def save_frozen(table, path):
    """Write a table the same way every time, down to the byte. Most tools put the time and a name inside a .gz file."""
    contents = table.to_csv(index=False, lineterminator="\n").encode()
    with swapped_in(path) as fresh:
        fresh.write_bytes(gzip.compress(contents, mtime=0) if path.suffix == ".gz" else contents)


def main():
    prices, weather = load_prices(), load_weather()
    # The live record has every day since its first one, so everything here stops the day before.
    first_live = load_live()["Interval Start"].min().normalize()
    before = lambda table: table[table["Interval Start"] < first_live]
    save_frozen(history.as_lines(before(prices)), history.FROZEN_PRICES)
    save_frozen(history.as_lines(load_uri_prices()), history.FROZEN_URI)
    save_frozen(before(weather), history.FROZEN_WEATHER)

    inputs, known_at = build_inputs(before(prices), before(weather))
    check_no_late_inputs(inputs, known_at)
    replays = add_ranges(walk_forward(inputs, CHOOSING_START, first_live.tz_localize(None) - pd.Timedelta(days=1)))
    in_test = lambda table: table[table["Interval Start"] >= pd.Timestamp(TEST_START, tz=TEXAS_TIME)]
    columns = ["Forecast", "Low", "High", "Typical", *INPUT_GROUPS]
    save_frozen(in_test(replays)[["Interval Start", "Location", *columns]].round(dict.fromkeys(columns, 2)), history.FROZEN / "replays.csv.gz")
    chances = in_test(choose_chances(replays, pd.DataFrame(), pd.DataFrame()))[["Interval Start", "Location", "Chance"]]
    save_frozen(chances.round({"Chance": 3}), history.FROZEN / "chances.csv")

    real_time = load_realtime()
    results = results_of_test(replays, gap.forecast_gaps(inputs, known_at), real_time, before(prices))
    save({"schema_version": SCHEMA_VERSION, **results}, history.FROZEN / "test.json")
    save(texas_lines(), FROZEN_SITE / "texas.json")
    days = export_play(before(prices), real_time, replays, FROZEN_SITE)
    desk_days = export_desk(add_fair_price(load_rows()), weather, load_power(), FROZEN_SITE)
    print(f"Saved the test's results, and the hidden days: {desk_days} for the Desk and {days} for Make a Market")


if __name__ == "__main__":
    main()
