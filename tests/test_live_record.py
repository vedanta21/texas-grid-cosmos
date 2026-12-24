"""Tests for the live record. It must never take a late forecast or change an old one."""

import resource
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pandas as pd
import pytest

import live_record
from bot import INPUT_GROUPS
from live_record import (
    COLUMNS, add_chances_to_record, add_forecast, add_ranges_to_record, hours_to_forecast, load_chances, load_live,
    load_ranges, missed_days, next_open_day,
)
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


@pytest.mark.parametrize(
    "written, now, missed",
    [
        (["2026-12-25"], "2026-12-24 06:11", []),
        (["2026-12-25"], "2026-12-25 09:59", []),  # there's still a minute left for the 26th
        (["2026-12-25"], "2026-12-25 10:00", ["2026-12-26"]),
        (["2026-12-25", "2026-12-28"], "2026-12-27 12:00", ["2026-12-26", "2026-12-27"]),
        # Around the clock changes, when a day is 23 or 25 hours long.
        (["2026-03-07", "2026-03-10"], "2026-03-09 12:00", ["2026-03-08", "2026-03-09"]),
        (["2026-10-31", "2026-11-03"], "2026-11-02 12:00", ["2026-11-01", "2026-11-02"]),
        ([], "2026-12-25 10:00", []),
    ],
)
def test_a_day_without_a_forecast_counts_as_missed_once_its_auction_closes(written, now, missed):
    live = pd.concat([make_forecast(day) for day in written]) if written else pd.DataFrame()
    assert missed_days(live, texas(now)) == [texas(day) for day in missed]
    assert missed_days(live, texas(now).tz_convert("Asia/Tokyo")) == [texas(day) for day in missed]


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


@pytest.mark.parametrize("already", [True, False])
def test_a_day_that_does_not_fit_on_the_disk_leaves_nothing_behind(tmp_path, already):
    record = tmp_path / "live.csv"
    record.touch()
    if already:
        add_forecast(make_forecast("2026-12-25"), texas("2026-12-24 08:00"), record)
    before = record.read_bytes()
    usual = resource.getrlimit(resource.RLIMIT_FSIZE)
    # As on a full disk, a write that goes past this size stops partway.
    resource.setrlimit(resource.RLIMIT_FSIZE, (len(before) + 5_000, usual[1]))
    try:
        with pytest.raises(OSError):
            add_forecast(make_forecast("2026-12-26"), texas("2026-12-25 08:00"), record)
    finally:
        resource.setrlimit(resource.RLIMIT_FSIZE, usual)
    assert record.read_bytes() == before

    # With room on the disk again, the day is still open.
    add_forecast(make_forecast("2026-12-26"), texas("2026-12-25 08:05"), record)
    assert len(load_live(record)) == (1 + already) * 24 * len(CITIES)


def test_a_lost_line_ending_does_not_join_two_days_into_one_line(tmp_path):
    record = tmp_path / "live.csv"
    add_forecast(make_forecast("2026-12-25"), texas("2026-12-24 08:00"), record)
    record.write_bytes(record.read_bytes().rstrip(b"\n"))
    add_forecast(make_forecast("2026-12-26"), texas("2026-12-25 08:00"), record)
    saved = load_live(record)
    assert len(saved) == 2 * 24 * len(CITIES)
    assert not saved.isna().any().any()


def test_the_record_has_a_column_for_every_group_of_inputs():
    assert sorted(COLUMNS[5:]) == sorted(INPUT_GROUPS)


def test_lines_from_before_a_new_group_stay_as_they_were(tmp_path):
    # The first live forecast was written before the bot looked at sunshine, so its
    # lines are one number shorter than the ones that come after it.
    record = tmp_path / "live.csv"
    add_forecast(make_forecast("2026-12-25"), texas("2026-12-24 08:00"), record)
    header, *lines = record.read_text().splitlines()
    shorter = "\n".join([header, *(line.rpartition(",")[0] for line in lines)]) + "\n"
    record.write_text(shorter)

    add_forecast(make_forecast("2026-12-26"), texas("2026-12-25 08:00"), record)
    assert record.read_text().startswith(shorter)
    saved = load_live(record)
    first, second = (saved[saved["Interval Start"].dt.day == day] for day in (25, 26))
    assert (first["sunshine"] == 0).all() and (second["sunshine"] == 1).all()
    others = [name for name in COLUMNS if name not in ("Issued At", "Interval Start", "sunshine")]
    assert first[others].to_numpy().tolist() == second[others].to_numpy().tolist()


def test_a_record_with_other_columns_is_refused_and_left_alone(tmp_path):
    record = tmp_path / "live.csv"
    add_forecast(make_forecast("2026-12-25"), texas("2026-12-24 08:00"), record)
    record.write_text(record.read_text().replace(",sunshine\n", ",moonlight\n"))
    before = record.read_bytes()
    with pytest.raises(ValueError, match="other columns"):
        add_forecast(make_forecast("2026-12-26"), texas("2026-12-25 08:00"), record)
    assert record.read_bytes() == before


