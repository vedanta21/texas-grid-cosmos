"""Tests for the live record's log: that it grows, that it adds up, and that no change goes unnoticed."""

import subprocess

import numpy as np
import pandas as pd
import pytest

import live_log
import live_record
from bot import INPUT_GROUPS
from places import CITIES, WIND_AREAS
from score import mean_absolute_error

DAY = pd.Timestamp("2026-12-28", tz="US/Central")
MORNING = pd.Timestamp("2026-12-27 06:30", tz="US/Central")
AFTERNOON = pd.Timestamp("2026-12-27 14:00", tz="US/Central")
PLACES = [place for place, *_ in [*CITIES.values(), *WIND_AREAS]]


def days_later(days, moment=MORNING):
    return moment + pd.DateOffset(days=days)


def make_prices(first, last, seed=0):
    """Made-up prices in the shape of the downloads."""
    hours = pd.date_range(pd.Timestamp(first, tz="US/Central"), pd.Timestamp(last, tz="US/Central") + pd.DateOffset(days=1), freq="h", inclusive="left")
    table = pd.MultiIndex.from_product([hours, CITIES], names=["Interval Start", "Location"]).to_frame(index=False)
    spp = np.random.default_rng(seed).uniform(10, 60, len(table)).round(2)
    return table.assign(SPP=spp, **{"Location Type": "Load Zone"})


def make_weather(first, last):
    hours = make_prices(first, last)["Interval Start"].unique()
    table = pd.MultiIndex.from_product([hours, PLACES], names=["Interval Start", "Place"]).to_frame(index=False)
    return table.assign(**{"Temperature": 50.0, "Wind Speed": 9.0, "Sunshine": 0.0, "Wind Direction": 180.0})


def write_day(day, forecast=30.0, ranges=True):
    """Write down a made-up forecast the way daily.py does."""
    now = day - pd.DateOffset(days=1) + pd.Timedelta(hours=6.5)
    hours = pd.MultiIndex.from_product([live_record.hours_to_forecast(day), CITIES], names=["Interval Start", "Location"]).to_frame(index=False)
    table = hours.assign(Forecast=forecast, Typical=forecast, **{group: 0.0 for group in INPUT_GROUPS})
    live_record.add_forecast(table, now)
    live_log.add_event("forecast", day, now, Model="abc123")
    if ranges:
        live_record.add_ranges_to_record(table.assign(Low=forecast - 10, High=forecast + 10), now)
        live_log.add_event("ranges", day, now)


@pytest.fixture
def three_days():
    """Dec 28 graded, Dec 29 missed, and Dec 30 still waiting for its prices."""
    prices = make_prices("2026-12-15", "2026-12-28")
    write_day(DAY)
    live_log.save_weather(make_weather("2026-12-26", "2026-12-28"), MORNING)
    live_log.save_real_prices(prices, AFTERNOON)
    live_log.grade_days(prices, AFTERNOON)
    live_log.log_misses(days_later(1, AFTERNOON))
    write_day(DAY + pd.DateOffset(days=2))
    return prices


def test_a_whole_record_passes_its_check(three_days):
    log = live_log.check(three_days)
    assert log["What"].tolist() == ["forecast", "ranges", "weather", "prices", "graded", "missed", "forecast", "ranges"]
    assert log.loc[log["What"] == "missed", "Day"].tolist() == ["2026-12-29"]


def test_a_grade_is_the_average_miss_and_counts_the_prices_in_range(three_days):
    log = live_log.load_log()
    graded = log[log["What"] == "graded"].iloc[0]
    day = three_days[three_days["Interval Start"].dt.normalize() == DAY]
    assert graded["Prices"] == 192
    assert graded["Polaris"] == round((day["SPP"] - 30).abs().mean(), 2)
    assert graded["In Range"] == day["SPP"].between(20, 40).sum()
    for name, days in {"Yesterday": 1, "Last Week": 7}.items():
        earlier = three_days.assign(**{"Interval Start": three_days["Interval Start"] + pd.DateOffset(days=days)})
        both = day.merge(earlier, on=["Interval Start", "Location"])
        assert graded[name] == round(mean_absolute_error(both["SPP_x"], both["SPP_y"]), 2)


