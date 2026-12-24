"""Tests for the price download, using made-up reports and no internet."""

import pandas as pd
import pytest
from gridstatus import NoDataFoundException

import download_prices
import prices


def texas(text):
    return pd.Timestamp(text, tz="US/Central")


def made_up_day(day):
    """One day in the library's shape. The price is the day of the month, so a mix-up shows."""
    hours = pd.date_range(day, day + pd.DateOffset(days=1), freq="h", inclusive="left")
    places = [("LZ_WEST", "Load Zone"), ("HB_WEST", "Trading Hub")]
    rows = [(hour, hour, hour + pd.Timedelta(hours=1), place, kind, float(hour.day)) for hour in hours for place, kind in places]
    return pd.DataFrame(rows, columns=["Time", "Interval Start", "Interval End", "Location", "Location Type", "SPP"])


def made_up_days(first, last):
    return pd.concat([made_up_day(day) for day in pd.date_range(texas(first), texas(last), freq="D")])


class FakeErcot:
    """Has a daily report for each day, out at 12:32 PM the day before, and one file for each year."""

    def __init__(self, now, years=None, posted=None):
        self.now, self.years = texas(now), years or {}
        self.posted = {texas(day): texas(when) for day, when in (posted or {}).items()}

    def posted_at(self, day):
        return self.posted.get(day, (day - pd.DateOffset(days=1)).replace(hour=12, minute=32))

    def get_spp(self, date, market):
        # Like the library, look for reports by the date they came out: the day before.
        came_out = date - pd.DateOffset(days=1)
        nearby = pd.date_range(came_out - pd.DateOffset(days=2), date + pd.DateOffset(days=2), freq="D")
        found = [day for day in nearby if self.posted_at(day).normalize() == came_out and self.posted_at(day) <= self.now]
        if not found:
            raise NoDataFoundException("No documents found")
        return pd.concat([made_up_day(day) for day in found])

    def get_dam_spp(self, year):
        if year not in self.years:
            raise NoDataFoundException("No documents found")
        return made_up_days(*self.years[year])


@pytest.fixture
def run(monkeypatch, tmp_path):
    """Run the download on some day, with made-up reports and a folder of its own to save in."""
    file = tmp_path / "dam_prices.csv"
    for module in (prices, download_prices):
        monkeypatch.setattr(module, "PRICES_FILE", file)
    monkeypatch.setattr(download_prices, "FIRST_YEAR", 2026)

    def run_at(ercot, saved=None):
        if saved:
            prices.save_table(made_up_days(*saved), file)
        monkeypatch.setattr(download_prices, "texas_now", lambda: ercot.now)
        monkeypatch.setattr(download_prices, "connect", lambda: ercot)
        download_prices.add_new_days()
        return prices.load_prices()

    return run_at


def check_whole(table, first, last):
    """Every hour from the first day through the last, once in each place, with that day's own price."""
    expected = made_up_days(first, last)
    order = ["Interval Start", "Location"]
    pd.testing.assert_frame_equal(
        table.sort_values(order, ignore_index=True), expected.sort_values(order, ignore_index=True), check_dtype=False
    )


@pytest.mark.parametrize(
    "years",
    [
        {2026: ("2026-12-01", "2026-12-26"), 2027: ("2027-01-01", "2027-01-02")},  # Dec 27 to 31 are in neither
        {2026: ("2026-12-01", "2026-12-31"), 2027: ("2027-01-01", "2027-01-02")},
        {2026: ("2026-12-01", "2026-12-26")},  # no file for the new year yet
        {2026: ("2026-12-01", "2026-12-31")},
    ],
)
def test_starting_over_after_new_year_leaves_no_hole(run, years):
    # The saved prices are over a week old, so the yearly files come first.
    table = run(FakeErcot("2027-01-04 06:30", years), saved=("2026-12-01", "2026-12-24"))
    check_whole(table, "2026-12-01", "2027-01-04")


def test_a_finished_year_without_a_file_stops_it(run):
    with pytest.raises(NoDataFoundException):
        run(FakeErcot("2027-01-04 06:30", {2027: ("2027-01-01", "2027-01-02")}), saved=("2026-12-01", "2026-12-24"))
    check_whole(prices.load_prices(), "2026-12-01", "2026-12-24")


def test_prices_posted_after_midnight_are_found(run):
    late = {"2026-12-26": "2026-12-26 00:40"}
    check_whole(run(FakeErcot("2026-12-26 06:30", posted=late), saved=("2026-12-20", "2026-12-25")), "2026-12-20", "2026-12-26")


def test_two_reports_from_one_date_are_not_mixed_up(run):
    # The late one for the 26th and the usual one for the 27th both came out on the 26th.
    late = {"2026-12-26": "2026-12-26 00:40"}
    check_whole(run(FakeErcot("2026-12-26 14:00", posted=late), saved=("2026-12-20", "2026-12-25")), "2026-12-20", "2026-12-27")


@pytest.mark.parametrize("change", [0, 5])
def test_a_day_posted_twice_is_saved_once(run, capsys, change):
    class PostedTwice(FakeErcot):
        def get_spp(self, date, market):
            table = super().get_spp(date, market)
            return pd.concat([table, table.assign(SPP=table["SPP"] + change)])

    table = run(PostedTwice("2026-12-26 06:30"), saved=("2026-12-20", "2026-12-25"))
    assert not table.duplicated(["Interval Start", "Location"]).any()
    check_whole(table, "2026-12-20", "2026-12-26")
    assert ("two versions of 2026-12-26" in capsys.readouterr().out) == (change > 0)


@pytest.mark.parametrize("now, last", [("2026-12-26 12:31", "2026-12-26"), ("2026-12-26 12:32", "2026-12-27")])
def test_tomorrow_is_added_once_it_is_out(run, now, last):
    check_whole(run(FakeErcot(now), saved=("2026-12-20", "2026-12-24")), "2026-12-20", last)


def test_a_day_that_should_be_out_stops_it_and_changes_nothing(run):
    never = {"2026-12-26": "2030-01-01"}
    with pytest.raises(NoDataFoundException, match="no day-ahead prices for 2026-12-26"):
        run(FakeErcot("2026-12-27 06:30", posted=never), saved=("2026-12-20", "2026-12-24"))
    check_whole(prices.load_prices(), "2026-12-20", "2026-12-24")
