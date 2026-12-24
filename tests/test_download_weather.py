"""Tests for the weather download that don't need the internet."""

import pandas as pd
import pytest

import download_weather
from download_weather import VARIABLES, download_places, find_gaps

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


@pytest.fixture
def asked(monkeypatch):
    """The quarters that get downloaded, from a pretend service that always has every hour."""
    quarters = []

    def made_up_part(latitude, longitude, first_day, last_day):
        quarters.append(f"{first_day:%Y-%m-%d}")
        hours = pd.date_range(first_day, last_day + pd.DateOffset(days=1), freq="h", inclusive="left", tz="UTC")
        return pd.DataFrame({"Interval Start": hours, **{column: 1.0 for column in VARIABLES.values()}})

    monkeypatch.setattr(download_weather, "download_part", made_up_part)
    monkeypatch.setattr(download_weather, "PAUSE_SECONDS", 0)
    monkeypatch.setattr(download_weather, "FIRST_YEAR", 2026)
    return quarters


def download(folder, now):
    now = pd.Timestamp(now, tz="US/Central")
    weather, expected = download_places([("Austin", 30.27, -97.74)], "US/Central", folder, now)
    assert list(weather["Interval Start"]) == list(expected)


def test_a_quarter_is_kept_only_once_its_last_forecasts_are_surely_out(asked, tmp_path):
    def asked_on(now):
        asked.clear()
        download(tmp_path, now)
        return list(asked)

    autumn, winter = "2026-10-01", "2027-01-01"
    assert asked_on("2026-12-30 06:30") == ["2026-01-01", "2026-04-01", "2026-07-01", autumn, winter]
    # The last of December could still be missing or late, so it's downloaded again for a week.
    assert asked_on("2026-12-31 06:30") == [autumn, winter]
    assert asked_on("2027-01-05 06:30") == [autumn, winter]
    assert asked_on("2027-01-08 06:30") == [autumn, winter]  # now it's kept
    assert asked_on("2027-01-09 06:30") == [winter]


def test_a_quarter_cut_off_while_saving_is_downloaded_again(asked, monkeypatch, tmp_path):
    write = pd.DataFrame.to_csv

    def write_half(table, path, **options):
        write(table.head(len(table) // 2), path, **options)
        raise KeyboardInterrupt

    with monkeypatch.context() as cut_off:
        cut_off.setattr(pd.DataFrame, "to_csv", write_half)
        with pytest.raises(KeyboardInterrupt):
            download(tmp_path, "2026-12-30 06:30")
    assert asked == ["2026-01-01"]

    asked.clear()
    download(tmp_path, "2026-12-30 06:30")  # it also checks that no hour is missing
    assert asked[0] == "2026-01-01"