def test_the_site_gets_every_day_with_its_status(three_days):
    status = lambda now: {day["day"]: day["status"] for day in live_log.day_by_day(pd.Timestamp(now, tz="US/Central"))}
    assert status("2026-12-29 07:00") == {"2026-12-28": "graded", "2026-12-29": "missed", "2026-12-30": "waiting"}
    # ERCOT posts the 30th's prices by about 1:30 PM on the 29th. After that they're late.
    assert status("2026-12-29 13:29")["2026-12-30"] == "waiting"
    assert status("2026-12-29 13:30")["2026-12-30"] == "pending"


def test_a_day_is_graded_once_its_late_prices_come(three_days):
    late = days_later(3, AFTERNOON)
    before = live_log.LOG_FILE.read_bytes()
    assert live_log.save_real_prices(three_days, late) == [] and live_log.grade_days(three_days, late) == []
    assert live_log.LOG_FILE.read_bytes() == before  # still no prices, so nothing was written
    more = pd.concat([three_days, make_prices("2026-12-29", "2026-12-30", seed=1)])
    live_log.save_real_prices(more, late)
    assert live_log.grade_days(more, late) == [DAY + pd.DateOffset(days=2)]
    assert live_log.LOG_FILE.read_bytes().startswith(before)
    live_log.check(more)


def test_doing_everything_again_changes_nothing(three_days):
    files = [live_log.LOG_FILE, *(getattr(live_record, name) for name in live_log.FILE_OF.values() if name != "CHANCES_FILE")]
    before = [file.read_bytes() for file in files]
    later = days_later(1, AFTERNOON)
    live_log.save_weather(make_weather("2026-12-26", "2026-12-28"), later)
    live_log.save_real_prices(three_days, later)
    live_log.grade_days(three_days, later)
    live_log.log_misses(later)
    assert [file.read_bytes() for file in files] == before


def test_a_day_gets_each_kind_of_line_only_once(three_days):
    with pytest.raises(ValueError, match="never change"):
        live_log.add_event("missed", DAY + pd.DateOffset(days=1), AFTERNOON)
    with pytest.raises(ValueError, match="never change"):
        live_log.add_event("graded", DAY, AFTERNOON, Polaris=0.01)


def test_a_missed_day_never_gets_a_forecast(three_days):
    missed, before = DAY + pd.DateOffset(days=1), live_record.LIVE_FILE.read_bytes()
    with pytest.raises(ValueError, match="Too late"):
        write_late(missed)
    assert live_record.LIVE_FILE.read_bytes() == before


def write_late(day):
    """Try to write a forecast down one second after its deadline."""
    first = live_record.load_live().iloc[:192]
    moved = first.assign(**{"Interval Start": live_record.hours_in(day).repeat(8)}).drop(columns="Issued At")
    live_record.add_forecast(moved, live_record.deadline_for(day) + pd.Timedelta(seconds=1))


def test_a_day_with_a_blank_price_is_not_saved():
    write_day(DAY)
    prices = make_prices("2026-12-15", "2026-12-28")
    with pytest.raises(ValueError, match="doesn't have a real price for every zone and hour"):
        live_log.save_real_prices(prices.drop(prices.index[-1]), AFTERNOON)
    assert not live_record.REAL_FILE.exists() or live_record.REAL_FILE.stat().st_size == 0
    assert "prices" not in live_log.load_log()["What"].tolist()


def test_weather_with_blanks_is_not_saved_while_it_could_still_come():
    write_day(DAY)
    weather = make_weather("2026-12-28", "2026-12-28")
    weather.loc[5, "Wind Speed"] = float("nan")
    with pytest.raises(ValueError, match="have blanks"):
        live_log.save_weather(weather, MORNING)
    live_log.save_weather(weather, AFTERNOON)  # the deadline has passed, so this is all there will ever be
    assert len(live_record.load_used_weather()) == 24 * 11


# --- Changes that must not go unnoticed ---


def edit(path, old, new, which=0):
    text = path.read_text()
    assert old in text
    parts = text.split(old)
    path.write_text(old.join(parts[: which + 1]) + new + old.join(parts[which + 1 :]))


CHANGES = {
    "a grade": lambda: edit(live_log.LOG_FILE, "graded,,,,,,192,", "graded,,,,,,192,0"),
    "a missed day": lambda: edit(live_log.LOG_FILE, "missed", "waiting"),
    "a forecast": lambda: edit(live_record.LIVE_FILE, "LZ_WEST,30.0", "LZ_WEST,29.0"),
    "when it was made": lambda: edit(live_record.LIVE_FILE, "06:30:00-06:00", "05:30:00-06:00"),
    "a likely range": lambda: edit(live_record.RANGES_FILE, "20.0,40.0", "0.0,90.0"),
    "a real price": lambda: live_record.REAL_FILE.write_text(live_record.REAL_FILE.read_text().rstrip("\n") + "1\n"),
    "the weather": lambda: edit(live_record.USED_WEATHER_FILE, "50.0", "51.0", which=99),
}


