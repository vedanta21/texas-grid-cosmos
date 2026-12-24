"""Tests for the model inputs, using small made-up tables.

The most important one checks that nothing comes from after 10 AM Central on the
day before the price being predicted.
"""

import pandas as pd
import pytest

import inputs as inputs_module
from inputs import (
    CALENDAR_INPUTS,
    add_blank_day,
    build_inputs,
    check_no_late_inputs,
    deadline,
    hours_to_spare,
    input_names,
)
from places import CITIES, SUN_PLACES, WIND_AREAS


def make_tables(first_day, last_day):
    """Prices and weather for every zone. Each value is unique, so it's traceable."""
    start = pd.Timestamp(str(first_day)[:10], tz="US/Central")
    end = pd.Timestamp(str(last_day)[:10], tz="US/Central") + pd.DateOffset(days=1)
    hours = pd.date_range(start, end, freq="h", inclusive="left")

    prices = pd.concat(
        pd.DataFrame(
            {
                "Interval Start": hours,
                "Location": zone,
                "Location Type": "Load Zone",
                "SPP": [1000.0 * number + i for i in range(len(hours))],
            }
        )
        for number, zone in enumerate(CITIES)
    )
    places = [city for city, _, _ in CITIES.values()] + [area for area, _, _ in WIND_AREAS]
    weather = pd.concat(
        pd.DataFrame(
            {
                "Interval Start": hours,
                "Place": place,
                "Temperature": [1000.0 * number + i for i in range(len(hours))],
                "Wind Speed": [1000.0 * number + i + 0.5 for i in range(len(hours))],
                "Sunshine": [100.0 * number + i for i in range(len(hours))],
            }
        )
        for number, place in enumerate(places)
    )
    return prices.reset_index(drop=True), weather.reset_index(drop=True)


def value_at(table, time, column, zone="LZ_WEST"):
    row = table[(table["Interval Start"] == pd.Timestamp(time)) & (table["Location"] == zone)]
    assert len(row) == 1
    return row[column].iloc[0]


# Normal days, the spring clock change and the fall one.
PERIODS = [
    ("2025-08-01", "2025-08-20"),
    ("2025-03-01", "2025-03-20"),
    ("2025-10-25", "2025-11-12"),
]


@pytest.mark.parametrize("period", PERIODS)
def test_no_input_is_from_after_10am_the_day_before(period):
    inputs, known_at = build_inputs(*make_tables(*period))
    limit = deadline(inputs["Interval Start"])

    for name in input_names(inputs):
        if name in CALENDAR_INPUTS:
            continue
        # A new input without a known time fails here with a KeyError.
        used = inputs[name].notna()
        assert used.any()
        assert known_at.loc[used, name].notna().all(), name
        assert (known_at.loc[used, name] <= limit[used]).all(), name


@pytest.mark.parametrize("period", PERIODS)
def test_changing_later_prices_does_not_change_the_inputs(period):
    # Doesn't trust the known times. On the morning before the target day, that
    # day's prices don't exist yet, so changing them must not matter.
    prices, weather = make_tables(*period)
    for target in pd.date_range(*period, tz="US/Central")[8:]:
        changed = prices.copy()
        changed.loc[changed["Interval Start"] >= target, "SPP"] = -999999.0

        rows = lambda table: table["Interval Start"].dt.normalize() == target
        before, _ = build_inputs(prices, weather)
        after, _ = build_inputs(changed, weather)
        names = input_names(before)
        pd.testing.assert_frame_equal(before.loc[rows(before), names], after.loc[rows(after), names])


def test_a_late_price_is_caught(monkeypatch):
    # The same day's price isn't posted until 1:30 PM, after the deadline.
    monkeypatch.setattr(inputs_module, "PRICE_DAYS", [0, 7])
    inputs, known_at = build_inputs(*make_tables(*PERIODS[0]))
    with pytest.raises(ValueError, match="price_0_days_ago"):
        check_no_late_inputs(inputs, known_at)


def test_a_one_day_old_forecast_is_caught(monkeypatch):
    # This is why previous_day1 isn't safe.
    monkeypatch.setattr(inputs_module, "FORECAST_LEAD", pd.Timedelta(hours=24))
    inputs, known_at = build_inputs(*make_tables(*PERIODS[0]))
    with pytest.raises(ValueError, match="city_temperature"):
        check_no_late_inputs(inputs, known_at)


