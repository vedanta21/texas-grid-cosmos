"""Check the website's files against the real prices they came from.

These tests read the price files with Python's own csv reader, not with the
code being tested, so a mistake there can't hide itself. They need the real
downloads, and are skipped when those aren't on this computer.
"""

import csv
import json
from collections import defaultdict
from datetime import datetime, timedelta

import pytest

from download_texas_map import MAP_DIR
from download_grid import GRID_FILE, load_grid
from export_site_data import JUMP_DAYS, export, export_weather, load_uri_prices, map_point, newest_grid_day
from places import CITIES
from prices import PRICES_FILE, URI_FILE, WEATHER_FILE, load_prices, load_weather
from simple_guess import add_simple_guess

if not (PRICES_FILE.exists() and URI_FILE.exists() and MAP_DIR.exists()):
    pytest.skip("needs the downloaded prices and map lines", allow_module_level=True)


@pytest.fixture(scope="module")
def site(tmp_path_factory):
    """Export everything to an empty folder and read it all back."""
    folder = tmp_path_factory.mktemp("site_data")
    export(add_simple_guess(load_prices()), add_simple_guess(load_uri_prices()), folder)
    return {path.stem: json.loads(path.read_text()) for path in folder.glob("*.json")}


def read_csv(path):
    """Real prices as {(zone, hour code): price}, straight from the text in the file."""
    prices = {}
    with open(path, newline="") as file:
        for row in csv.DictReader(file):
            if row["Location"] in CITIES:
                # "2026-01-26 07:00:00-06:00" becomes "2026-01-26T07-06"
                start = row["Interval Start"]
                prices[row["Location"], f"{start[:10]}T{start[11:13]}{start[19:22]}"] = float(row["SPP"])
    return prices


@pytest.fixture(scope="module")
def real_prices():
    return read_csv(PRICES_FILE)


@pytest.fixture(scope="module")
def uri_prices():
    return read_csv(URI_FILE)


def exported(site, series, months):
    return {
        (zone, hour): price
        for month in months
        for zone in CITIES
        for hour, price in zip(site[month]["hours"], site[month][series][zone], strict=True)
    }


def model_months(site):
    return [month for month in site["index"]["months"] if month != "2021-02"]


def test_every_price_matches_the_real_file(site, real_prices):
    assert exported(site, "real", model_months(site)) == real_prices


def test_every_uri_price_matches_the_real_file(site, uri_prices):
    assert exported(site, "real", ["2021-02"]) == uri_prices


def test_hours_are_in_time_order(site):
    for month in site["index"]["months"]:
        times = [datetime.fromisoformat(f"{hour[:13]}:00{hour[13:]}:00") for hour in site[month]["hours"]]
        assert all(later - earlier == timedelta(hours=1) for earlier, later in zip(times, times[1:]))


@pytest.mark.parametrize("day", ["2024-03-10", "2025-03-09", "2026-03-08"])
def test_spring_day_skips_2_am(site, day):
    hours = [hour for hour in site[day[:7]]["hours"] if hour.startswith(day)]
    assert len(hours) == 23
    assert hours[1:3] == [f"{day}T01-06", f"{day}T03-05"]


@pytest.mark.parametrize("day", ["2024-11-03", "2025-11-02", "2026-11-01"])
def test_fall_day_keeps_both_1_ams(site, real_prices, day):
    hours = [hour for hour in site[day[:7]]["hours"] if hour.startswith(day)]
    assert len(hours) == 25
    assert hours[1:3] == [f"{day}T01-05", f"{day}T01-06"]

    prices = exported(site, "real", [day[:7]])
    for hour in hours[1:3]:
        for zone in CITIES:
            assert prices[zone, hour] == real_prices[zone, hour]


def test_simple_guess_is_the_price_one_week_earlier(site, real_prices, uri_prices):
    for months, prices in [(model_months(site), real_prices), (["2021-02"], uri_prices)]:
        # Drop the offset to get the clock hour. In fall, keep the first 1 AM.
        by_clock = defaultdict(dict)
        for (zone, hour), price in sorted(prices.items(), key=lambda item: item[0][1][13:]):
            by_clock[zone].setdefault(hour[:13], price)

        for (zone, hour), guess in exported(site, "guess", months).items():
            week_earlier = datetime.fromisoformat(hour[:13]) - timedelta(days=7)
            assert guess == by_clock[zone].get(week_earlier.strftime("%Y-%m-%dT%H"))


