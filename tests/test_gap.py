"""Tests for the gap between West Texas's price and Houston's, using made-up numbers."""

import pandas as pd
import pytest

import gap
from bot import BOT_INPUTS
from gap import HOUSTON, WEST, build_gap_inputs, forecast_gaps, in_the_test, middle_day, right_side
from inputs import build_inputs, check_no_late_inputs, input_names
from tests.test_bot import make_history


@pytest.fixture(scope="module")
def history():
    return build_inputs(*make_history("2025-08-24"))


def at(table, hour, zone=None):
    rows = table[table["Interval Start"] == pd.Timestamp(hour, tz="US/Central")]
    return (rows if zone is None else rows[rows["Location"] == zone]).iloc[0]


def test_every_price_becomes_west_minus_houston(history):
    gaps, _ = build_gap_inputs(*history)
    hour = "2025-08-20 14:00"
    west, houston, row = at(history[0], hour, WEST), at(history[0], hour, HOUSTON), at(gaps, hour)
    assert len(gaps) == len(history[0]) / 2
    for name in ["SPP", "price_1_days_ago", "price_7_days_ago", "latest_day_average_price"]:
        assert row[name] == pytest.approx(west[name] - houston[name])


def test_each_place_keeps_its_own_weather(history):
    gaps, _ = build_gap_inputs(*history)
    hour = "2025-08-20 14:00"
    west, houston, row = at(history[0], hour, WEST), at(history[0], hour, HOUSTON), at(gaps, hour)
    for name in ["temperature", "wind", "heat_above_75"]:
        assert row[f"west_{name}"] == west[f"city_{name}"]
        assert row[f"houston_{name}"] == houston[f"city_{name}"]
    assert row["day_before_houston_wind"] == houston["day_before_city_wind"]
    assert row["texas_temperature"] == west["texas_temperature"] == houston["texas_temperature"]
    # Every input the bot has is here once, and the ones about a city are here twice.
    cities = sum("city_" in name for name in BOT_INPUTS)
    assert len(input_names(gaps)) == len(BOT_INPUTS) + cities + 1  # the 1 is the hour


def test_a_gap_is_known_when_the_later_price_is(history):
    inputs, known_at = history
    known_at = known_at.copy()
    houston = known_at["Location"] == HOUSTON
    known_at.loc[houston, "price_1_days_ago"] += pd.Timedelta(minutes=20)
    known = build_gap_inputs(inputs, known_at)[1]
    hour = "2025-08-20 14:00"
    assert at(known, hour)["price_1_days_ago"] == at(known_at, hour, HOUSTON)["price_1_days_ago"]
    # If Houston's price came out after the deadline, the gap would be refused.
    known_at.loc[houston, "price_1_days_ago"] += pd.Timedelta(hours=24)
    with pytest.raises(ValueError, match="price_1_days_ago"):
        check_no_late_inputs(*build_gap_inputs(inputs, known_at))
    with pytest.raises(ValueError, match="price_1_days_ago"):
        forecast_gaps(inputs, known_at, "2025-08-20", "2025-08-20")


def test_changing_the_future_does_not_change_the_gap_forecast():
    prices, weather = make_history("2025-08-24")
    day = pd.Timestamp("2025-08-20", tz="US/Central")
    honest = forecast_gaps(*build_inputs(prices, weather), "2025-08-20", "2025-08-20")
    prices.loc[prices["Interval Start"] >= day, "SPP"] = prices["SPP"].sample(frac=1, random_state=1).to_numpy()[: (prices["Interval Start"] >= day).sum()]
    weather.loc[weather["Interval Start"] >= day + pd.DateOffset(days=1), ["Temperature", "Wind Speed", "Sunshine"]] = -1e6
    changed = forecast_gaps(*build_inputs(prices, weather), "2025-08-20", "2025-08-20")
    assert len(honest) == 24
    assert not honest["Real"].equals(changed["Real"])
    for column in ["Forecast", "Yesterday", "Last Week"]:
        pd.testing.assert_series_equal(honest[column], changed[column], check_exact=True)


def test_naming_the_cheaper_side_skips_small_gaps():
    real = pd.Series([10.0, -10.0, 5.0, 1.99, -2.0])
    said = pd.Series([1.0, -1.0, -3.0, -9.0, 4.0])
    # Right, right, wrong, too small to matter, wrong.
    assert right_side(real, said) == 2 / 4


def test_the_usual_day_takes_the_middle_gap_at_each_clock_hour():
    hours = pd.date_range("2026-03-06", "2026-03-09", freq="h", inclusive="left", tz="US/Central")  # clocks change on the 8th
    gaps = pd.DataFrame({"Interval Start": hours, "Real": 0.0, "Forecast": 1.0})
    for day, dollars in [("2026-03-06", 3), ("2026-03-07", 900), ("2026-03-08", 5)]:
        gaps.loc[gaps["Interval Start"] == pd.Timestamp(f"{day} 14:00", tz="US/Central"), "Real"] = dollars
    usual = middle_day(gaps)
    assert usual.index.tolist() == list(range(24))
    assert usual.loc[14, "Real"] == 5  # not the average, which the 900 would pull up to 303
    assert usual.loc[2, "Forecast"] == 1  # 2 AM is still there from the other two days


def test_the_test_year_has_both_of_its_ends(monkeypatch):
    monkeypatch.setattr(gap, "TEST_START", "2026-01-02")
    monkeypatch.setattr(gap, "TEST_END", "2026-01-03")
    hours = pd.date_range("2026-01-01", "2026-01-05", freq="h", inclusive="left", tz="US/Central")
    kept = in_the_test(pd.DataFrame({"Interval Start": hours}))["Interval Start"]
    assert (kept.min(), kept.max(), len(kept)) == (hours[24], hours[71], 48)
