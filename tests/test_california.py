"""Tests for trying the bot on California, using small made-up tables."""

import numpy as np
import pandas as pd
import pytest

from bot import BOT_INPUTS, walk_forward
from california import CALIFORNIA, CALIFORNIA_TIME, bot_inputs
from download_california import tidy_month
from inputs import build_inputs, check_no_late_inputs, deadline, input_names


def make_hours(first, last):
    start, end = pd.Timestamp(first, tz=CALIFORNIA_TIME), pd.Timestamp(last, tz=CALIFORNIA_TIME)
    return pd.date_range(start, end + pd.DateOffset(days=1), freq="h", inclusive="left")


def make_market(first="2026-03-01", last="2026-03-20"):
    """Prices that count up, and weather that's different in every place."""
    hours = make_hours(first, last)
    prices = pd.DataFrame([(hour, zone) for hour in hours for zone in CALIFORNIA.zones], columns=["Interval Start", "Location"])
    prices = prices.assign(SPP=np.arange(len(prices), dtype=float), **{"Location Type": "Load Zone"})
    places = [name for name, _, _ in [*CALIFORNIA.cities, *CALIFORNIA.wind_areas]]
    weather = pd.concat([
        pd.DataFrame({"Interval Start": hours, "Place": place, "Temperature": 50.0 + i, "Wind Speed": 5.0 + i, "Sunshine": 100.0 * i})
        for i, place in enumerate(places)
    ])
    return prices, weather


def test_it_gets_the_same_inputs_as_in_texas_place_for_place():
    match = {
        "texas": "california", "sweetwater": "altamont", "mccamey": "tehachapi", "panhandle": "gorgonio",
        "west_sunshine": "north_sunshine", "east_sunshine": "south_sunshine",
    }
    inputs, _ = build_inputs(*make_market(), CALIFORNIA)
    expected = set()
    for name in BOT_INPUTS:
        for texas, california in match.items():
            name = name.replace(texas, california)
        expected.add(name)
    assert set(bot_inputs(inputs)) == expected and len(bot_inputs(inputs)) == len(BOT_INPUTS)
    assert set(input_names(inputs)) - set(bot_inputs(inputs)) == {"hour", "weekday", "month"}


def test_the_deadline_is_10_am_in_california():
    inputs, known_at = build_inputs(*make_market(), CALIFORNIA)
    check_no_late_inputs(inputs, known_at)
    hours = pd.Series(make_hours("2026-03-10", "2026-03-10"))
    assert deadline(hours).unique().tolist() == [pd.Timestamp("2026-03-09 10:00", tz=CALIFORNIA_TIME)]
    # A forecast published at 10:01 AM there would be late.
    late = known_at.assign(city_temperature=deadline(known_at["Interval Start"]) + pd.Timedelta(minutes=1))
    with pytest.raises(ValueError, match="city_temperature"):
        check_no_late_inputs(inputs, late)


def test_the_weather_comes_from_the_right_places():
    inputs, _ = build_inputs(*make_market(), CALIFORNIA)
    row = inputs[(inputs["Location"] == "DLAP_SDGE-APND")].iloc[-1]
    # In the made-up weather, the places are numbered 0 to 10 in the order they're listed.
    assert row["city_temperature"] == 50 + 6  # San Diego
    assert row["california_temperature"] == pytest.approx(50 + np.mean(range(8)))
    assert (row["altamont_wind"], row["tehachapi_wind"], row["gorgonio_wind"]) == (13, 14, 15)
    assert row["north_sunshine"] == pytest.approx(24 * 100 * np.mean([0, 1, 2, 3]) / 1000)
    assert row["south_sunshine"] == pytest.approx(24 * 100 * np.mean([9, 10, 5]) / 1000)


# The days after both clock changes, and a summer Wednesday.
@pytest.mark.parametrize("target", ["2026-03-09", "2026-07-15", "2026-11-02"])
def test_changing_the_future_changes_no_forecast_in_california(target):
    # By 10 AM Pacific the day before, the target day has no prices yet, and nobody has made
    # a 48-hour forecast for the day after it. Turn both into nonsense.
    day = pd.Timestamp(target, tz=CALIFORNIA_TIME)
    prices, weather = make_market(f"{day - pd.DateOffset(days=220):%Y-%m-%d}", f"{day + pd.DateOffset(days=3):%Y-%m-%d}")
    random = np.random.default_rng(4)
    columns = ["Temperature", "Wind Speed", "Sunshine"]
    prices["SPP"] = random.normal(40, 15, len(prices))
    weather[columns] = random.uniform(0, 100, (len(weather), 3))

    def forecast():
        inputs, _ = build_inputs(prices, weather, CALIFORNIA)
        return walk_forward(inputs, target, target, names=bot_inputs(inputs))["Forecast"]

    honest = forecast()
    prices.loc[prices["Interval Start"] >= day, "SPP"] = 1e6
    weather.loc[weather["Interval Start"] >= day + pd.DateOffset(days=1), columns] = -1e6
    pd.testing.assert_series_equal(honest, forecast(), check_exact=True)
    assert len(honest) == 3 * (23 if target == "2026-03-09" else 24)  # 2 AM had no "yesterday"

    # One price from the day before does matter, so this test can fail.
    prices.loc[prices["Interval Start"] == day - pd.Timedelta(hours=6), "SPP"] += 500
    assert not np.allclose(honest, forecast())


def raw_month(first="2026-11-01", last="2026-11-02"):
    """What the service sends: the total price and its parts for each hour, in any order."""
    rows = [
        (hour, zone, kind, price)
        for hour in make_hours(first, last)
        for zone in CALIFORNIA.zones
        for kind, price in [("MCE", 30.0), ("LMP", 42.0), ("MCC", 11.0), ("MCL", 1.0)]
    ]
    return pd.DataFrame(rows, columns=["Interval Start", "NODE", "LMP_TYPE", "MW"]).sample(frac=1, random_state=1)


def test_a_month_keeps_only_total_prices_for_every_hour():
    first, end = pd.Timestamp("2026-11-01", tz=CALIFORNIA_TIME), pd.Timestamp("2026-11-03", tz=CALIFORNIA_TIME)
    month = tidy_month(raw_month(), first, end)
    assert len(month) == 49 * 3  # the clocks change on November 1, so that day has 25 hours
    assert set(month["SPP"]) == {42.0} and month["Interval Start"].is_monotonic_increasing


@pytest.mark.parametrize("damage", [
    lambda raw: raw[raw["Interval Start"] != raw["Interval Start"].max()],  # an hour is missing
    lambda raw: pd.concat([raw, raw[raw["LMP_TYPE"] == "LMP"].head(1)]),  # one comes twice
    lambda raw: raw.assign(MW=raw["MW"].where(raw["NODE"] != "DLAP_SCE-APND")),  # a zone is blank
])
def test_a_month_with_holes_is_refused(damage):
    first, end = pd.Timestamp("2026-11-01", tz=CALIFORNIA_TIME), pd.Timestamp("2026-11-03", tz=CALIFORNIA_TIME)
    with pytest.raises(RuntimeError, match="missing or extra hours"):
        tidy_month(damage(raw_month()), first, end)
