"""Tests for the score report, using small made-up tables."""

import pandas as pd
import pytest

from score_report import compare_forecasts, error_table, last_12_months, mark_expensive

BLANK = float("nan")


def test_an_hour_blank_in_either_forecast_is_dropped_from_both():
    # Hour 3 is blank for the guess and hour 4 is blank for the model. Those are
    # also the hours where the other forecast is furthest off.
    actual = pd.Series([30.0, 40.0, 50.0, 60.0])
    model = pd.Series([32.0, 36.0, 150.0, BLANK])
    guess = pd.Series([20.0, 46.0, BLANK, 260.0])

    result = compare_forecasts(actual, model, guess)

    assert result["hours"] == 2
    assert result["model error"] == pytest.approx(3)  # misses of 2 and 4
    assert result["simple guess error"] == pytest.approx(8)  # misses of 10 and 6
    assert result["relative error"] == pytest.approx(3 / 8)


def test_an_hour_with_no_real_price_is_dropped():
    result = compare_forecasts(
        pd.Series([30.0, BLANK]), pd.Series([32.0, 99.0]), pd.Series([20.0, 99.0])
    )
    assert result["hours"] == 1


def make_table(first_hour, prices, guesses, zone="LZ_HOUSTON"):
    hours = pd.date_range(first_hour, periods=len(prices), freq="h", tz="US/Central")
    return pd.DataFrame(
        {"Interval Start": hours, "Location": zone, "SPP": prices, "Simple Guess": guesses}
    )


def test_top_5_percent_is_picked_separately_for_each_zone():
    cheap = make_table("2026-01-01", [float(i) for i in range(1, 101)], 0.0)
    dear = make_table("2026-01-01", [float(i) for i in range(1001, 1101)], 0.0, "LZ_WEST")
    table = pd.concat([cheap, dear], ignore_index=True)

    picked = table[mark_expensive(table)]

    assert sorted(picked["SPP"]) == [96, 97, 98, 99, 100, 1096, 1097, 1098, 1099, 1100]


def test_months_are_scored_separately_and_the_total_counts_every_hour():
    # The last hour of January, then two hours of February. Misses: 10, 1, 1.
    table = make_table("2026-01-31 23:00", [10.0, 10.0, 10.0], [20.0, 11.0, 9.0])
    errors = error_table(table)["LZ_HOUSTON"]

    assert errors["2026-01"] == pytest.approx(10)
    assert errors["2026-02"] == pytest.approx(1)
    assert errors["All"] == pytest.approx(4)  # (10 + 1 + 1) / 3


def test_last_12_months_starts_a_year_before_the_end():
    hours = pd.date_range("2025-01-01", "2026-12-24", freq="h", tz="US/Central", inclusive="left")
    kept = last_12_months(pd.DataFrame({"Interval Start": hours}))["Interval Start"]
    assert kept.min() == pd.Timestamp("2025-12-24 00:00", tz="US/Central")
    assert kept.max() == pd.Timestamp("2026-12-23 23:00", tz="US/Central")
