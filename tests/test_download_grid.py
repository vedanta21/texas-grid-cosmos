"""Tests for saving ERCOT's own forecasts, using made-up reports and no internet."""

import json

import pandas as pd
import pytest
from gridstatus import NoDataFoundException

import download_grid
from download_grid import COLUMNS, READY_HOUR, days_to_save, read_day, ready_at
from live_record import hours_in


def texas(text):
    return pd.Timestamp(text, tz="US/Central")


class FakeErcot:
    """Hands out made-up hourly reports. Each one's numbers give away the hour it was published."""

    def __init__(self, first=4, last=10, spoil=None):
        self.first, self.last = first, last
        self.spoil = spoil or (lambda kind, report: report)
        self.asked = []

    def reports(self, kind, date, end, error):
        # On purpose, this ignores the time limits, so late reports come back too.
        assert error == "raise", "without this, the library prints a problem and carries on"
        self.asked.append((kind, date, end))
        texas_total, *areas = COLUMNS[kind]
        parts = []
        for hour in range(self.first, self.last):
            hours = pd.date_range(end.normalize(), periods=24 * 5, freq="h", unit="s")  # as the library does
            report = pd.DataFrame({"Interval Start": hours})
            for number, area in enumerate(areas):
                report[area] = 100.0 * hour + number
            report[texas_total] = report[areas].sum(axis=1)
            report["Publish Time"] = end.normalize().replace(hour=hour, minute=55).as_unit("s")
            parts.append(report)
        if not parts:
            raise NoDataFoundException("No documents found")
        return self.spoil(kind, pd.concat(parts))

    def get_load_forecast(self, date, end, forecast_type, error):
        assert forecast_type.name == "BY_WEATHER_ZONE"
        return self.reports("Demand", date, end, error)

    def get_wind_actual_and_forecast_by_geographical_region_hourly(self, date, end, error):
        return self.reports("Wind", date, end, error)

    def get_solar_actual_and_forecast_by_geographical_region_hourly(self, date, end, error):
        return self.reports("Solar", date, end, error)


@pytest.fixture
def run(monkeypatch, tmp_path):
    """Run the whole script with made-up reports and an empty folder to save in."""
    monkeypatch.setattr(download_grid, "GRID_FILE", tmp_path / "grid_forecasts.csv")

    def run_at(now, ercot):
        monkeypatch.setattr(download_grid, "connect", lambda: ercot)
        download_grid.main(texas(now))
        return download_grid.load_grid()

    return run_at


def test_it_keeps_the_newest_forecast_out_by_6_am_and_never_a_later_one():
    table = read_day(FakeErcot(), texas("2026-12-25"))
    for kind in COLUMNS:
        assert (table[f"{kind} Published"] == texas("2026-12-24 05:55")).all()
    assert (table["Demand Coast"] == 500).all()  # the 5:55 report, not the ones from 6:55 to 9:55


def test_a_late_report_means_using_the_one_before_it():
    table = read_day(FakeErcot(last=5), texas("2026-12-25"))
    assert (table["Wind Published"] == texas("2026-12-24 04:55")).all()


def test_it_only_asks_for_reports_from_before_6_am():
    ercot = FakeErcot()
    read_day(ercot, texas("2026-12-25"))
    assert [kind for kind, _, _ in ercot.asked] == ["Demand", "Wind", "Solar"]
    assert {end for _, _, end in ercot.asked} == {texas("2026-12-24 06:00")}


@pytest.mark.parametrize("day, hours", [("2026-12-25", 24), ("2026-03-08", 23), ("2026-11-01", 25)])
def test_each_day_has_its_own_hours_and_no_others(day, hours):
    table = read_day(FakeErcot(), texas(day))
    assert list(table["Interval Start"]) == list(hours_in(texas(day)))
    assert len(table) == hours


@pytest.mark.parametrize("day", ["2026-03-08", "2026-03-09", "2026-11-01", "2026-11-02"])
def test_6_am_is_6_am_when_the_clocks_change(day):
    ready = ready_at(texas(day))
    assert ready.hour == READY_HOUR
    assert ready.normalize() + pd.DateOffset(days=1) == texas(day)


def lose_an_hour(kind, report):
    return report[report["Interval Start"] != texas("2026-12-25 13:00")] if kind == "Wind" else report


def lose_a_number(kind, report):
    if kind == "Solar":
        report.loc[report["Interval Start"] == texas("2026-12-25 13:00"), "STPPF FarWest"] = float("nan")
    return report


def add_an_area(kind, report):
    if kind == "Demand":
        report["System Total"] += 900
    return report


