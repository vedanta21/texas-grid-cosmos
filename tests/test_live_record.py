"""Tests for the live record. It must never take a late forecast or change an old one."""

import pandas as pd
import pytest

from bot import INPUT_GROUPS
from live_record import add_forecast, load_live, next_open_day
from places import CITIES


def texas(time):
    return pd.Timestamp(time, tz="US/Central")


def make_forecast(day):
    start = texas(day)
    hours = pd.date_range(start, start + pd.DateOffset(days=1), freq="h", inclusive="left")
    rows = [(hour, zone, 30.0 + i / 100) for i, hour in enumerate(hours) for zone in CITIES]
    table = pd.DataFrame(rows, columns=["Interval Start", "Location", "Forecast"])
    return table.assign(Typical=25.0, **{group: 1.0 for group in INPUT_GROUPS})


@pytest.mark.parametrize(
    "now, day",
    [
        ("2026-12-23 23:00", "2026-12-25"),  # tomorrow's auction closed this morning
        ("2026-12-24 09:59:59", "2026-12-25"),
        ("2026-12-24 10:00:00", "2026-12-26"),
        # 10 AM on the clock, even on the days when the clocks change.
        ("2026-03-08 09:59", "2026-03-09"),
        ("2026-03-08 10:00", "2026-03-10"),
        ("2026-11-01 09:59", "2026-11-02"),
        ("2026-11-01 10:00", "2026-11-03"),
    ],
)
def test_the_next_open_day_moves_on_at_10_am(now, day):
    assert next_open_day(texas(now)) == texas(day)
    # The same moment, on a computer set to another time zone.
    assert next_open_day(texas(now).tz_convert("Asia/Tokyo")) == texas(day)


@pytest.mark.parametrize("day, before", [("2026-12-25", "2026-12-24"), ("2026-03-09", "2026-03-08")])
def test_a_forecast_is_refused_from_10_am_the_day_before(tmp_path, day, before):
    record = tmp_path / "live.csv"
    for late in ["10:00:00", "10:00:01", "23:00:00"]:
        with pytest.raises(ValueError, match="Too late"):
            add_forecast(make_forecast(day), texas(f"{before} {late}"), record)
    assert not record.exists()

    add_forecast(make_forecast(day), texas(f"{before} 09:59:59"), record)
    assert load_live(record)["Issued At"].unique() == [texas(f"{before} 09:59:59")]


def test_a_second_forecast_for_a_day_is_refused_and_changes_nothing(tmp_path):
    record = tmp_path / "live.csv"
    add_forecast(make_forecast("2026-12-25"), texas("2026-12-24 08:00"), record)
    before = record.read_bytes()
    with pytest.raises(ValueError, match="never change"):
        add_forecast(make_forecast("2026-12-25"), texas("2026-12-24 09:00"), record)
    assert record.read_bytes() == before


def test_the_record_only_grows(tmp_path):
    record = tmp_path / "live.csv"
    add_forecast(make_forecast("2026-12-25"), texas("2026-12-24 08:00"), record)
    first = record.read_bytes()
    add_forecast(make_forecast("2026-12-26"), texas("2026-12-25 08:00"), record)
    assert record.read_bytes().startswith(first)
    assert len(load_live(record)) == 2 * 24 * len(CITIES)


@pytest.mark.parametrize("day, before, hours", [("2026-11-01", "2026-10-31", 25), ("2026-03-08", "2026-03-07", 23)])
def test_what_comes_back_is_what_went_in(tmp_path, day, before, hours):
    record = tmp_path / "live.csv"
    forecast = make_forecast(day)
    add_forecast(forecast, texas(f"{before} 08:00"), record)
    saved = load_live(record)
    assert len(saved) == hours * len(CITIES)
    pd.testing.assert_frame_equal(saved[list(forecast)], forecast, check_dtype=False)


def test_two_days_at_once_is_refused(tmp_path):
    two = pd.concat([make_forecast("2026-12-25"), make_forecast("2026-12-26")])
    with pytest.raises(ValueError, match="one day"):
        add_forecast(two, texas("2026-12-24 08:00"), tmp_path / "live.csv")
