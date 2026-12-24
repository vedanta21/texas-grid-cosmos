"""Tests for the new version of Polaris that's waiting for its test, using made-up numbers."""

import numpy as np
import pandas as pd
import pytest

import trial
from bot import BOT_INPUTS, INPUT_GROUPS, squeeze, walk_forward
from inputs import build_inputs, check_no_late_inputs, deadline, input_names
from power import POSTED_AFTER, forecast_power
from prices import TEXAS_TIME
from tests.test_bot import make_history
from tests.test_power import READINGS, make_readings
from trial import NEW_PENALTY, POWER_VIEW, average_views

HOURS = ["Interval Start", "Location"]


@pytest.fixture(scope="module")
def history():
    prices, weather = make_history("2025-08-24", days=300)
    return prices, weather, make_readings(weather)


def at(table, hour, zone="LZ_WEST"):
    return table[(table["Interval Start"] == pd.Timestamp(hour, tz=TEXAS_TIME)) & (table["Location"] == zone)].iloc[0]


def test_leftover_demand_is_what_wind_and_sun_leave(history):
    prices, weather, _ = history
    hours = weather["Interval Start"].drop_duplicates()
    power = pd.DataFrame({"Interval Start": hours, "Demand": 70.0, "Wind Power": 12.0, "Solar Power": 5.0, "Known At": hours - pd.Timedelta(days=3)})
    power.loc[hours.dt.date == pd.Timestamp("2025-08-20").date(), "Demand"] = 55.0
    row = at(build_inputs(prices, weather, power=power)[0], "2025-08-20 14:00")
    assert (row["demand"], row["wind_power"], row["solar_power"], row["leftover_demand"]) == (55, 12, 5, 38)
    assert row["day_before_leftover_demand"] == 70 - 12 - 5
    past = lambda name: [row[f"{name}_above_{mark}"] for mark in (30, 40, 50, 60)]
    assert past("leftover_demand") == [8, 0, 0, 0] and past("day_before_leftover_demand") == [23, 13, 3, 0]


def test_power_inputs_carry_the_time_they_were_known(history):
    prices, weather, readings = history
    expected = forecast_power(weather, readings)
    inputs, known_at = build_inputs(prices, weather, power=expected)
    check_no_late_inputs(inputs, known_at)
    assert set(POWER_VIEW) <= set(input_names(inputs))
    assert at(known_at, "2025-08-20 14:00")["leftover_demand_above_40"] == expected.set_index("Interval Start")["Known At"][pd.Timestamp("2025-08-20 14:00", tz=TEXAS_TIME)]
    # If they had only been known at 11 AM the day before, they'd be refused.
    late = expected.assign(**{"Known At": deadline(expected["Interval Start"]) + pd.Timedelta(hours=1)})
    with pytest.raises(ValueError, match="demand"):
        check_no_late_inputs(*build_inputs(prices, weather, power=late))


def test_polaris_itself_looks_at_none_of_it(history):
    prices, weather, _ = history
    assert not set(BOT_INPUTS) & {name for name in POWER_VIEW if "demand" in name or "power" in name}
    assert not [name for name in input_names(build_inputs(prices, weather)[0]) if "demand" in name or "power" in name]


def test_the_second_view_has_prices_and_the_calendar_but_no_weather():
    shared = set(POWER_VIEW) & set(BOT_INPUTS)
    assert shared == {name for group in ("recent prices", "day of the week", "time of year") for name in INPUT_GROUPS[group]}
    assert len(POWER_VIEW) == len(set(POWER_VIEW)) == len(shared) + 2 * 8


# A Monday, and the day after the fall clock change.
@pytest.mark.parametrize("target", ["2025-08-18", "2025-11-03"])
def test_changing_the_future_does_not_change_the_second_view(target):
    day = pd.Timestamp(target, tz=TEXAS_TIME)
    next_day, limit = day + pd.DateOffset(days=1), deadline(pd.Series([day])).iloc[0]
    prices, weather = make_history(pd.Timestamp(target) + pd.DateOffset(days=9), days=300)
    readings = make_readings(weather)

    def forecast():
        inputs, _ = build_inputs(prices, weather, power=forecast_power(weather, readings))
        return walk_forward(inputs, target, target, POWER_VIEW, penalty=NEW_PENALTY)["Forecast"]

    honest = forecast()
    prices.loc[prices["Interval Start"] >= day, "SPP"] = 1e6
    weather.loc[weather["Interval Start"] >= next_day, ["Temperature", "Wind Speed", "Sunshine"]] = -1e6
    readings.loc[readings["Interval Start"].dt.normalize() + POSTED_AFTER > limit, READINGS] = 1e6
    pd.testing.assert_series_equal(honest, forecast(), check_exact=True)
    assert len(honest) == 2 * 24

    # The day's own weather forecast does matter, so this test can fail.
    weather.loc[weather["Interval Start"].between(day, next_day, inclusive="left"), "Temperature"] += 30
    assert not np.allclose(honest, forecast())