@pytest.mark.parametrize(
    "spoil, message",
    [
        (lose_an_hour, "blanks in: Wind, Wind Panhandle"),
        (lose_a_number, "blanks in: Solar Far West$"),
        (add_an_area, "areas under Demand are 900 MW away"),
    ],
)
def test_a_day_that_is_not_whole_is_refused(spoil, message):
    with pytest.raises(ValueError, match=message):
        read_day(FakeErcot(spoil=spoil), texas("2026-12-25"))


@pytest.mark.parametrize(
    "now, first, last",
    [
        ("2026-12-24 05:59", "2026-12-18", "2026-12-24"),
        ("2026-12-24 06:00", "2026-12-18", "2026-12-25"),
        ("2026-12-24 23:59", "2026-12-18", "2026-12-25"),
        ("2026-03-08 07:00", "2026-03-02", "2026-03-09"),  # the clocks jumped ahead at 2 AM
    ],
)
def test_it_asks_for_the_days_that_are_out_and_still_up(now, first, last):
    days = days_to_save(texas(now), None)
    assert (days[0], days[-1]) == (texas(first), texas(last))
    assert all(day == day.normalize() for day in days)


def test_a_saved_day_is_never_downloaded_again(run):
    first = run("2026-12-24 07:00", FakeErcot())
    assert first["Interval Start"].dt.normalize().nunique() == 8

    same_morning = FakeErcot()
    pd.testing.assert_frame_equal(run("2026-12-24 08:00", same_morning), first)
    assert same_morning.asked == []

    next_morning = FakeErcot(first=3, last=5)  # different numbers, if it asked for an old day again
    both = run("2026-12-25 07:00", next_morning)
    assert len(next_morning.asked) == 3
    pd.testing.assert_frame_equal(both.head(len(first)), first)
    assert (both.tail(24)["Demand Coast"] == 400).all()


def lose_the_connection(report):
    raise ConnectionError("the real error")


def get_a_web_page(report):
    return json.loads("<html>We'll be back soon</html>")  # what ERCOT sends when it's down isn't data


def leave_a_blank(report):
    return report.assign(**{"STWPF WEST": float("nan")})


@pytest.mark.parametrize(
    "go_wrong, error, message",
    [
        (lose_the_connection, ConnectionError, "the real error"),
        (get_a_web_page, json.JSONDecodeError, "Expecting value"),
        (leave_a_blank, ValueError, "2026-12-20 has blanks in: Wind West"),
    ],
)
def test_one_bad_day_shows_its_error_and_does_not_hold_back_the_others(run, capsys, go_wrong, error, message):
    # ERCOT takes these down after a week, so a day held back that long would be lost.
    def spoil(kind, report):
        return go_wrong(report) if kind == "Wind" and report["Interval Start"].min() == texas("2026-12-19") else report

    with pytest.raises(error, match=message):
        run("2026-12-24 07:00", FakeErcot(spoil=spoil))
    said = capsys.readouterr().out
    assert f"Couldn't save 2026-12-20. {error.__name__}: " in said and message in said
    saved = download_grid.load_grid()["Interval Start"].dt.normalize().unique()
    assert list(saved) == [texas(f"2026-12-{day}") for day in (18, 19, 21, 22, 23, 24, 25)]


def test_every_bad_day_is_named(run, capsys):
    def spoil(kind, report):
        first = report["Interval Start"].min()
        if first == texas("2026-12-19"):
            return leave_a_blank(report) if kind == "Wind" else report
        return lose_the_connection(report) if first >= texas("2026-12-23") else report

    with pytest.raises(ValueError, match="2026-12-20 has blanks"):  # the first one stops it
        run("2026-12-24 07:00", FakeErcot(spoil=spoil))
    said = capsys.readouterr().out
    assert [line[14:24] for line in said.splitlines() if line.startswith("Couldn't save")] == ["2026-12-20", "2026-12-24", "2026-12-25"]


def test_a_day_with_no_report_is_left_out_and_never_filled_in(run, capsys):
    def nothing_on_the_20th(kind, report):
        if kind == "Solar" and report["Interval Start"].min() == texas("2026-12-19"):
            raise NoDataFoundException("No documents found")
        return report

    saved = run("2026-12-24 07:00", FakeErcot(spoil=nothing_on_the_20th))
    assert texas("2026-12-20") not in list(saved["Interval Start"])
    assert saved["Interval Start"].dt.normalize().nunique() == 7
    assert "Left out 2026-12-20" in capsys.readouterr().out
