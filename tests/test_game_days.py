"""The game's days: what's in the saved files, and how they're made."""

import json
from pathlib import Path

import pandas as pd
import pytest

import game_days as g
from battery_rules import play
from export_bot_data import SCHEMA_VERSION
from places import CITIES, WIND_AREAS
from play_days import zone_of
from strategies import best_plan, run_strategy

DAYS = g.load_days()
INDEX = json.loads((g.DAYS_DIR / "index.json").read_text())
BY_DATE = {day["day"]: day for day in DAYS}
STORM = json.loads((Path(__file__).parent / "storm_day.json").read_text())


# --- The saved files ---


def test_the_saved_days_keep_the_games_rules():
    g.check_days(sorted(DAYS, key=lambda day: day["day"]))
    assert all(day["schema_version"] == SCHEMA_VERSION == INDEX["schema_version"] for day in DAYS)
    assert len(list(g.DAYS_DIR.glob("*.json"))) == len(DAYS) + 1
    for day in DAYS:
        assert day["zone"] == zone_of(pd.Timestamp(day["day"]), list(CITIES))
        assert day["starts"] == g.midnight(day["day"])


def test_the_real_day_matches_the_one_kept_for_the_tests():
    day = BY_DATE[STORM["day"]]
    for name in ("schema_version", "zone", "starts", "kinds", "prices", "auction", "polaris", "grid", "expected", "usual"):
        assert day[name] == STORM[name], name
    for name in ("polaris", "auction", "best"):
        assert day["moves"][name] == STORM["moves"][name]
        assert day["profits"][name] == STORM["profits"][name]


def test_the_numbers_say_nothing_about_the_date():
    dates = [day["day"] for day in DAYS]
    assert dates != sorted(dates)
    assert sum(later > earlier for earlier, later in zip(dates, dates[1:])) < 0.6 * len(dates)


def test_the_index_lists_the_lessons_apart_from_the_hidden_days():
    assert {name: DAYS[number - 1]["day"] for name, number in INDEX["lessons"].items()} == g.LESSONS
    changes = [number for number, day in enumerate(DAYS, start=1) if "clock" in day]
    assert [DAYS[number - 1]["day"] for number in sorted(changes, key=lambda number: DAYS[number - 1]["day"])] == ["2025-03-09", "2025-11-02"]
    assert sorted(INDEX["hidden"] + list(INDEX["lessons"].values()) + changes) == list(range(1, INDEX["days"] + 1))
    for kind, numbers in INDEX["kinds"].items():
        assert numbers == [number for number in INDEX["hidden"] if kind in DAYS[number - 1]["kinds"]], kind
    assert INDEX["strategy"] == g.STRATEGY


def test_the_saved_moves_are_what_the_strategy_does_now():
    for day in DAYS:
        assert day["moves"]["strategy"] == run_strategy(g.DECIDERS[g.STRATEGY], day), day["day"]
        assert day["moves"]["best"] == best_plan(day["prices"])


def test_the_rivals_earn_the_shares_they_should():
    best = sum(day["profits"]["best"] for day in DAYS)
    share = lambda name: 100 * sum(day["profits"][name] for day in DAYS) / best
    for name, expected in {"polaris": 63.7, "auction": 67.9, "same": 51.7}.items():
        assert share(name) == pytest.approx(expected, abs=0.5), name


def test_every_reason_is_the_one_the_figures_give():
    for day in DAYS:
        assert day["reason"] == g.reason_for(day)
        assert not any(word in day["reason"].lower() for word in ("rain", "snow", "storm"))
    unclear = sum("no clear cause" in day["reason"] for day in DAYS) / len(DAYS)
    assert 0.1 < unclear < 0.2


def test_writing_the_same_days_again_gives_the_same_bytes(tmp_path):
    g.write_days(sorted(DAYS, key=lambda day: day["day"]), tmp_path, g.STRATEGY)
    for path in g.DAYS_DIR.glob("*.json"):
        assert (tmp_path / path.name).read_bytes() == path.read_bytes(), path.name


# --- The sentence on the price ---


def figures(peak, demand=None, wind=None, solar=None):
    """A day whose dearest hour is `peak`, with flat power figures unless they're given."""
    prices = [2000] * 96
    prices[4 * peak : 4 * peak + 4] = [9000] * 4
    flat = {"demand": [50_000] * 24, "wind": [10_000] * 24, "solar": [0] * 7 + [15_000] * 11 + [0] * 6}
    grid = {name: values or flat[name] for name, values in [("demand", demand), ("wind", wind), ("solar", solar)]}
    return {"prices": prices, "grid": grid, "usual": flat}


def test_the_sentence_names_the_setting_sun():
    assert g.reason_for(figures(19)) == (
        "The most expensive hour began at 7 PM, with the sun gone while Texas still needed 50 GW, so other plants had to make 40 GW."
    )


