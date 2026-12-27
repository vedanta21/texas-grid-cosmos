"""Tests for the clock: what it says is due at every time of day, and how it keeps itself going."""

import io
import json
import subprocess
import sys
from datetime import datetime, timedelta, timezone

import pytest

import clock

ALL = {"forecast", "ranges", "chances", "weather"}
# Dec 27 was missed. Dec 28 has its forecast and its prices, and the site shows line "abc".
DAYS = {"2026-12-27": {"missed", "prices"}, "2026-12-28": ALL | {"prices", "graded"}}


def at(time, days=DAYS, shown="abc", day="2026-12-28"):
    return clock.what_is_due(datetime.fromisoformat(f"{day}T{time}").replace(tzinfo=clock.TEXAS), days, "abc", shown)


@pytest.mark.parametrize("time, expected", [
    ("00:10", []), ("05:59", []),
    ("06:00", ["forecast"]), ("09:59", ["forecast"]),  # the 29th has no forecast yet
    ("10:00", ["missed"]), ("12:34", ["missed"]),
    ("12:35", ["missed", "prices"]), ("23:50", ["missed", "prices"]),
])
def test_what_is_due_on_a_day_when_nothing_happened(time, expected):
    assert at(time) == expected


def test_nothing_is_due_once_everything_is_done():
    done = DAYS | {"2026-12-29": set(ALL)}
    assert [at(time, done) for time in ("05:59", "06:00", "09:59", "10:00", "12:34")] == [[]] * 5
    assert at("12:35", done) == ["prices"]
    done["2026-12-29"] |= {"prices", "graded"}
    assert at("12:35", done) == at("23:59", done) == []


@pytest.mark.parametrize("missing", sorted(clock.WHOLE))
def test_a_forecast_without_all_its_parts_is_still_due(missing):
    days = DAYS | {"2026-12-29": ALL - {missing}}
    assert at("08:00", days) == ["forecast"]
    # After the deadline it can't be finished. A forecast without its ranges still counts.
    assert at("10:00", days) == (["missed"] if missing == "forecast" else [])


def test_a_day_that_was_skipped_long_ago_is_still_noticed():
    days = {"2026-12-25": ALL | {"prices"}, "2026-12-28": ALL | {"prices"}}
    assert at("03:00", days) == ["missed", "prices"]


def test_prices_that_never_come_are_not_a_reason_to_start_all_day_long():
    days = DAYS | {"2026-12-28": ALL, "2026-12-29": ALL | {"prices"}, "2026-12-30": ALL | {"prices"}, "2026-12-31": ALL | {"prices"}}
    assert at("23:50", days | {"2026-12-29": ALL}) == ["prices"]  # tomorrow's and today's
    assert at("11:00", days, day="2026-12-29") == ["prices"]  # yesterday's
    assert at("11:00", days, day="2026-12-30") == []


def test_the_site_is_due_when_it_shows_something_else():
    assert at("03:00", shown="older") == at("03:00", shown=None) == ["site"]


def test_the_hours_are_the_same_on_the_day_the_clocks_change():
    days = {"2027-03-13": ALL | {"prices"}, "2027-03-14": ALL | {"prices"}}
    assert at("05:59", days, day="2027-03-14") == []
    assert at("06:00", days, day="2027-03-14") == ["forecast"]
    assert at("10:00", days, day="2027-03-14") == ["missed"]


def test_it_reads_the_log(tmp_path):
    (tmp_path / "log.csv").write_text("Written At,Day,What,Fingerprint\n1,2026-12-28,forecast,aa\n2,2026-12-28,ranges,bb\n")
    assert clock.read_log(tmp_path / "log.csv") == ({"2026-12-28": {"forecast", "ranges"}}, "bb")


def test_it_needs_nothing_but_python_itself():
    # -S leaves out everything that pip installed.
    subprocess.run([sys.executable, "-S", "-c", "import clock"], cwd=clock.LOG_FILE.parent, check=True)


# --- Keeping itself going ---


