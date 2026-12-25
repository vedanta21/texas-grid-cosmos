"""Tests for download_realtime.py: every hour is the average of its four 15-minute prices."""

import pandas as pd
import pytest

from download_realtime import hourly_prices
from prices import QUARTERS_FILE, REALTIME_FILE, TEXAS_TIME, load_quarters, load_realtime


def quarters(start, prices):
    times = pd.date_range(pd.Timestamp(start, tz=TEXAS_TIME), periods=len(prices), freq="15min")
    return pd.DataFrame({"Interval Start": times, "Location": "LZ_WEST", "Real Time": prices})


def test_an_hour_is_the_average_of_its_four_prices():
    hours = hourly_prices(quarters("2025-06-01", [10, 20, 30, 40, -5, -5, 5, 5]))
    assert hours["Real Time"].tolist() == [25, 0]


def test_an_hour_that_lacks_a_price_is_left_out():
    hours = hourly_prices(quarters("2025-06-01", [10, 20, 30, 40, 50, 60, 70]))
    assert hours["Interval Start"].dt.hour.tolist() == [0]


def test_the_two_1_ams_in_november_stay_apart():
    hours = hourly_prices(quarters("2025-11-02", [1] * 4 + [2] * 4 + [3] * 4 + [4] * 4))
    assert hours["Interval Start"].dt.hour.tolist() == [0, 1, 1, 2]
    assert hours["Real Time"].tolist() == [1, 2, 3, 4]


@pytest.mark.skipif(not (QUARTERS_FILE.exists() and REALTIME_FILE.exists()), reason="needs the downloaded prices")
def test_the_saved_hours_are_the_averages_of_the_saved_quarters():
    pd.testing.assert_frame_equal(hourly_prices(load_quarters()), load_realtime())
