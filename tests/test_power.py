"""Tests for the forecasts of demand, wind power and solar power, using made-up numbers.

The most important one checks that nothing from after the deadline can change them.
"""

import os

import numpy as np
import pandas as pd
import pytest

import power
import prices
from inputs import deadline, forecast_known_at
from places import CITIES
from power import MEMORY, NEWEST_READING, POSTED_AFTER, forecast_power, turbine_power, weather_signs
from prices import TEXAS_TIME
from tests.test_bot import make_history

READINGS = list(MEMORY)


def make_readings(weather, seed=1):
    """Real readings, in megawatts: people use more when it's hot, wind blows and the sun shines."""
    random = np.random.default_rng(seed)
    by_hour = weather.groupby("Interval Start")[["Temperature", "Wind Speed", "Sunshine"]].mean()
    noise = random.normal(0, 300, (len(by_hour), 3))
    return pd.DataFrame({
        "Interval Start": by_hour.index,
        "Demand": 40000 + 400 * (by_hour["Temperature"] - 65).abs().to_numpy() + noise[:, 0],
        "Wind Power": 1000 * by_hour["Wind Speed"].to_numpy() + noise[:, 1],
        "Solar Power": 30 * by_hour["Sunshine"].to_numpy() + noise[:, 2],
    })


def at(table, hour):
    return table[table["Interval Start"] == pd.Timestamp(hour, tz=TEXAS_TIME)].iloc[0]


def test_a_turbine_starts_at_7_mph_and_is_full_at_27():
    share = turbine_power(pd.Series([0.0, 7.0, 17.0, 27.0, 60.0]))
    # At 17 mph: (17 x 17 x 17 - 7 x 7 x 7) / (27 x 27 x 27 - 7 x 7 x 7) = 4570 / 19340.
    assert share.tolist() == pytest.approx([0, 0, 0.2363, 1, 1], abs=1e-4)


def test_each_hour_looks_at_the_right_wind_and_sun():
    hours = pd.date_range("2025-08-19", periods=48, freq="h", tz=TEXAS_TIME)
    places = [city for city, _, _ in CITIES.values()]
    weather = pd.concat([
        pd.DataFrame({"Interval Start": hours, "Place": place, "Temperature": 70.0, "Wind Speed": 7.0, "Sunshine": np.arange(48.0)})
        for place in places
    ])
    noon, last = (pd.Timestamp(f"2025-08-19 {hour}:00", tz=TEXAS_TIME) for hour in (12, 23))
    weather.loc[weather["Interval Start"].isin([noon, last]), "Wind Speed"] = 27.0
    signs = weather_signs(weather)
    wind, sun = signs["Wind Power"]["Houston"], signs["Solar Power"]["Houston"]
    around = lambda hour: wind[[hour + pd.Timedelta(hours=step) for step in (-2, -1, 0, 1, 2)]].tolist()
    assert around(noon) == pytest.approx([0, 1 / 3, 1 / 3, 1 / 3, 0])
    # 11 PM counts itself twice instead of the hour after, which is on a day we don't have yet.
    assert around(last) == pytest.approx([0, 1 / 3, 2 / 3, 1 / 3, 0])
    # The reading stamped 1 PM is the average from noon to 1 PM.
    assert sun[noon] == 13 and sun[last] == 0


# A Monday, a Sunday, and the days after the spring and fall clock changes.
@pytest.mark.parametrize("target", ["2025-08-18", "2025-08-24", "2025-03-10", "2025-11-03"])
def test_only_what_was_out_by_the_deadline_can_change_a_forecast(target):
    day, next_day = (pd.Timestamp(target, tz=TEXAS_TIME) + pd.DateOffset(days=days) for days in (0, 1))
    _, weather = make_history(pd.Timestamp(target) + pd.DateOffset(days=9), days=400)
    readings = make_readings(weather)
    honest = forecast_power(weather, readings)

    # First, keep only the files as they were at 10 AM on the day before.
    limit = deadline(pd.Series([day])).iloc[0]
    posted = readings["Interval Start"].dt.normalize() + POSTED_AFTER
    then = forecast_power(weather[weather["Interval Start"] < next_day], readings[posted <= limit])
    # Then turn everything after that into nonsense.
    readings.loc[posted > limit, READINGS] = 1e6
    weather.loc[weather["Interval Start"] >= next_day, ["Temperature", "Wind Speed", "Sunshine"]] = -1e6
    nonsense = forecast_power(weather, readings)

    that_day = lambda table: table[table["Interval Start"].between(day, next_day, inclusive="left")].reset_index(drop=True)
    assert len(that_day(honest)) == 24 and that_day(honest).notna().all(axis=None)
    pd.testing.assert_frame_equal(that_day(honest), that_day(nonsense), check_exact=True)
    # A computer can round the 16th digit differently when it multiplies fewer days at once.
    pd.testing.assert_frame_equal(that_day(honest), that_day(then), rtol=1e-13, atol=1e-13)
    assert (that_day(honest)["Known At"] <= limit).all()

    # A reading from the last day it may learn from does matter, so this test can fail.
    monday = day - pd.Timedelta(days=day.weekday())
    readings.loc[readings["Interval Start"].dt.date == (monday - NEWEST_READING).date(), READINGS] += 20000
    assert not np.allclose(that_day(honest)[READINGS], that_day(forecast_power(weather, readings))[READINGS])


