"""Does the bot's method work outside Texas? Try it on California without changing a setting.

Usage: .venv/bin/python california.py   (run download_california.py first)

Only the places are different. They were picked from a map before any score was seen, to
match what the bot gets in Texas: 8 cities, 3 windy areas, and 2 halves for the sunshine.
Every setting was chosen on Texas prices, so both years here are new to the bot.

California's auction also closes at 10 AM the day before, on its own clock. Its prices come
out about 1 PM, and by 6 PM on a bad day. The newest ones the bot uses came out the
afternoon before that, so they're at least 16 hours old by the deadline.
"""

import pandas as pd

from bot import CHOOSING_START, TEST_END, TEST_START, walk_forward
from bot_report import add_simple_guesses, grade, keep_shared_hours
from inputs import build_inputs, check_no_late_inputs, input_names
from places import Market
from prices import DATA_DIR, read_with_times

CALIFORNIA_TIME = "US/Pacific"
PRICES_FILE = DATA_DIR / "california_prices.csv"
WEATHER_FILE = DATA_DIR / "california_weather.csv"

CITIES = [
    ("San Jose", 37.339, -121.894),
    ("Stockton", 37.958, -121.291),
    ("Fresno", 36.738, -119.787),
    ("Bakersfield", 35.373, -119.019),
    ("Long Beach", 33.770, -118.194),
    ("San Bernardino", 34.108, -117.290),
    ("San Diego", 32.716, -117.161),
    ("Escondido", 33.119, -117.086),
]

CALIFORNIA = Market(
    name="california",
    # Its three big load zones, one for each power company, and the biggest city in each.
    zones={"DLAP_PGAE-APND": CITIES[0], "DLAP_SCE-APND": CITIES[4], "DLAP_SDGE-APND": CITIES[6]},
    cities=CITIES,
    # Mountain passes full of wind farms.
    wind_areas=[("Altamont", 37.745, -121.650), ("Tehachapi", 35.080, -118.300), ("Gorgonio", 33.915, -116.590)],
    sun_places={
        "north": ["San Jose", "Stockton", "Fresno", "Bakersfield"],
        "south": ["Tehachapi", "Gorgonio", "San Bernardino"],
    },
)


def load_table(path):
    if not path.exists():
        raise SystemExit(f"{path} isn't there yet. Run download_california.py first.")
    table = read_with_times(path, ["Interval Start"])
    return table.assign(**{"Interval Start": table["Interval Start"].dt.tz_convert(CALIFORNIA_TIME)})


def bot_inputs(inputs):
    """The inputs the bot uses, which are all but the plain hour, weekday and month."""
    return [name for name in input_names(inputs) if name not in ("hour", "weekday", "month")]


def main():
    prices = load_table(PRICES_FILE)
    inputs, known_at = build_inputs(prices, load_table(WEATHER_FILE), CALIFORNIA)
    check_no_late_inputs(inputs, known_at)
    forecasts = walk_forward(inputs, CHOOSING_START, TEST_END, names=bot_inputs(inputs))
    graded = keep_shared_hours(add_simple_guesses(forecasts, prices))

    day = graded["Interval Start"].dt.strftime("%Y-%m-%d")
    for name, rows in [("The test year", day >= TEST_START), ("The year before it", day < TEST_START)]:
        print(f"\n{name} in California, average miss in $/MWh")
        print(grade(graded[rows].reset_index(drop=True)).to_string(float_format="%.2f"))


if __name__ == "__main__":
    main()