class PretendGitHub:
    """Answers like GitHub does, and remembers what was started."""

    def __init__(self):
        self.waiting, self.started, self.failures, self.site = [], [], 0, "abc"
        self.finished, self.list_is_empty = [60, 90, 120, 1500], False  # the runs before this one
        self.timers = dict(clock.ALARMS)

    def urlopen(self, request, timeout):
        if isinstance(request, str):  # the public site
            if self.site is None:
                raise ConnectionError("the site is down")
            return io.StringIO(json.dumps({"live": {"fingerprint": self.site}}))
        if self.failures:
            self.failures -= 1
            raise ConnectionError("GitHub is having a bad day")
        path = request.full_url.removeprefix("https://api.github.com/repos/somebody/Some-Map/")
        if path.endswith("/dispatches"):
            self.started.append((path.split("/")[2], json.loads(request.data)["inputs"].get("wait")))
            return io.BytesIO(b"")
        if path.startswith("environments/"):
            timer = self.timers[path.split("/")[1]]
            return io.BytesIO(json.dumps({"protection_rules": [{"type": "wait_timer", "wait_timer": timer}] if timer else []}).encode())
        assert path == "actions/workflows/clock.yml/runs?per_page=100"
        now = datetime.now(timezone.utc)
        every = [("in_progress", 0), *(("waiting", minutes) for minutes in self.waiting), *(("completed", minutes) for minutes in self.finished)]
        runs = [{"status": status, "created_at": (now - timedelta(minutes=minutes)).strftime("%Y-%m-%dT%H:%M:%SZ")} for status, minutes in every]
        return io.BytesIO(json.dumps({"workflow_runs": [] if self.list_is_empty else runs}).encode())


@pytest.fixture
def github(monkeypatch, tmp_path):
    pretend = PretendGitHub()
    monkeypatch.setattr(clock.urllib.request, "urlopen", pretend.urlopen)
    monkeypatch.setattr(clock, "PAUSE_SECONDS", 0)
    monkeypatch.setattr(clock, "what_is_due", lambda *_: pretend.due)
    monkeypatch.setattr(clock, "read_log", lambda: ({}, "abc"))
    pretend.due = []
    for name, value in {"GITHUB_API_URL": "https://api.github.com", "GITHUB_REPOSITORY": "somebody/Some-Map", "GITHUB_TOKEN": "secret"}.items():
        monkeypatch.setenv(name, value)
    return pretend


@pytest.mark.parametrize("waiting, alarms", [
    ([30], ["one-hour"]),  # the usual: the other alarm was set half an hour ago
    ([], ["one-hour", "half-hour"]),  # the very first run, or everything got lost
    ([10, 40], []),  # a run on GitHub's own schedule, while both alarms are fine
    ([5, 20, 50], []),
    ([400], ["one-hour", "half-hour"]),  # one that's stuck doesn't count
])
def test_two_alarms_are_always_waiting(github, waiting, alarms):
    github.waiting = waiting
    clock.main()
    assert github.started == [("clock.yml", alarm) for alarm in alarms]


def test_the_daily_job_only_starts_when_something_is_due(github):
    github.waiting = [30]
    clock.main()
    assert ("daily.yml", None) not in github.started
    github.due = ["forecast"]
    clock.main()
    assert github.started[-1] == ("daily.yml", None)


def test_it_keeps_trying_when_github_fails(github):
    github.waiting, github.failures = [30], clock.TRIES - 1
    clock.main()
    assert github.started == [("clock.yml", "one-hour")]


def test_it_still_sets_an_alarm_when_it_cannot_count_them(github):
    github.waiting, github.failures = [30], clock.TRIES
    clock.main()
    assert github.started == [("clock.yml", "one-hour")]


@pytest.mark.parametrize("empty", [False, True])  # GitHub fails, or says that there are no runs at all, not even this one
def test_alarms_never_multiply_when_they_cannot_be_counted(github, empty):
    github.list_is_empty = empty
    github.failures = 0 if empty else clock.TRIES
    clock.main(backup=True)  # GitHub's own schedule would add one every half hour
    assert github.started == []
    github.failures = 0 if empty else clock.TRIES
    clock.main()
    assert github.started == [("clock.yml", "one-hour")]  # in place of itself


def test_alarms_have_a_limit_even_when_the_list_is_wrong(github, capsys):
    # GitHub says that none is waiting, although they keep ringing.
    github.finished = [5 * number for number in range(1, clock.MOST_RUNS)]
    clock.main()
    assert len(github.started) == 2
    github.finished.append(3)
    clock.main()
    assert len(github.started) == 2 and "too often, so no alarm was set" in capsys.readouterr().out
    github.due = ["forecast"]
    clock.main()
    assert github.started[2:] == [("daily.yml", None)]  # what's due still gets done


def test_an_alarm_without_a_timer_is_never_set(github):
    # It would ring at once, set the next one, and go on like that all day.
    github.timers["one-hour"], github.due, github.waiting = None, ["forecast"], [30]
    with pytest.raises(SystemExit, match="has no timer of 60 minutes"):
        clock.main()
    assert github.started == [("daily.yml", None)]  # what's due still gets done


def test_the_site_counts_as_different_when_it_cannot_be_read(github, monkeypatch, capsys):
    asked = []
    monkeypatch.setattr(clock, "what_is_due", lambda now, days, newest, shown: asked.append(shown) or [])
    clock.main()
    github.site = None
    clock.main()
    assert asked == ["abc", None]
    assert "The public site couldn't be read. ConnectionError: the site is down" in capsys.readouterr().out
