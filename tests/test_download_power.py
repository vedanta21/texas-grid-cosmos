"""Tests for downloading the power readings, using a small made-up file like EIA's."""

import pandas as pd
import pytest

import download_power
from download_power import check, half_years, tidy
from prices import TEXAS_TIME

HEADER = [
    "Balancing Authority", "Data Date", "UTC Time at End of Hour", "Demand Forecast (MW)", "Demand (MW)", "Net Generation (MW)",
    "Demand (MW) (Imputed)", "Demand (MW) (Adjusted)",
    "Net Generation (MW) from Solar without Integrated Battery Storage", "Net Generation (MW) from Solar with Integrated Battery Storage",
    "Net Generation (MW) from Solar with Integrated Battery Storage (Imputed)",
    "Net Generation (MW) from Wind without Integrated Battery Storage", "Net Generation (MW) from Wind with Integrated Battery Storage",
    "Net Generation (MW) from Wind without Integrated Battery Storage (Adjusted)",
]
ROWS = [
    ["ERCO", "06/01/2026", "06/01/2026 7:00:00 AM", "9", '"51,000"', "9", "", '"51,000"', "0", "2", "", '"14,000"', "500", "9"],
    ["CISO", "06/01/2026", "06/01/2026 7:00:00 AM", "9", '"30,000"', "9", "", '"30,000"', "5", "5", "", "5", "5", "9"],
    ["ERCO", "06/01/2026", "06/01/2026 6:00:00 AM", "9", '"52,000"', "9", "", '"52,000"', "1", "", "", "", "", "9"],
    ["ERCO", "06/01/2026", "06/01/2026 8:00:00 AM", "9", '"999,000"', "9", '"50,500"', '"50,500"', "3", "4", "8", "10", "20", "9"],
]


def make_file(header=HEADER, rows=ROWS):
    return "\n".join(",".join(row) for row in [[f'"{name}"' for name in header], *rows]) + "\n"


def test_it_keeps_ercots_own_readings_at_each_hours_start():
    table = tidy(make_file())
    # 6 AM in UTC is when the hour from midnight to 1 AM ends in Texas in June.
    assert [f"{hour:%Y-%m-%d %H:%M}" for hour in table["Interval Start"]] == ["2026-06-01 00:00", "2026-06-01 01:00", "2026-06-01 02:00"]
    midnight, one, two = (row for _, row in table.iterrows())
    assert midnight["Demand"] == 52000 and midnight["Solar Power"] == 1
    assert pd.isna(midnight["Wind Power"])  # both columns are blank, which isn't the same as 0
    assert (one["Demand"], one["Wind Power"], one["Solar Power"]) == (51000, 14500, 2)
    # EIA put its own numbers in place of these two, so they weren't believable.
    assert pd.isna(two["Demand"]) and pd.isna(two["Solar Power"]) and two["Wind Power"] == 30


def test_a_file_from_before_batteries_had_a_column_works_too():
    header = ["Balancing Authority", "UTC Time at End of Hour", "Demand (MW)", "Net Generation (MW) from Solar", "Net Generation (MW) from Wind"]
    table = tidy(make_file(header, [["ERCO", "01/01/2024 7:00:00 AM", '"41,371"', "0", '"14,824"']]))
    assert table.iloc[0].tolist() == [pd.Timestamp("2024-01-01 00:00", tz=TEXAS_TIME), 41371, 14824, 0]


def test_a_missing_or_doubled_hour_is_refused():
    table = tidy(make_file())
    check(table)
    for damaged in (table.drop(index=1), pd.concat([table, table.tail(1)])):
        with pytest.raises(ValueError, match="in a row"):
            check(damaged.reset_index(drop=True))


def test_the_half_years_go_up_to_now():
    names = lambda now: [name for name, _, _ in half_years(pd.Timestamp(now, tz=TEXAS_TIME))]
    assert names("2024-12-31 23:59") == ["2024_Jan_Jun", "2024_Jul_Dec"]
    assert names("2025-01-01 00:00") == ["2024_Jan_Jun", "2024_Jul_Dec", "2025_Jan_Jun"]
    _, start, end = half_years(pd.Timestamp("2026-12-24", tz=TEXAS_TIME))[-1]
    assert (start, end) == (pd.Timestamp("2026-07-01", tz=TEXAS_TIME), pd.Timestamp("2027-01-01", tz=TEXAS_TIME))


@pytest.fixture
def pretend_eia(monkeypatch, tmp_path):
    """EIA's site with two half years in it. Returns a way to run the download at some moment."""
    def hours(first, last):
        ends = pd.date_range(first, last, freq="h", tz=TEXAS_TIME, inclusive="left").tz_convert("UTC") + pd.Timedelta(hours=1)
        return [["ERCO", "", f"{end:%m/%d/%Y %I:%M:%S %p}", "", "5", "", "", "", "0", "", "", "7", "", ""] for end in ends]

    files = {
        "2024_Jan_Jun": make_file(rows=hours("2024-01-01", "2024-07-01")),
        "2024_Jul_Dec": make_file(rows=hours("2024-07-01", "2025-01-01")),
    }
    asked = []
    monkeypatch.setattr(download_power, "download_half", lambda half: asked.append(half) or files.get(half))
    monkeypatch.setattr(download_power, "PARTS_DIR", tmp_path / "parts")
    monkeypatch.setattr(download_power, "POWER_FILE", tmp_path / "power.csv")

    def run(now):
        asked.clear()
        monkeypatch.setattr(pd.Timestamp, "now", lambda tz=None: pd.Timestamp(now, tz=TEXAS_TIME))
        download_power.main()
        return asked, len(pd.read_csv(tmp_path / "power.csv"))
    return run


def test_new_years_morning_works_before_the_new_file_is_there(pretend_eia, capsys):
    asked, rows = pretend_eia("2025-01-01 07:00")
    assert rows == 366 * 24 and "2025_Jan_Jun isn't posted yet" in capsys.readouterr().out
    # The first half is finished for good. The one that just ended can still be corrected.
    assert pretend_eia("2025-01-02 07:00")[0] == ["2024_Jul_Dec", "2025_Jan_Jun"]


def test_a_file_that_should_be_there_by_now_stops_it(pretend_eia):
    with pytest.raises(RuntimeError, match="no file for 2025_Jan_Jun"):
        pretend_eia("2025-01-09 07:00")


@pytest.mark.parametrize("ok, content, answer", [
    (True, make_file().encode("utf-8-sig"), make_file()),
    (True, b"<!doctype html><html>Page not found</html>", None),
])
def test_a_web_page_is_not_taken_for_a_file(monkeypatch, ok, content, answer):
    reply = type("Reply", (), {"ok": ok, "content": content})()
    monkeypatch.setattr(download_power.requests, "get", lambda *_, **__: reply)
    assert download_power.download_half("2026_Jul_Dec") == answer


def test_a_failed_download_shows_eias_own_words(monkeypatch):
    reply = type("Reply", (), {"ok": False, "status_code": 403, "text": "Access Denied"})()
    monkeypatch.setattr(download_power.requests, "get", lambda *_, **__: reply)
    with pytest.raises(RuntimeError, match="EIA error 403 for 2026_Jul_Dec: Access Denied"):
        download_power.download_half("2026_Jul_Dec")
