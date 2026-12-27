"""Tests for the prices, weather and results that come with the code."""

import json

import numpy as np
import pandas as pd
import pytest

import freeze
import history
import live_record
import prices as price_files
from bot import TEST_END, TEST_START
from bot_report import add_simple_guesses, keep_shared_hours
from places import CITIES, WIND_AREAS
from prices import PRICES_FILE, read_with_times
from score import mean_absolute_error

REAL_PRICES = PRICES_FILE  # before a test swaps in another folder


@pytest.fixture
def empty_folder(monkeypatch, tmp_path):
    """A fresh copy of the code, with nothing downloaded."""
    for module in (history, price_files):
        for name in ("PRICES_FILE", "WEATHER_FILE", "URI_FILE"):
            monkeypatch.setattr(module, name, tmp_path / "data" / f"{name}.csv")


def make_day(day, price):
    hours = live_record.hours_in(pd.Timestamp(day, tz="US/Central"))
    table = pd.MultiIndex.from_product([hours, CITIES], names=["Interval Start", "Location"]).to_frame(index=False)
    return table.assign(SPP=price, **{"Location Type": "Load Zone"})


def test_a_fresh_copy_has_every_price_and_forecast_it_needs(empty_folder):
    history.unpack()
    prices, weather = history.load_prices(), history.load_weather()
    hours = pd.date_range("2024-01-01", "2026-12-25", freq="h", inclusive="left", tz="US/Central")
    assert len(prices) == len(hours) * len(CITIES) and prices["SPP"].notna().all()
    assert prices["Interval Start"].unique().tolist() == hours.tolist()
    assert len(weather) == len(hours) * (len(CITIES) + len(WIND_AREAS))
    assert not weather.duplicated(["Interval Start", "Place"]).any()


def test_the_newest_days_come_from_the_live_record(empty_folder):
    for day, price in [("2026-12-25", 11.0), ("2026-12-26", 12.0)]:
        live_record.add_real_prices(make_day(day, price), pd.Timestamp(day, tz="US/Central"), pd.Timestamp("2026-12-26 13:00", tz="US/Central"))
    history.unpack()
    newest = history.load_prices().set_index("Interval Start")["SPP"]
    assert newest["2026-12-25"].eq(11).all() and newest["2026-12-26"].eq(12).all() and len(newest["2026-12-26"]) == 192
    pd.testing.assert_series_equal(history.saved_prices().set_index("Interval Start")["SPP"], newest)

    # Doing it again changes nothing, and prices that are already there aren't touched.
    before = history.PRICES_FILE.read_bytes()
    history.unpack()
    assert history.PRICES_FILE.read_bytes() == before


def test_what_was_downloaded_already_is_kept(empty_folder):
    history.unpack()
    more = pd.concat([history.load_prices(), history.as_table(history.as_lines(make_day("2026-12-25", 7.0)))])
    history.save_table(more, history.PRICES_FILE)
    live_record.add_real_prices(make_day("2026-12-25", 8.0), pd.Timestamp("2026-12-25", tz="US/Central"), pd.Timestamp("2026-12-26", tz="US/Central"))
    history.unpack()
    assert history.load_prices().set_index("Interval Start")["SPP"]["2026-12-25"].eq(7).all()


def test_the_frozen_prices_are_ercots():
    if not REAL_PRICES.exists():
        pytest.skip("needs the downloaded prices")
    frozen = history.as_table(read_with_times(history.FROZEN_PRICES, ["Interval Start"]))
    downloaded = read_with_times(REAL_PRICES, ["Interval Start"])
    both = frozen.merge(downloaded, on=["Interval Start", "Location"], suffixes=("", " Downloaded"))
    assert len(both) == len(frozen)
    # ERCOT can still correct a price after it's posted, so allow for a few.
    assert np.isclose(both["SPP"], both["SPP Downloaded"]).mean() > 0.999


def test_a_frozen_file_is_the_same_every_time(tmp_path):
    table = pd.DataFrame({"a": [1.5, 2.0], "b": ["x", None]})
    for name in ("one.csv.gz", "another.csv.gz"):
        freeze.save_frozen(table, tmp_path / name)
    assert (tmp_path / "one.csv.gz").read_bytes() == (tmp_path / "another.csv.gz").read_bytes()
    assert pd.read_csv(tmp_path / "one.csv.gz").equals(table)


def test_the_results_on_the_site_follow_from_the_files_in_the_repo():
    replays = read_with_times(history.FROZEN / "replays.csv.gz", ["Interval Start"])
    prices = history.as_table(read_with_times(history.FROZEN_PRICES, ["Interval Start"]))
    in_test = replays["Interval Start"].dt.strftime("%Y-%m-%d").between(TEST_START, TEST_END)
    rows = add_simple_guesses(replays[in_test].merge(prices[["Interval Start", "Location", "SPP"]], on=["Interval Start", "Location"]), prices)
    rows = keep_shared_hours(rows)
    results = json.loads((history.FROZEN / "test.json").read_text())

    def misses(rows):
        return {name: round(mean_absolute_error(rows["SPP"], rows[column]), 2) for name, column in
                {"bot": "Forecast", "last_week": "Last Week", "yesterday": "Yesterday"}.items()}

    assert results["scores"]["all"] == {"hours": len(rows), **misses(rows)}
    assert results["zones"] == {zone: {"hours": len(part), **misses(part)} for zone, part in rows.groupby("Location")}
    dearest = rows.groupby([rows["Interval Start"].dt.date, "Location"])["SPP"].transform("max")
    for name, part in {"calm": rows[dearest <= 100], "extreme": rows[dearest > 100]}.items():
        assert {key: results[name][key] for key in ("hours", "bot", "last_week", "yesterday")} == {"hours": len(part), **misses(part)}
    assert results["calm"]["zone_days"] + results["extreme"]["zone_days"] == 365 * 8

    by_day = {day: misses(part) for day, part in rows.groupby(rows["Interval Start"].dt.strftime("%Y-%m-%d"))}
    worst = sorted(by_day, key=lambda day: by_day[day]["bot"], reverse=True)[:10]
    assert [(day["hour"][:10], day["day_miss"], day["yesterday"], day["last_week"]) for day in results["worst"]] == [
        (day, by_day[day]["bot"], by_day[day]["yesterday"], by_day[day]["last_week"]) for day in worst
    ]