def test_every_forecast_is_known_by_its_deadline():
    _, weather = make_history("2025-11-12", days=300)
    expected = forecast_power(weather, make_readings(weather)).dropna()
    spare = deadline(expected["Interval Start"]) - expected["Known At"]
    # The last hour's weather forecast is out by 6 AM, or by 7 when the clocks change overnight.
    assert spare.min() == pd.Timedelta(hours=3) and (spare >= pd.Timedelta(hours=4)).mean() > 0.99
    assert (expected["Known At"] >= forecast_known_at(expected["Interval Start"])).all()


def test_it_learns_only_from_the_days_it_may(monkeypatch):
    # Use the day number as the demand, so the lessons say which days they're from.
    _, weather = make_history("2025-08-24", days=900)
    readings = make_readings(weather)
    readings[READINGS] = np.tile((readings["Interval Start"].dt.tz_localize(None).dt.normalize() - pd.Timestamp("2025-01-01")).dt.days.to_numpy()[:, None], 3) * 1000.0
    lessons = []
    real_train = power.train
    monkeypatch.setattr(power, "train", lambda inputs, days, *rest: lessons.append((days.min(), days.max())) or real_train(inputs, days, *rest))
    forecast_power(weather, readings)
    # The last week starts on Monday, August 18, which is day 229. Its newest reading is from day 224.
    ends = {last for _, last in lessons}
    assert max(ends) == 224 and ends == set(range(224, int(min(ends)) - 1, -7))
    assert {(first, last) for first, last in lessons if last == 224} == {(224 - 729, 224), (224 - 181, 224)}


def test_old_readings_are_refused_and_blank_ones_are_skipped():
    _, weather = make_history("2025-08-24")
    readings = make_readings(weather)
    # The week of Monday, August 18 needs the readings through Wednesday the 13th.
    enough = readings[readings["Interval Start"] < pd.Timestamp("2025-08-14", tz=TEXAS_TIME)]
    forecast_power(weather, enough)
    with pytest.raises(ValueError, match="from August 12, 2025. This week's models need them through August 13"):
        forecast_power(weather, enough[enough["Interval Start"] < pd.Timestamp("2025-08-13", tz=TEXAS_TIME)])

    readings.loc[readings["Interval Start"].dt.day == 3, READINGS] = np.nan
    gap = pd.Timestamp("2025-08-20 12:00", tz=TEXAS_TIME)
    weather.loc[(weather["Interval Start"] == gap) & (weather["Place"] == "Houston"), "Wind Speed"] = np.nan
    expected = forecast_power(weather, readings)
    assert expected["Demand"].iloc[-24 * 7:].notna().all()
    blank = expected[expected["Wind Power"].isna()]["Interval Start"].iloc[-3:]
    assert blank.tolist() == [gap + pd.Timedelta(hours=step) for step in (-1, 0, 1)]  # its neighbors look at it too


def test_forecasts_older_than_what_they_are_made_from_are_refused(monkeypatch, tmp_path):
    files = {name: tmp_path / name for name in ("WEATHER_FILE", "POWER_FILE", "POWER_FORECASTS_FILE")}
    for name, path in files.items():
        monkeypatch.setattr(prices, name, path)
    for name in ("WEATHER_FILE", "POWER_FILE"):
        files[name].write_text("made up")
    with pytest.raises(SystemExit, match="power.py"):
        prices.load_power_forecasts()
    files["POWER_FORECASTS_FILE"].write_text("Interval Start,Demand,Known At\n2026-12-25 00:00:00-06:00,50.5,2026-12-24 06:00:00-06:00\n")
    assert prices.load_power_forecasts()["Demand"].tolist() == [50.5]
    newer = files["POWER_FORECASTS_FILE"].stat().st_mtime + 10
    os.utime(files["WEATHER_FILE"], (newer, newer))
    with pytest.raises(SystemExit, match="power.py"):
        prices.load_power_forecasts()


def test_it_learns_how_weather_becomes_power():
    _, weather = make_history("2025-08-24", days=400)
    readings = make_readings(weather)
    expected = forecast_power(weather, readings).dropna()
    real = readings.set_index("Interval Start").loc[expected["Interval Start"], READINGS].to_numpy() / 1000
    miss = np.abs(expected[READINGS].to_numpy() - real).mean(axis=0)
    always_the_average = np.abs(real - real.mean(axis=0)).mean(axis=0)
    assert (miss[[0, 2]] < 0.5 * always_the_average[[0, 2]]).all() and miss[1] < always_the_average[1]
    assert (expected[READINGS] >= 0).all(axis=None)