def test_one_record_day_does_not_blow_up_the_second_view(history):
    # Leftover demand passes 60 gigawatts once, by a hair, and then by a lot.
    prices, weather, _ = history
    hours = weather["Interval Start"].drop_duplicates().reset_index(drop=True)
    demand = pd.Series(np.random.default_rng(3).uniform(40, 59, len(hours)))
    date = hours.dt.strftime("%Y-%m-%d")
    power = pd.DataFrame({"Interval Start": hours, "Demand": demand.mask(date == "2025-07-01", 60.1).mask(date == "2025-08-20", 85.0), "Wind Power": 0.0, "Solar Power": 0.0, "Known At": hours - pd.Timedelta(days=3)})
    inputs, _ = build_inputs(prices, weather, power=power)
    forecasts = walk_forward(inputs, "2025-08-20", "2025-08-20", POWER_VIEW, penalty=NEW_PENALTY)
    assert len(forecasts) == 48 and forecasts["Forecast"].abs().max() < 1000


def test_views_are_averaged_in_squeezed_units_where_both_have_a_forecast():
    first, second = (pd.DataFrame({"Forecast": prices}, index=hours) for prices, hours in [([20.0, 0.0, 9.0], [4, 5, 6]), ([2000.0, 0.0], [4, 5])])
    average = average_views([first, second])
    assert average.index.tolist() == [4, 5] and average[5] == 0
    # Halfway between $20 and $2,000 on the squeezed scale is far below $1,010, the usual average.
    assert squeeze(average[4]) == pytest.approx((squeeze(20) + squeeze(2000)) / 2) and 200 < average[4] < 260


@pytest.fixture
def pretend_versions(monkeypatch):
    """Data through some day, where Polaris is always $2 too high and the new version $1 too low."""
    def setup(last_day):
        hours = pd.date_range("2026-12-10", pd.Timestamp(last_day) + pd.Timedelta(days=1), freq="h", tz=TEXAS_TIME, inclusive="left")
        prices = pd.DataFrame({"Interval Start": hours, "Location": "LZ_WEST", "Location Type": "Load Zone", "SPP": 30.0})
        asked = []

        def both(inputs, first, last):
            asked.append((first, last))
            days = prices[prices["Interval Start"].dt.strftime("%Y-%m-%d").between(first, last)]
            return days.assign(Forecast=32.0, New=29.0)

        monkeypatch.setattr(trial, "load_prices", lambda: prices)
        for name in ("load_weather", "load_power_forecasts", "check_no_late_inputs"):
            monkeypatch.setattr(trial, name, lambda *_: None)
        monkeypatch.setattr(trial, "build_inputs", lambda *_, **__: (None, None))
        monkeypatch.setattr(trial, "both_versions", both)
        return asked
    return setup


def test_only_new_days_count_as_the_test(pretend_versions, capsys):
    asked = pretend_versions("2026-12-25")
    trial.main()
    assert asked == [trial.PAST] and "None of them has prices yet." in capsys.readouterr().out

    asked = pretend_versions("2026-12-28")
    trial.main()
    assert asked == [trial.PAST, ("2026-12-26", "2026-12-28")]
    test = capsys.readouterr().out.partition("The test")[2]
    assert "3 days, 72 zone-hours" in test and "closer on 100% of the days" in test
    assert [line.split()[-1] for line in test.splitlines() if line.startswith("  ")] == ["1.00", "2.00", "0.00"]


def test_the_test_ends_on_its_last_day(pretend_versions):
    asked = pretend_versions("2027-04-20")
    trial.main()
    assert asked[-1] == ("2026-12-26", "2027-03-31")
