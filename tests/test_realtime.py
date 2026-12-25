"""Tests for the real-time prices: reading ERCOT's table, and grading the guesses."""

import pandas as pd
import pytest
from gridstatus import Ercot

from download_realtime import hourly_prices, quarter_prices
from places import CITIES
from prices import REALTIME_FILE, load_realtime
from realtime import grade_real_time

ZONES = list(CITIES)


def make_table(day, clock_hours, repeated=(), zones=ZONES):
    """Like ERCOT's yearly file: every quarter hour has a plain price and a weighted one, plus a trading hub's."""
    rows = []
    flags = [(hour, "N") for hour in clock_hours] + [(hour, "Y") for hour in repeated]
    for hour, flag in flags:
        for quarter in (1, 2, 3, 4):
            price = 10 * hour + quarter + (1000 if flag == "Y" else 0)
            for name, kind, extra in [(zone, kind, extra) for zone in zones for kind, extra in (("LZ", 0), ("LZEW", 500))] + [("HB_WEST", "HU", 900)]:
                rows.append((f"{pd.Timestamp(day):%m/%d/%Y}", hour + 1, quarter, flag, name, kind, price + extra))
    columns = [
        "Delivery Date", "Delivery Hour", "Delivery Interval", "Repeated Hour Flag",
        "Settlement Point Name", "Settlement Point Type", "Settlement Point Price",
    ]
    return pd.DataFrame(rows, columns=columns)


def hours_from(table):
    """From ERCOT's own table to hourly averages, in the same two steps as the download."""
    return hourly_prices(quarter_prices(Ercot(), table))


def test_an_hour_is_the_average_of_its_four_plain_prices():
    hourly = hours_from(make_table("2026-06-01", range(24)))
    assert len(hourly) == 24 * len(ZONES) and set(hourly["Location"]) == set(ZONES)
    at_five = hourly[hourly["Interval Start"] == pd.Timestamp("2026-06-01 05:00", tz="US/Central")]
    assert (at_five["Real Time"] == 52.5).all()  # 51, 52, 53 and 54, with nothing weighted mixed in


def test_an_hour_without_all_four_prices_is_left_out():
    table = make_table("2026-06-01", range(24))
    lost = (table["Delivery Hour"] == 8) & (table["Delivery Interval"] == 2) & (table["Settlement Point Name"] == "LZ_WEST")
    hourly = hours_from(table[~lost])
    west = hourly[hourly["Location"] == "LZ_WEST"]
    assert len(west) == 23 and 7 not in west["Interval Start"].dt.hour.tolist()
    assert len(hourly[hourly["Location"] == "LZ_NORTH"]) == 24


def test_both_clock_changes_keep_every_hour_apart():
    spring = hours_from(make_table("2026-03-08", [hour for hour in range(24) if hour != 2]))
    assert spring["Interval Start"].nunique() == 23
    fall = hours_from(make_table("2026-11-01", range(24), repeated=[1]))
    assert fall["Interval Start"].nunique() == 25
    west = fall[fall["Location"] == "LZ_WEST"].sort_values("Interval Start")
    assert west["Real Time"].tolist()[:4] == [2.5, 12.5, 1012.5, 22.5]  # 12 AM, the first 1 AM, the second one, 2 AM


def test_a_doubled_price_is_refused():
    table = make_table("2026-06-01", range(24))
    with pytest.raises(ValueError, match="there twice"):
        hours_from(pd.concat([table, table]))


def test_each_guess_is_graded_on_the_same_hours():
    hours = pd.to_datetime(["2026-01-05 00:00", "2026-01-05 01:00", "2026-01-06 00:00", "2026-01-07 00:00"]).tz_localize("US/Central")
    graded = pd.DataFrame({
        "Interval Start": hours, "Location": "LZ_WEST",
        "SPP": [30.0, 50.0, 100.0, 1.0], "Forecast": [20.0, 40.0, 60.0, 1.0], "Yesterday": [0.0, 0.0, 0.0, 1.0],
    })
    real = pd.DataFrame({"Interval Start": hours[:3], "Location": "LZ_WEST", "Real Time": [20.0, 60.0, 40.0]})
    assert grade_real_time(graded, real) == {
        "first": "2026-01-05", "last": "2026-01-06", "hours": 3,  # the 7th has no real-time price yet
        "misses": {"auction": 26.67, "bot": 13.33, "yesterday": 40.0},
        "auction_average": 60.0, "real_average": 40.0, "auction_higher": 0.666667,
        "widest": {"day": "2026-01-06", "auction": 100.0, "real": 40.0},
    }


@pytest.mark.skipif(not REALTIME_FILE.exists(), reason="needs the downloaded real-time prices")
def test_the_real_file_has_every_zone_in_every_hour():
    prices = load_realtime()
    times = prices["Interval Start"]
    expected = pd.date_range(times.min(), times.max(), freq="h")
    assert len(prices) == len(expected) * len(ZONES)
    assert not prices.duplicated(["Interval Start", "Location"]).any() and prices["Real Time"].notna().all()
    assert times.min() == pd.Timestamp("2024-01-01", tz="US/Central")  # never 2021
