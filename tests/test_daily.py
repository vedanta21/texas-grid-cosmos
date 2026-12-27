"""Tests for the daily command, using made-up prices and weather for every zone."""

import pandas as pd
import pytest

import daily
import live_record
import spikes
from bot import BOT_INPUTS, walk_forward
from inputs import build_inputs, forecast_known_at
from places import CITIES
from ranges import add_ranges
from tests import test_bot


@pytest.fixture
def history(monkeypatch):
    """Data for all 8 zones, running a few days past the day we'll forecast."""
    monkeypatch.setattr(test_bot, "ZONES", list(CITIES))
    # The chance of a spike looks back a year. A shorter one is enough here, and much faster.
    monkeypatch.setattr(spikes, "DAYS_BACK", 20)
    monkeypatch.setattr(spikes, "FEWEST_PAST", 100)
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


def test_a_blank_that_only_the_map_would_show_holds_nothing_up(history):
    day = pd.Timestamp("2025-08-20", tz="US/Central")
    prices, weather = history
    weather = weather.assign(**{"Wind Direction": 180.0})
    weather.loc[weather["Interval Start"] == day + pd.Timedelta(hours=5), "Wind Direction"] = float("nan")
    assert daily.still_missing(prices, weather, day) is None


def test_a_gap_in_the_day_befores_weather_counts_too(history):
    # Polaris also looks at how much warmer or windier it gets.
    day = pd.Timestamp("2025-08-20", tz="US/Central")
    prices, weather = history
    weather.loc[weather["Interval Start"] == day - pd.Timedelta(hours=5), "Temperature"] = float("nan")
    assert "weather" in daily.still_missing(prices, weather, day)


@pytest.mark.parametrize("days, stops", [(1, True), (2, True), (3, False), (6, False), (7, True), (8, False)])
def test_only_the_price_days_it_looks_back_at_can_stop_it(history, days, stops):
    day = pd.Timestamp("2025-08-20", tz="US/Central")
    prices, weather = history
    hole = day - pd.DateOffset(days=days)
    answer = daily.still_missing(prices[prices["Interval Start"].dt.normalize() != hole], weather, day)
    assert answer == (f"ERCOT's prices for August {hole.day}" if stops else None)


NOW = pd.Timestamp("2025-08-19 07:00", tz="US/Central")


@pytest.fixture
def at_7_am(history, monkeypatch):
    """The morning before Aug 20, with only what was out by then."""
    prices, weather = as_of(*history, NOW)
    monkeypatch.setattr(daily, "load_prices", lambda: prices)
    monkeypatch.setattr(daily, "load_weather", lambda: weather)
    monkeypatch.setattr(daily, "texas_now", lambda: NOW)
    return prices, weather


def saved():
    files = (live_record.LIVE_FILE, live_record.RANGES_FILE, live_record.CHANCES_FILE)
    return [file.read_bytes() for file in files]


def test_running_it_twice_changes_nothing_the_second_time(at_7_am, capsys):
    daily.make_live_forecast(NOW)
    said = capsys.readouterr().out
    assert "Wrote down 192 forecasts for Wednesday, August 20" in said and "likely ranges" in said
    assert "chance of a price above $100" in said
    first = saved()
    daily.make_live_forecast(NOW)
    assert "already has its forecast" in capsys.readouterr().out
    assert saved() == first


def test_the_record_says_which_days_were_missed(at_7_am, monkeypatch, capsys):
    daily.make_live_forecast(NOW)
    capsys.readouterr()
    daily.show_record()
    assert "in time" not in capsys.readouterr().out
    monkeypatch.setattr(daily, "texas_now", lambda: NOW + pd.Timedelta(days=2, hours=4))  # 11 AM on Aug 21
    daily.show_record()
    assert "No forecast was written down in time for August 21, August 22." in capsys.readouterr().out


def test_a_forecast_without_ranges_gets_them_and_stays_the_same(at_7_am, capsys):
    # As on Dec 24, 2026, when the first live forecast was made before there were ranges.
    forecast = daily.forecast_day(*at_7_am, pd.Timestamp("2025-08-20", tz="US/Central"))
    written = forecast.assign(Forecast=forecast["Forecast"] + 1)  # so it can't be mistaken for a new one
    live_record.add_forecast(written, NOW)
    first = live_record.LIVE_FILE.read_bytes()
    daily.make_live_forecast(NOW + pd.Timedelta(hours=1))
    assert live_record.LIVE_FILE.read_bytes() == first
    assert "forecasts for" not in capsys.readouterr().out
    both = live_record.load_live().merge(live_record.load_ranges(), on=["Interval Start", "Location"])
    assert len(both) == 192
    assert (both["Low"] <= both["Forecast"]).all() and (both["Forecast"] <= both["High"]).all()