def test_an_input_with_no_known_time_is_caught():
    inputs, known_at = build_inputs(*make_tables(*PERIODS[0]))
    inputs["mystery"] = 1.0
    with pytest.raises(ValueError, match="mystery"):
        check_no_late_inputs(inputs, known_at)


def test_deadline_is_10am_the_day_before():
    hours = pd.Series(pd.to_datetime(["2025-08-13 00:00-05:00", "2025-08-13 23:00-05:00"]))
    limits = deadline(hours.dt.tz_convert("US/Central"))
    assert (limits == pd.Timestamp("2025-08-12 10:00-05:00")).all()


def test_earlier_prices_come_from_the_right_hours():
    inputs, _ = build_inputs(*make_tables(*PERIODS[0]))
    target = "2025-08-13 17:00-05:00"
    for days, source in [(1, "2025-08-12"), (2, "2025-08-11"), (7, "2025-08-06")]:
        expected = value_at(inputs, f"{source} 17:00-05:00", "SPP")
        assert value_at(inputs, target, f"price_{days}_days_ago") == expected


def test_latest_day_average_is_the_day_before_in_the_same_zone():
    prices, weather = make_tables(*PERIODS[0])
    inputs, _ = build_inputs(prices, weather)
    day = prices["Interval Start"].dt.strftime("%Y-%m-%d") == "2025-08-12"
    expected = prices[day & (prices["Location"] == "LZ_WEST")]["SPP"].mean()
    for hour in ["00", "23"]:
        got = value_at(inputs, f"2025-08-13 {hour}:00-05:00", "latest_day_average_price")
        assert got == pytest.approx(expected)


def test_spring_blanks_only_the_hour_that_never_happened():
    inputs, _ = build_inputs(*make_tables(*PERIODS[1]))
    assert pd.isna(value_at(inputs, "2025-03-10 02:00-05:00", "price_1_days_ago"))
    assert pd.isna(value_at(inputs, "2025-03-11 02:00-05:00", "price_2_days_ago"))
    assert pd.isna(value_at(inputs, "2025-03-16 02:00-05:00", "price_7_days_ago"))
    assert value_at(inputs, "2025-03-10 03:00-05:00", "price_1_days_ago") == value_at(
        inputs, "2025-03-09 03:00-05:00", "SPP"
    )


def test_fall_uses_the_first_1am_price_but_each_hours_own_weather():
    prices, weather = make_tables(*PERIODS[2])
    inputs, _ = build_inputs(prices, weather)
    first, second = "2025-11-02 01:00-05:00", "2025-11-02 01:00-06:00"

    assert value_at(inputs, "2025-11-03 01:00-06:00", "price_1_days_ago") == value_at(
        inputs, first, "SPP"
    )
    midland = weather[weather["Place"] == "Midland"].set_index("Interval Start")["Temperature"]
    for time in [first, second]:
        assert value_at(inputs, time, "city_temperature") == midland[pd.Timestamp(time)]


def test_the_real_price_is_not_an_input():
    inputs, known_at = build_inputs(*make_tables(*PERIODS[0]))
    assert "SPP" not in input_names(inputs)
    assert (hours_to_spare(known_at) >= 0).all()


def test_final_price_is_11pm_the_day_before():
    inputs, _ = build_inputs(*make_tables(*PERIODS[0]))
    expected = value_at(inputs, "2025-08-12 23:00-05:00", "SPP")
    for hour in ["00", "23"]:
        assert value_at(inputs, f"2025-08-13 {hour}:00-05:00", "latest_day_final_price") == expected


def test_day_before_weather_is_the_same_clock_hour_one_day_earlier():
    prices, weather = make_tables(*PERIODS[0])
    inputs, known_at = build_inputs(prices, weather)
    target = "2025-08-13 17:00-05:00"
    for name in ["city_temperature", "panhandle_wind"]:
        earlier = value_at(inputs, "2025-08-12 17:00-05:00", name)
        assert value_at(inputs, target, f"day_before_{name}") == earlier
        # It was known exactly a day sooner.
        gap = value_at(known_at, target, name) - value_at(known_at, target, f"day_before_{name}")
        assert gap == pd.Timedelta(hours=24)