@pytest.mark.parametrize("name", CHANGES)
def test_every_change_to_an_old_line_is_noticed(three_days, name):
    CHANGES[name]()
    with pytest.raises(ValueError, match="changed"):
        live_log.check(three_days)


def test_a_line_taken_out_of_the_log_is_noticed(three_days):
    lines = live_log.LOG_FILE.read_text().splitlines(keepends=True)
    live_log.LOG_FILE.write_text("".join(lines[:6] + lines[7:]))  # the missed day is gone
    with pytest.raises(ValueError, match="changed"):
        live_log.check(three_days)


def test_a_day_added_or_removed_behind_the_logs_back_is_noticed(three_days):
    lines = live_record.LIVE_FILE.read_text().splitlines(keepends=True)
    live_record.LIVE_FILE.write_text("".join(lines[:193]))  # Dec 30 is gone
    with pytest.raises(ValueError, match="don't have the same days.*2026-12-30"):
        live_log.check(three_days)


def test_a_grade_that_does_not_fit_the_forecasts_is_noticed():
    # Even with a perfect fingerprint: this one was logged wrong from the start.
    prices = make_prices("2026-12-15", "2026-12-28")
    write_day(DAY)
    live_log.save_real_prices(prices, AFTERNOON)
    live_log.add_event("graded", DAY, AFTERNOON, **{"Prices": 192, "Polaris": 0.5, "Yesterday": 9.0, "Last Week": 9.0, "In Range": 192})
    with pytest.raises(ValueError, match="The grade for 2026-12-28 doesn't match"):
        live_log.check(prices)


def test_rewriting_the_whole_log_is_noticed_next_to_an_older_copy(three_days, tmp_path):
    # Somebody could work out every fingerprint again. Then the older copy in git gives it away.
    git = lambda *words: subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", *words], cwd=tmp_path, check=True, capture_output=True)
    git("init", "-q")
    git("add", ".")
    git("commit", "-qm", "before")
    live_log.check_only_grew("HEAD")
    write_day(DAY + pd.DateOffset(days=3))
    live_log.check_only_grew("HEAD")  # more lines are fine

    lines, previous = live_log.LOG_FILE.read_text().splitlines(), ""
    for i, line in enumerate(lines[1:], start=1):
        text = line.rpartition(",")[0].replace("missed", "graded")
        previous = live_log.chain(previous, text)
        lines[i] = f"{text},{previous}"
    live_log.LOG_FILE.write_text("\n".join(lines) + "\n")
    live_log.check_chain()  # the fingerprints all fit again
    with pytest.raises(ValueError, match="live_log.csv isn't what it was"):
        live_log.check_only_grew("HEAD")


def test_the_model_version_changes_with_the_code(monkeypatch, tmp_path):
    before = live_log.model_version()
    assert len(before) == 12 and live_log.model_version() == before
    (tmp_path / "bot.py").write_text("PENALTY = 4")
    monkeypatch.setattr(live_log, "MODEL_FILES", [str(tmp_path / "bot.py"), *live_log.MODEL_FILES[1:]])
    assert live_log.model_version() != before


@pytest.mark.parametrize("day, hours", [("2027-03-14", 23), ("2027-03-15", 24), ("2027-11-07", 25)])
def test_days_when_the_clocks_change_are_saved_and_graded_whole(day, hours):
    day = pd.Timestamp(day, tz="US/Central")
    prices = make_prices(f"{day - pd.DateOffset(days=8):%Y-%m-%d}", f"{day:%Y-%m-%d}")
    write_day(day)
    now = day - pd.DateOffset(days=1) + pd.Timedelta(hours=14)
    live_log.save_real_prices(prices, now)
    live_log.grade_days(prices, now)
    live_log.check(prices)
    assert len(live_record.load_real()) == hours
    # On the day after the clocks go forward, 2 AM has no price a day earlier, so it can't be forecast.
    expected = 23 if f"{day:%m-%d}" == "03-15" else hours
    assert live_log.load_log().set_index("What").loc["graded", "Prices"] == expected * 8