def test_jump_buttons_go_to_the_priciest_hour(site, real_prices, uri_prices):
    for day, jump in zip(JUMP_DAYS, site["index"]["jumps"], strict=True):
        that_day = {key: price for key, price in real_prices.items() if key[1].startswith(day)}
        assert jump["price"] == max(that_day.values())
        assert jump["price"] in [real_prices[zone, jump["hour"]] for zone in CITIES]

    assert site["index"]["uri"]["price"] == max(uri_prices.values())


def test_2021_stays_out_of_the_model_data(real_prices):
    assert min(hour for _, hour in real_prices) == "2024-01-01T00-06"
    assert load_prices()["Interval Start"].min().year == 2024


@pytest.mark.skipif(not GRID_FILE.exists(), reason="needs ERCOT's own forecasts")
def test_the_grid_file_is_the_newest_day_and_matches_the_real_file():
    with open(GRID_FILE, newline="") as file:
        rows = list(csv.DictReader(file))
    newest = max(row["Interval Start"][:10] for row in rows)
    rows = [row for row in rows if row["Interval Start"].startswith(newest)]

    grid = json.loads(json.dumps(newest_grid_day(load_grid())))
    assert grid["day"] == newest
    assert grid["hours"] == [f"{(start := row['Interval Start'])[:10]}T{start[11:13]}{start[19:22]}" for row in rows]
    for kind in ("Demand", "Wind", "Solar"):
        assert grid[kind.lower()] == [round(float(row[kind])) for row in rows]
        assert all(row[f"{kind} Published"] <= grid["published"].replace("T", " ") for row in rows)
    # Known by 6 AM the day before, which is 4 hours before the auction closes.
    published, day = datetime.fromisoformat(grid["published"]), datetime.fromisoformat(newest)
    assert published.replace(tzinfo=None) <= day - timedelta(hours=18)


def test_with_no_grid_forecasts_the_file_says_so():
    assert newest_grid_day(None)["day"] is None


def test_the_maps_weather_matches_the_real_file(tmp_path):
    export_weather(load_weather(), tmp_path)
    index = json.loads((tmp_path / "weather.json").read_text())
    real = {}
    with open(WEATHER_FILE, newline="") as file:
        for row in csv.DictReader(file):
            real[row["Place"], datetime.fromisoformat(row["Interval Start"])] = row

    names = {"temperature": "Temperature", "sun": "Sunshine", "wind": "Wind Speed", "wind_from": "Wind Direction"}
    assert len(index["places"]) == 11
    checked = 0
    for month in [index["months"][0], "2024-11", "2026-03", index["months"][-1]]:  # the ends, and both clock changes
        shown = json.loads((tmp_path / f"weather-{month}.json").read_text())
        for i, code in enumerate(shown["hours"]):
            hour = datetime.fromisoformat(f"{code[:13]}:00:00{code[13:]}:00")
            for number, place in enumerate(index["places"]):
                for key, column in names.items():
                    # Sunshine is stamped at the end of its hour, and the rest at the start.
                    row = real.get((place["name"], hour + timedelta(hours=key == "sun")), {})
                    expected = float(row[column]) if row.get(column) else None
                    found = shown[key][number][i]
                    assert (found is None) == (expected is None), (place["name"], code, key)
                    assert found is None or abs(found - expected) <= 0.5, (place["name"], code, key)
                    checked += found is not None
    assert checked > 90_000


def test_weather_starts_with_the_first_forecast_and_never_shows_2021(tmp_path):
    export_weather(load_weather(), tmp_path)
    months = json.loads((tmp_path / "weather.json").read_text())["months"]
    first = json.loads((tmp_path / "weather-2024-01.json").read_text())["hours"][0]
    assert months[0] == "2024-01" and first == "2024-01-20T06-06"
    assert sorted(path.stem for path in tmp_path.glob("weather-*")) == [f"weather-{month}" for month in months]


def test_every_star_is_inside_texas(site):
    mainland = max(site["texas"]["outline"], key=len)
    for zone in site["index"]["zones"]:
        # Walk east from the star. From inside, you cross the outline an odd
        # number of times.
        crossings = 0
        for (x1, y1), (x2, y2) in zip(mainland, mainland[1:]):
            if (y1 > zone["y"]) != (y2 > zone["y"]):
                crossings += x1 + (zone["y"] - y1) * (x2 - x1) / (y2 - y1) > zone["x"]
        assert crossings % 2 == 1, zone["city"]


def test_map_shrinks_degrees_of_longitude():
    # At 60 degrees north a degree of longitude is half as wide as at the equator.
    assert map_point(-99.08, 60)[0] == 0.5
    assert map_point(-100.08, 31.17) == (0, 0)