@pytest.mark.parametrize(
    "temperature, expected",
    # The degrees past each mark, for below 50, below 32, above 75 and above 95.
    [(60, [0, 0, 0, 0]), (40, [10, 0, 0, 0]), (12, [38, 20, 0, 0]), (80, [0, 0, 5, 0]), (105, [0, 0, 30, 10])],
)
def test_cold_and_heat_count_degrees_past_each_mark(temperature, expected):
    prices, weather = make_tables(*PERIODS[0])
    inputs, _ = build_inputs(prices, weather.assign(Temperature=float(temperature)))
    names = ["cold_below_50", "cold_below_32", "heat_above_75", "heat_above_95"]
    for place in ("city", "texas"):
        assert [value_at(inputs, "2025-08-13 17:00-05:00", f"{place}_{name}") for name in names] == expected


def test_a_blank_forecast_leaves_cold_and_heat_blank():
    # Not 0, which would claim the weather was mild.
    prices, weather = make_tables(*PERIODS[0])
    inputs, _ = build_inputs(prices, weather.assign(Temperature=float("nan")))
    assert pd.isna(value_at(inputs, "2025-08-13 17:00-05:00", "city_cold_below_32"))
    assert pd.isna(value_at(inputs, "2025-08-13 17:00-05:00", "texas_cold_below_32"))


def test_texas_temperature_is_the_average_of_the_8_cities():
    prices, weather = make_tables(*PERIODS[0])
    weather["Temperature"] = weather["Place"].map({"Dallas": 20.0, "Houston": 60.0}).fillna(50.0)
    inputs, _ = build_inputs(prices, weather)
    for zone in CITIES:  # (20 + 60 + 6 x 50) / 8. The three wind areas don't count.
        assert value_at(inputs, "2025-08-13 17:00-05:00", "texas_temperature", zone) == 47.5


def sunny_from_10_to_3(weather, side):
    """500 watts per square meter for 5 hours a day on one side of Texas, and none on the other."""
    sunny = weather["Interval Start"].dt.hour.isin(range(11, 16)) & weather["Place"].isin(SUN_PLACES[side])
    return weather.assign(Sunshine=500.0 * sunny)


# A normal day, and both clock changes. Every hour of a day gets the same number.
@pytest.mark.parametrize("day, period", [("2025-08-13", 0), ("2025-03-09", 1), ("2025-11-02", 2)])
def test_a_days_sunshine_adds_up_its_hours(day, period):
    prices, weather = make_tables(*PERIODS[period])
    inputs, known_at = build_inputs(prices, sunny_from_10_to_3(weather, "west"))
    rows = inputs["Interval Start"].dt.strftime("%Y-%m-%d") == day
    assert (inputs.loc[rows, "west_sunshine"] == 2.5).all()  # 500 watts x 5 hours
    assert (inputs.loc[rows, "east_sunshine"] == 0).all()
    # It takes the whole day's forecast, so it's known when the last hour's is.
    last_hour = known_at.loc[rows, "city_temperature"].max()
    assert (known_at.loc[rows, "west_sunshine"] == last_hour).all()


@pytest.mark.parametrize("how", ["blank", "not there"])
def test_one_missing_hour_leaves_the_whole_days_sunshine_blank(how):
    # Adding up the other 23 would make a sunny day look cloudy.
    prices, weather = make_tables(*PERIODS[0])
    gone = (weather["Interval Start"] == pd.Timestamp("2025-08-13 12:00-05:00")) & (weather["Place"] == "Midland")
    if how == "blank":
        weather.loc[gone, "Sunshine"] = float("nan")
    else:
        weather = weather[~gone]
    inputs, known_at = build_inputs(prices, weather)
    assert pd.isna(value_at(inputs, "2025-08-13 17:00-05:00", "west_sunshine"))
    assert pd.isna(value_at(known_at, "2025-08-13 17:00-05:00", "west_sunshine"))
    assert value_at(inputs, "2025-08-13 17:00-05:00", "east_sunshine") > 0
    assert value_at(inputs, "2025-08-12 17:00-05:00", "west_sunshine") > 0


@pytest.mark.parametrize("day, hours", [("2025-08-21", 24), ("2025-03-09", 23), ("2025-11-02", 25)])
def test_a_blank_day_has_every_zone_and_hour_but_no_prices(day, hours):
    target = pd.Timestamp(day, tz="US/Central")
    prices, weather = make_tables(target - pd.DateOffset(days=10), target - pd.DateOffset(days=1))
    inputs, known_at = build_inputs(add_blank_day(prices, target), weather)
    rows = inputs[inputs["Interval Start"].dt.normalize() == target]
    assert len(rows) == hours * len(CITIES)
    assert rows["SPP"].isna().all()
    assert rows["latest_day_average_price"].notna().all()
    check_no_late_inputs(inputs, known_at)