def test_the_sentence_says_what_was_different_that_day():
    wind = [10_000] * 24
    wind[21] = 4_000
    assert g.reason_for(figures(21, wind=wind)) == (
        "The most expensive hour began at 9 PM, with the sun gone and only 4 GW of wind, 6 less than usual for that hour, so other plants had to make 46 GW."
    )
    demand = [50_000] * 24
    demand[21] = 90_000
    assert "the sun gone and Texas needing 90 GW, 40 more than usual" in g.reason_for(figures(21, demand=demand, wind=wind))


def test_a_cloudy_day_is_about_the_missing_sun_and_not_the_time():
    solar = [0] * 7 + [15_000] * 11 + [0] * 6
    solar[16] = 6_000
    demand = [30_000] * 7 + [50_000] * 11 + [30_000] * 6  # people sleep, so little is left over at night
    demand[16] = 52_000
    assert g.reason_for(figures(16, demand=demand, solar=solar)) == (
        "The most expensive hour began at 4 PM, with only 6 GW of solar, 9 less than usual for that hour, so other plants had to make 36 GW."
    )


def test_a_small_difference_is_not_called_a_cause():
    wind = [10_000] * 24
    wind[21] = 8_000
    assert "wind," not in g.reason_for(figures(21, wind=wind))


def test_no_cause_is_claimed_unless_the_hour_needed_much_from_other_plants():
    assert g.reason_for(figures(13)) == "The most expensive hour began at 1 PM, and power needed, wind and sun show no clear cause."
    # At night the sun is always gone, so that explains nothing.
    demand = [50_000] * 24
    demand[0] = 50_400
    assert "no clear cause" in g.reason_for(figures(0, demand=demand))


# --- Making the days ---


def test_a_clock_change_never_looks_like_missing_sun():
    # The sun does the same every day. Only the clocks change, on November 2.
    index = pd.date_range("2025-09-20", "2025-11-20", freq="h", tz="US/Central", inclusive="left")
    sun = pd.Series([1000 * (6 <= time.hour < 18) for time in index.tz_convert("Etc/GMT+6")], index=index)
    for day in ("2025-10-31", "2025-11-02", "2025-11-05", "2025-11-13"):
        hours = pd.date_range(day, periods=g.hours_in(pd.Timestamp(day)), freq="h", tz="US/Central")
        assert g.usual_at(sun, pd.Timestamp(day), hours, by_sun=True).tolist() == sun[hours].tolist(), day
    # People go by the clock, so what they need does move with it.
    need = pd.Series([1000 * (time.hour >= 18) for time in index], index=index)
    hours = pd.date_range("2025-11-05", periods=24, freq="h", tz="US/Central")
    assert g.usual_at(need, pd.Timestamp("2025-11-05"), hours, by_sun=False).tolist() == need[hours].tolist()


def test_the_sealed_year_is_dropped():
    times = pd.to_datetime(["2025-12-23 23:00", "2025-12-24 00:00"]).tz_localize("US/Central")
    assert len(g.before(pd.DataFrame({"Interval Start": times}), "2025-12-24")) == 1


def pretend_prices(first, days):
    hours = pd.date_range(first, periods=24 * days, freq="h", tz="US/Central")
    quarters = pd.date_range(first, periods=96 * days, freq="15min", tz="US/Central")
    table = lambda times, column: pd.DataFrame({"Interval Start": times, "Location": "LZ_WEST", column: range(len(times))})
    return table(quarters, "Real Time"), table(hours, "SPP"), table(hours, "Forecast")


def test_a_day_with_a_missing_price_is_left_out_and_nothing_is_filled_in():
    quarters, auction, said = pretend_prices("2025-05-01", 3)
    quarters = quarters.drop(100)  # one 15 minutes of May 2
    said.loc[50, "Forecast"] = float("nan")  # one hour of May 3
    days = g.whole_prices(quarters, auction, said)
    assert sorted(day for day, _ in days) == ["2025-05-01", "2025-05-03"]
    assert "polaris" in days["2025-05-01", "LZ_WEST"] and "polaris" not in days["2025-05-03", "LZ_WEST"]
    past = g.pasts(days)
    assert past(days["2025-05-01", "LZ_WEST"]) == []
    assert [len(day.prices) for day in past(days["2025-05-03", "LZ_WEST"])] == [96]


def test_the_kinds_come_from_the_forecasts():
    places = [city for city, _, _ in CITIES.values()] + [name for name, _, _ in WIND_AREAS]

    def weather(day, temperature, wind):
        hours = pd.date_range(day, periods=24, freq="h", tz="US/Central")
        return pd.DataFrame([{"Interval Start": hour, "Place": place, "Temperature": temperature, "Wind Speed": wind} for hour in hours for place in places])

    table = pd.concat([weather("2025-01-01", 32, 12), weather("2025-01-02", 95, 24), weather("2025-01-03", 60, 18), weather("2025-01-04", 60, float("nan"))])
    assert g.day_kinds(table) == {"2025-01-01": ["calm", "freeze"], "2025-01-02": ["heat", "windy"], "2025-01-03": []}
