"""Tests for the daily command, using made-up prices and weather for every zone."""

import pandas as pd
import pytest

import daily
import live_record
from bot import BOT_INPUTS, walk_forward
from inputs import build_inputs, forecast_known_at
from places import CITIES
from tests import test_bot


@pytest.fixture
def history(monkeypatch):
    """Data for all 8 zones, running a few days past the day we'll forecast."""
    monkeypatch.setattr(test_bot, "ZONES", list(CITIES))
    return test_bot.make_history("2025-08-24")


def as_of(prices, weather, now):
    """What a download at this moment would have held."""
    posted = prices["Interval Start"].dt.normalize() - pd.DateOffset(days=1) + pd.Timedelta(hours=13.5)
    out = forecast_known_at(weather["Interval Start"]) <= now
    return prices[posted <= now], weather[out]


def test_a_live_forecast_is_exactly_what_a_replay_says_later(history):
    day = pd.Timestamp("2025-08-20", tz="US/Central")
    prices, weather = as_of(*history, pd.Timestamp("2025-08-19 07:00", tz="US/Central"))
    assert daily.still_missing(prices, weather, day) is None
    live = daily.forecast_day(prices, weather, day)
    replay = walk_forward(build_inputs(*history)[0], "2025-08-20", "2025-08-20")

    assert len(live) == 24 * len(CITIES)
    columns = ["Interval Start", "Location", "Forecast", "Typical"]
    pd.testing.assert_frame_equal(live[columns], replay[columns], check_exact=True)
    assert live["SPP"].isna().all()  # the live one never saw a real price


@pytest.mark.parametrize(
    "now, missing",
    [
        ("2025-08-18 12:00", "prices"),  # the 19th's prices come out at 1:30 PM
        ("2025-08-18 22:00", "weather"),
        ("2025-08-19 05:59", "weather"),  # the last hour's forecast is out at 6
        ("2025-08-19 06:00", None),
        ("2025-08-19 09:59", None),
    ],
)
def test_it_waits_until_everything_is_out(history, now, missing):
    day = pd.Timestamp("2025-08-20", tz="US/Central")
    answer = daily.still_missing(*as_of(*history, pd.Timestamp(now, tz="US/Central")), day)
    assert answer is None if missing is None else missing in answer


def test_a_gap_in_the_weather_is_not_forecast_around(history):
    day = pd.Timestamp("2025-08-20", tz="US/Central")
    prices, weather = history
    weather.loc[weather["Interval Start"] == day + pd.Timedelta(hours=5), "Wind Speed"] = float("nan")
    assert "weather" in daily.still_missing(prices, weather, day)


def test_running_it_twice_changes_nothing_the_second_time(history, monkeypatch, tmp_path, capsys):
    now = pd.Timestamp("2025-08-19 07:00", tz="US/Central")
    prices, weather = as_of(*history, now)
    record = tmp_path / "live.csv"
    monkeypatch.setattr(daily, "load_prices", lambda: prices)
    monkeypatch.setattr(daily, "load_weather", lambda: weather)
    monkeypatch.setattr(daily, "texas_now", lambda: now)
    monkeypatch.setattr(daily, "load_live", lambda: live_record.load_live(record))
    monkeypatch.setattr(daily, "add_forecast", lambda f, at: live_record.add_forecast(f, at, record))

    daily.make_live_forecast(now)
    assert "Wrote down 192 forecasts for Wednesday, August 20" in capsys.readouterr().out
    first = record.read_bytes()
    daily.make_live_forecast(now)
    assert "already has its forecast" in capsys.readouterr().out
    assert record.read_bytes() == first


def test_the_bot_uses_every_input_it_waits_for():
    assert {"city_temperature", "panhandle_wind", "price_1_days_ago"} <= set(BOT_INPUTS)