def test_live_ranges_are_exactly_what_a_replay_says_later(history, at_7_am):
    day = pd.Timestamp("2025-08-20", tz="US/Central")
    live = daily.ranges_for(daily.replay_year_before(*at_7_am, day), daily.forecast_day(*at_7_am, day).drop(columns="SPP"))
    replay = add_ranges(walk_forward(build_inputs(*history)[0], "2025-08-01", "2025-08-23"))
    replay = replay[replay["Interval Start"].dt.normalize() == day]
    columns = ["Interval Start", "Location", "Low", "High"]
    order = ["Interval Start", "Location"]
    pd.testing.assert_frame_equal(
        live[columns].sort_values(order, ignore_index=True), replay[columns].sort_values(order, ignore_index=True)
    )
    assert (live["High"] - live["Low"]).min() > 1  # real ranges, not blanks or single prices


def test_live_chances_are_exactly_what_a_replay_says_later(history, at_7_am, monkeypatch):
    # Made-up prices never reach $100, so call it a spike when they top their usual high.
    prices, day = history[0], pd.Timestamp("2025-08-20", tz="US/Central")
    past = prices[prices["Interval Start"].between(day - pd.DateOffset(days=20), day)]
    highs = past.groupby([past["Interval Start"].dt.normalize(), "Location"])["SPP"].max()
    monkeypatch.setattr(spikes, "MARK", highs.median())
    live = daily.chances_for(daily.replay_year_before(*at_7_am, day), daily.forecast_day(*at_7_am, day).drop(columns="SPP"))
    replay = walk_forward(build_inputs(*history)[0], "2025-07-31", "2025-08-23")
    replay = spikes.add_chances(spikes.dearest_hours(replay))
    replay = replay[replay["Interval Start"] == day]
    columns = ["Interval Start", "Location", "Chance"]
    pd.testing.assert_frame_equal(live[columns].reset_index(drop=True), replay[columns].reset_index(drop=True))
    assert live["Location"].tolist() == list(CITIES) and live["Real"].isna().all()
    assert live["Chance"].between(0.02, 0.98).all()  # some days had one and some didn't


def test_a_day_with_only_its_chances_missing_gets_them(at_7_am, capsys):
    # As on Dec 24, 2026, when the first live forecast was made before there were chances.
    daily.make_live_forecast(NOW)
    first = saved()
    live_record.CHANCES_FILE.unlink()
    capsys.readouterr()
    daily.make_live_forecast(NOW + pd.Timedelta(hours=1))
    assert saved() == first
    said = capsys.readouterr().out
    assert "chance of a price above" in said and "forecasts for" not in said and "ranges" not in said


def test_a_problem_with_ercots_own_forecasts_is_shown_but_stops_nothing(monkeypatch, capsys):
    done = []

    def fail():
        raise ConnectionError("the real error")

    for owner, name in [
        (daily.download_prices, "add_new_days"),
        (daily.download_weather, "main"),
        (daily, "make_live_forecast"),
        (daily, "show_record"),
        (daily.export_site_data, "main"),
    ]:
        monkeypatch.setattr(owner, name, lambda *_, step=f"{owner.__name__}.{name}": done.append(step))
    monkeypatch.setattr(daily.download_grid, "main", fail)
    daily.main()
    assert len(done) == 5 and done[-1] == "export_site_data.main"
    assert "ConnectionError: the real error" in capsys.readouterr().err  # the exact error, not a summary of it


def test_ercots_own_forecasts_are_saved_even_when_the_rest_fails(monkeypatch):
    # ERCOT takes them down after a week, and they can't be downloaded again.
    done = []

    def fail():
        raise ConnectionError("the real error")

    monkeypatch.setattr(daily.download_prices, "add_new_days", fail)
    monkeypatch.setattr(daily.download_grid, "main", lambda: done.append("ERCOT's forecasts"))
    monkeypatch.setattr(daily.export_site_data, "main", lambda: done.append("the site's files"))
    with pytest.raises(ConnectionError, match="the real error"):
        daily.main()
    assert done == ["ERCOT's forecasts"]


# The last hour of a 25-hour day is an hour later than usual, and so is its weather forecast.
@pytest.mark.parametrize("day, hour", [("2026-12-25", 6), ("2027-11-07", 7), ("2027-11-08", 6), ("2027-03-14", 5), ("2027-03-15", 6)])
def test_it_says_when_the_weather_will_be_out(monkeypatch, capsys, day, hour):
    day = pd.Timestamp(day, tz="US/Central")
    before = day - pd.DateOffset(days=1)
    assert daily.weather_ready_at(day) == before.replace(hour=hour)
    for name in ("load_prices", "load_weather"):
        monkeypatch.setattr(daily, name, lambda: None)
    monkeypatch.setattr(daily, "still_missing", lambda *_: "some of the weather forecasts it needs")
    daily.make_live_forecast(before)
    assert f"Run this again on {before:%A} between {hour} and 10 AM, Texas time." in capsys.readouterr().out


def test_the_bot_uses_every_input_it_waits_for():
    assert {"city_temperature", "panhandle_wind", "price_1_days_ago"} <= set(BOT_INPUTS)