def test_the_real_record_adds_up():
    import live_record

    live = load_live(live_record.Path(live_record.__file__).parent / "live_forecasts.csv")
    assert len(live) >= 24 * len(CITIES)
    total = live["Typical"] + live[list(INPUT_GROUPS)].sum(axis=1)
    assert total.to_numpy() == pytest.approx(live["Forecast"].to_numpy())


@pytest.mark.parametrize("day, before, hours", [("2026-11-01", "2026-10-31", 25), ("2026-03-08", "2026-03-07", 23)])
def test_what_comes_back_is_what_went_in(tmp_path, day, before, hours):
    record = tmp_path / "live.csv"
    forecast = make_forecast(day)
    add_forecast(forecast, texas(f"{before} 08:00"), record)
    saved = load_live(record)
    assert len(saved) == hours * len(CITIES)
    pd.testing.assert_frame_equal(saved[list(forecast)], forecast, check_dtype=False)


def test_a_late_forecast_cannot_hide_behind_another_time_zone(tmp_path):
    # In UTC, the evening of Dec 25 is already Dec 26, whose auction is still open.
    record = tmp_path / "live.csv"
    forecast = make_forecast("2026-12-25")
    evening = forecast[forecast["Interval Start"].dt.hour >= 18]
    for hours in [forecast, evening]:
        in_utc = hours.assign(**{"Interval Start": hours["Interval Start"].dt.tz_convert("UTC")})
        with pytest.raises(ValueError, match="Too late"):
            add_forecast(in_utc, texas("2026-12-24 12:00"), record)
    assert not record.exists()

    # On time, it's saved under its Texas day, and that day is then taken.
    in_utc = forecast.assign(**{"Interval Start": forecast["Interval Start"].dt.tz_convert("UTC")})
    add_forecast(in_utc, texas("2026-12-24 08:00"), record)
    pd.testing.assert_frame_equal(load_live(record)[list(forecast)], forecast, check_dtype=False)
    with pytest.raises(ValueError, match="never change"):
        add_forecast(in_utc, texas("2026-12-24 08:30"), record)


@pytest.mark.parametrize(
    "damage, complaint",
    [
        (lambda f: f[f["Location"] != "LZ_WEST"], "24 are missing"),
        (lambda f: f.iloc[:-1], "1 are missing"),
        (lambda f: f[f["Interval Start"].dt.hour != 2], "8 are missing"),
        (lambda f: f.replace({"Location": {"LZ_WEST": "LZ_MOON"}}), "24 are missing and 24 don't belong"),
        (lambda f: pd.concat([f, f.iloc[:1]]), "two forecasts"),
        (lambda f: f.assign(Forecast=f["Forecast"].where(f.index != 5)), "blank"),
        (lambda f: f.assign(Forecast=f["Forecast"].where(f.index != 5, np.inf)), "blank or endless"),
        (lambda f: f.assign(Typical=np.nan), "blank"),
    ],
)
def test_a_forecast_with_holes_is_refused_and_the_day_stays_open(tmp_path, damage, complaint):
    record = tmp_path / "live.csv"
    forecast = make_forecast("2026-12-25")
    with pytest.raises(ValueError, match=complaint):
        add_forecast(damage(forecast), texas("2026-12-24 08:00"), record)
    assert not record.exists()
    add_forecast(forecast, texas("2026-12-24 08:05"), record)
    assert len(load_live(record)) == 24 * len(CITIES)


@pytest.mark.parametrize(
    "day, count, has_2_am",
    [
        ("2026-03-07", 24, True),
        ("2026-03-08", 23, False),  # the clocks skip 2 AM
        ("2026-03-09", 23, False),  # so it can't be looked up 1 day later,
        ("2026-03-10", 23, False),  # 2 days later,
        ("2026-03-11", 24, True),
        ("2026-03-15", 23, False),  # or 7 days later
        ("2026-03-16", 24, True),
        ("2026-11-01", 25, True),  # 1 AM happens twice
        ("2026-11-02", 24, True),
        ("2026-11-08", 24, True),
    ],
)
def test_a_forecast_covers_every_hour_that_can_be_looked_up(day, count, has_2_am):
    hours = hours_to_forecast(texas(day))
    assert len(hours) == count
    assert (2 in hours.hour) == has_2_am


def test_two_runs_at_once_write_one_forecast(tmp_path, monkeypatch):
    # Wait a moment between looking and writing. Without the lock, every run would find the day empty.
    look = live_record.has_forecast

    def look_slowly(record, day):
        found = look(record, day)
        time.sleep(0.03)
        return found

    monkeypatch.setattr(live_record, "has_forecast", look_slowly)
    record = tmp_path / "live.csv"
    forecast = make_forecast("2026-12-25")

    def run(_):
        try:
            add_forecast(forecast, texas("2026-12-24 08:00"), record)
            return "written"
        except ValueError:
            return "refused"

    with ThreadPoolExecutor(8) as pool:
        answers = sorted(pool.map(run, range(8)))
    assert answers == ["refused"] * 7 + ["written"]
    assert len(load_live(record)) == 24 * len(CITIES)


