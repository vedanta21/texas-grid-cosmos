"""Tests for the weather download that don't need the internet."""

import pandas as pd

from download_weather import VARIABLES, find_gaps

BLANK = float("nan")


def test_only_two_day_old_forecasts_are_requested():
    assert VARIABLES
    assert all(name.endswith("_previous_day2") for name in VARIABLES)


def test_gaps_are_found_for_each_place():
    hours = pd.date_range("2025-08-01", periods=5, freq="h", tz="US/Central")
    austin = pd.DataFrame(
        {
            "Interval Start": hours,
            "Place": "Austin",
            "Temperature": [BLANK, BLANK, 90.0, BLANK, 91.0],
            "Wind Speed": 10.0,
            "Sunshine": 500.0,
            "Wind Direction": 180.0,
        }
    )
    houston = austin.assign(Place="Houston", Temperature=95.0)

    gaps = find_gaps(pd.concat([austin, houston]))

    assert list(gaps["Place"]) == ["Austin", "Austin"]
    assert list(gaps["Column"]) == ["Temperature", "Temperature"]
    assert list(gaps["Hours"]) == [2, 1]
    assert list(gaps["From"]) == [hours[0], hours[3]]
