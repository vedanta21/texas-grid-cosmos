"""Tests for the simple guess, mostly around the days the clocks change.

These use small made-up tables, not market data. Each hour's price is just its
position in the list (0, 1, 2, ...), so every price points to exactly one hour.
"""

import pandas as pd

from simple_guess import add_simple_guess


def make_prices(first_day, last_day, zone="LZ_HOUSTON", kind="Load Zone", add=0):
    start = pd.Timestamp(first_day, tz="US/Central")
    end = pd.Timestamp(last_day, tz="US/Central") + pd.DateOffset(days=1)
    hours = pd.date_range(start, end, freq="h", inclusive="left")
    return pd.DataFrame(
        {
            "Interval Start": hours,
            "Location": zone,
            "Location Type": kind,
            "SPP": [float(i + add) for i in range(len(hours))],
        }
    )


def value_at(table, time, column):
    """Look up one hour. The offset in the time picks which 1 AM we mean."""
    row = table[table["Interval Start"] == pd.Timestamp(time)]
    assert len(row) == 1
    return row[column].iloc[0]


def check_guess(table, target, source):
    """The guess for the target hour should be the price at the source hour."""
    assert value_at(table, target, "Simple Guess") == value_at(table, source, "SPP")


def test_normal_week():
    table = add_simple_guess(make_prices("2025-08-01", "2025-08-31"))
    check_guess(table, "2025-08-13 17:00-05:00", "2025-08-06 17:00-05:00")


def test_first_week_is_blank():
    table = add_simple_guess(make_prices("2025-08-01", "2025-08-31"))
    assert table["Simple Guess"].isna().sum() == 7 * 24
    assert pd.isna(value_at(table, "2025-08-07 23:00-05:00", "Simple Guess"))
    check_guess(table, "2025-08-08 00:00-05:00", "2025-08-01 00:00-05:00")


# Spring: on March 9, 2025 the clocks jump from 2 AM to 3 AM.


def test_spring_keeps_the_same_clock_hour():
    table = add_simple_guess(make_prices("2025-03-01", "2025-03-31"))
    # 168 hours back would land on 4 PM. We want 5 PM.
    check_guess(table, "2025-03-10 17:00-05:00", "2025-03-03 17:00-06:00")


def test_spring_hour_that_never_happened_is_blank():
    table = add_simple_guess(make_prices("2025-03-01", "2025-03-31"))
    assert pd.isna(value_at(table, "2025-03-16 02:00-05:00", "Simple Guess"))
    # The hours on either side still have guesses.
    check_guess(table, "2025-03-16 01:00-05:00", "2025-03-09 01:00-06:00")
    check_guess(table, "2025-03-16 03:00-05:00", "2025-03-09 03:00-05:00")


# Fall: on November 2, 2025 the clocks go back, so 1 AM happens twice.
# The first 1 AM is -05:00 and the second is -06:00.


def test_fall_keeps_the_same_clock_hour():
    table = add_simple_guess(make_prices("2025-10-20", "2025-11-20"))
    # 168 hours back would land on 6 PM. We want 5 PM.
    check_guess(table, "2025-11-03 17:00-06:00", "2025-10-27 17:00-05:00")


def test_fall_uses_the_first_of_the_two_1ams():
    table = add_simple_guess(make_prices("2025-10-20", "2025-11-20"))
    check_guess(table, "2025-11-09 01:00-06:00", "2025-11-02 01:00-05:00")


def test_fall_first_1am_is_used_even_if_rows_are_shuffled():
    prices = make_prices("2025-10-20", "2025-11-20").iloc[::-1]
    table = add_simple_guess(prices)
    check_guess(table, "2025-11-09 01:00-06:00", "2025-11-02 01:00-05:00")


def test_fall_both_1ams_get_the_same_guess():
    table = add_simple_guess(make_prices("2025-10-20", "2025-11-20"))
    check_guess(table, "2025-11-02 01:00-05:00", "2025-10-26 01:00-05:00")
    check_guess(table, "2025-11-02 01:00-06:00", "2025-10-26 01:00-05:00")


def test_zones_stay_separate_and_hubs_are_left_out():
    houston = make_prices("2025-08-01", "2025-08-31")
    west = make_prices("2025-08-01", "2025-08-31", zone="LZ_WEST", add=5000)
    hub = make_prices("2025-08-01", "2025-08-31", zone="HB_WEST", kind="Trading Hub")
    table = add_simple_guess(pd.concat([houston, west, hub]))

    assert set(table["Location"]) == {"LZ_HOUSTON", "LZ_WEST"}
    assert len(table) == len(houston) + len(west)
    for zone in ["LZ_HOUSTON", "LZ_WEST"]:
        check_guess(
            table[table["Location"] == zone],
            "2025-08-13 17:00-05:00",
            "2025-08-06 17:00-05:00",
        )