def test_two_days_at_once_is_refused(tmp_path):
    two = pd.concat([make_forecast("2026-12-25"), make_forecast("2026-12-26")])
    with pytest.raises(ValueError, match="one day"):
        add_forecast(two, texas("2026-12-24 08:00"), tmp_path / "live.csv")


def make_ranges(day):
    return make_forecast(day).assign(Low=20.0, High=50.0)


def test_ranges_follow_the_same_rules_as_forecasts():
    on_time = texas("2026-12-24 09:59:59")
    with pytest.raises(ValueError, match="Too late"):
        add_ranges_to_record(make_ranges("2026-12-25"), texas("2026-12-24 10:00:00"))
    assert len(load_ranges()) == 0
    add_ranges_to_record(make_ranges("2026-12-25"), on_time)
    with pytest.raises(ValueError, match="never change"):
        add_ranges_to_record(make_ranges("2026-12-25"), on_time)
    add_ranges_to_record(make_ranges("2026-12-26"), texas("2026-12-25 08:00"))
    record = load_ranges()
    assert list(record) == ["Range Issued At", "Interval Start", "Location", "Low", "High"]
    assert record["Range Issued At"].unique().tolist() == [on_time, texas("2026-12-25 08:00")]
    assert len(record) == 2 * 24 * len(CITIES)
    assert len(load_live()) == 0  # the two files are separate


@pytest.mark.parametrize(
    "damage, complaint",
    [
        (lambda r: r.iloc[:-1], "1 are missing"),
        (lambda r: r.assign(Low=r["Low"].where(r.index != 5)), "blank"),
        (lambda r: r.assign(High=r["High"].where(r.index != 5, np.inf)), "blank or endless"),
        (lambda r: r.assign(Low=r["Low"].where(r.index != 5, 51.0)), "low end above"),
    ],
)
def test_broken_ranges_are_refused(damage, complaint):
    with pytest.raises(ValueError, match=complaint):
        add_ranges_to_record(damage(make_ranges("2026-12-25")), texas("2026-12-24 08:00"))
    assert len(load_ranges()) == 0


def make_chances(day):
    return pd.DataFrame({"Interval Start": texas(day), "Location": list(CITIES), "Chance": 0.25, "Said": 80.0})


# A normal day, and both clock changes. A chance covers a whole day, so it's one line per zone.
@pytest.mark.parametrize("day, before", [("2026-12-25", "2026-12-24"), ("2026-03-08", "2026-03-07"), ("2026-11-01", "2026-10-31")])
def test_chances_follow_the_same_rules_as_forecasts(day, before):
    with pytest.raises(ValueError, match="Too late"):
        add_chances_to_record(make_chances(day), texas(f"{before} 10:00:00"))
    assert len(load_chances()) == 0
    add_chances_to_record(make_chances(day), texas(f"{before} 09:59:59"))
    record = load_chances()
    assert list(record) == ["Chance Issued At", "Interval Start", "Location", "Chance"]
    assert record["Interval Start"].unique().tolist() == [texas(day)]
    assert record["Location"].tolist() == list(CITIES)
    with pytest.raises(ValueError, match="never change"):
        add_chances_to_record(make_chances(day), texas(f"{before} 09:59:59"))
    assert len(load_chances()) == len(CITIES)
    assert len(load_live()) == len(load_ranges()) == 0  # the files are separate


@pytest.mark.parametrize(
    "damage, complaint",
    [
        (lambda c: c.iloc[:-1], "1 are missing"),
        (lambda c: pd.concat([c, c.iloc[:1]]), "two forecasts"),
        (lambda c: c.assign(**{"Interval Start": texas("2026-12-25 01:00")}), "8 are missing and 8 don't belong"),
        (lambda c: c.assign(Chance=c["Chance"].where(c.index != 5)), "between 0 and 1"),
        (lambda c: c.assign(Chance=1.0), "between 0 and 1"),
        (lambda c: c.assign(Chance=0.0), "between 0 and 1"),
    ],
)
def test_broken_chances_are_refused(damage, complaint):
    with pytest.raises(ValueError, match=complaint):
        add_chances_to_record(damage(make_chances("2026-12-25")), texas("2026-12-24 08:00"))
    assert len(load_chances()) == 0


def test_the_tests_never_touch_the_real_record():
    import live_record

    project = live_record.Path(live_record.__file__).parent
    for file in (live_record.LIVE_FILE, live_record.RANGES_FILE, live_record.CHANCES_FILE):
        assert project not in file.parents
