"""Tests for the daily job: a pretend GitHub, a pretend clock, and made-up prices and weather.

They act out what can go wrong: a late run, a source that's down, missing hours, two runs at
once, a push that fails. Each time, the record on the pretend GitHub has to stay right.
"""

import subprocess

import numpy as np
import pandas as pd
import pytest

import daily
import history
import live_log
import live_record
import on_github
import publish
import spikes
from places import CITIES
from tests import test_bot
from tests.test_daily import as_of

DAY = "2025-08-20"


def texas(time):
    return pd.Timestamp(time, tz="US/Central")


class World:
    """The clock, the two sources, and GitHub with one computer that's running the job."""

    def __init__(self, folder, prices, weather, monkeypatch):
        self.folder, self.prices, self.weather, self.monkeypatch = folder, prices, weather, monkeypatch
        self.now = texas("2025-08-19 06:10")
        self.ercot_down = self.weather_down = False
        self.got_prices, self.got_weather = None, None
        self.git("init", "-q", "--bare", "-b", "main", "github.git", at=folder)
        self.new_computer("first")
        (self.computer / "README.md").write_text("Hello\n")
        self.git("add", "README.md")
        self.git("commit", "-qm", "Start")
        self.git("push", "-q", "origin", "HEAD:main")

    def git(self, *words, at=None):
        done = subprocess.run(["git", *words], cwd=at or self.computer, capture_output=True, text=True)
        assert done.returncode == 0, done.stderr
        return done.stdout.strip()

    def new_computer(self, name):
        """Every run on GitHub starts on an empty computer with a fresh copy of the repo."""
        self.computer = self.folder / name
        if not self.computer.exists():
            self.git("clone", "-q", str(self.folder / "github.git"), name, at=self.folder)
            self.git("checkout", "-q", "-B", "main")
            self.git("config", "user.name", "Robot")
            self.git("config", "user.email", "robot@example.com")
        for name in [*live_log.FILE_OF.values()]:
            path = getattr(live_record, name)
            self.monkeypatch.setattr(live_record, name, self.computer / path.name)
        self.monkeypatch.setattr(live_log, "LOG_FILE", self.computer / "live_log.csv")
        self.monkeypatch.setattr(publish, "GRID_FILE", self.computer / "grid_forecasts.csv")
        self.unpack()

    def unpack(self):
        """What comes with the repo: the prices and weather that were saved in it."""
        saved, used = live_record.load_real(), live_record.load_used_weather()
        self.got_prices = as_of(self.prices, self.weather, texas("2025-08-18 23:00"))[0]
        if len(saved):
            newest = saved["Interval Start"].max()
            self.got_prices = self.prices[self.prices["Interval Start"] <= newest]
        self.got_weather = as_of(self.prices, self.weather, texas("2025-08-18 23:00"))[1]
        if len(used):
            self.got_weather = self.weather[self.weather["Interval Start"] <= used["Interval Start"].max()]

    def download_prices(self):
        if self.ercot_down:
            raise ConnectionError("ERCOT doesn't answer")
        self.got_prices = as_of(self.prices, self.weather, self.now)[0]

    def download_weather(self):
        if self.weather_down:
            raise ConnectionError("Open-Meteo doesn't answer")
        self.got_weather = as_of(self.prices, self.weather, self.now)[1]

    def on_github(self, name):
        """A file as anyone sees it on GitHub, or None if it isn't there."""
        done = subprocess.run(["git", "show", f"main:{name}"], cwd=self.folder / "github.git", capture_output=True, text=True)
        return done.stdout if done.returncode == 0 else None

    def commits(self):
        return self.git("log", "--format=%s", "main", at=self.folder / "github.git").splitlines()

    def log(self):
        """What the log on GitHub says, as (day, what)."""
        lines = (self.on_github("live_log.csv") or "\n").splitlines()[1:]
        return [(line.split(",")[1], line.split(",")[2]) for line in lines]

    def run(self, step, now=None):
        self.now = texas(now) if now else self.now
        return on_github.main(step)


@pytest.fixture(scope="module")
def made_up():
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(test_bot, "ZONES", list(CITIES))
        return test_bot.make_history("2025-08-26")


@pytest.fixture
def world(made_up, monkeypatch, tmp_path):
    monkeypatch.setattr(spikes, "DAYS_BACK", 20)
    monkeypatch.setattr(spikes, "FEWEST_PAST", 100)
    monkeypatch.setenv("GITHUB_ACTIONS", "true")
    for name in ("GITHUB_STEP_SUMMARY", "GITHUB_OUTPUT"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(publish, "PAUSE_SECONDS", 0)
    prices, weather = made_up
    world = World(tmp_path, prices.round({"SPP": 2}), weather, monkeypatch)
    for module in (daily, on_github, publish):
        monkeypatch.setattr(module, "texas_now", lambda: world.now)
    monkeypatch.setattr(history, "unpack", lambda: world.unpack())
    monkeypatch.setattr(history, "saved_prices", lambda: world.prices[world.prices["Interval Start"] < world.now.normalize() + pd.DateOffset(days=2)])
    monkeypatch.setattr(on_github.download_prices, "add_new_days", world.download_prices)
    monkeypatch.setattr(on_github.download_weather, "add_new_days", world.download_weather)
    for module in (daily, on_github):
        monkeypatch.setattr(module, "load_prices", lambda: world.got_prices)
    monkeypatch.setattr(daily, "load_weather", lambda: world.got_weather)
    return world


WRITTEN = [(DAY, "forecast"), (DAY, "weather"), (DAY, "ranges"), (DAY, "chances")]


def test_a_forecast_is_published_once_however_often_it_runs(world, capsys):
    world.run(on_github.forecast)
    assert world.log() == WRITTEN and world.commits()[0] == "Forecast for August 20, 2025"
    first = {name: world.on_github(name) for name in ("live_forecasts.csv", "live_ranges.csv", "live_chances.csv", "live_log.csv")}
    assert first["live_forecasts.csv"].count("\n") == 1 + 24 * 8

    world.run(on_github.forecast, "2025-08-19 06:40")  # the same computer
    world.new_computer("second")
    world.run(on_github.forecast, "2025-08-19 09:59")  # and another one
    assert {name: world.on_github(name) for name in first} == first and len(world.commits()) == 2
    assert "already has its forecast" in capsys.readouterr().out


def test_the_log_says_when_everything_became_known(world):
    world.run(on_github.forecast)
    line = live_log.load_log().iloc[0]
    assert line["Prices Known At"] == texas("2025-08-18 13:30")  # the 19th's prices came out on the 18th
    assert line["Weather Known At"] == texas("2025-08-19 06:00")
    assert line["Downloaded At"] == line["Written At"] == texas("2025-08-19 06:10")
    assert line["Model"] == live_log.model_version()


def test_the_log_names_the_model_that_ran_even_if_its_code_changes_meanwhile(world, monkeypatch):
    # The job gets the newest files after it starts. If they have another model, that isn't the one that's running.
    running = live_log.model_version()
    monkeypatch.setattr(live_log, "model_version", lambda: "another one")
    world.run(on_github.forecast)
    assert live_log.load_log().iloc[0]["Model"] == running


def test_the_next_day_is_graded_once_however_often_it_runs(world):
    world.run(on_github.forecast)
    world.run(on_github.grade, "2025-08-19 13:40")
    assert world.log() == [*WRITTEN, (DAY, "prices"), (DAY, "graded")]
    before, commits = world.on_github("live_log.csv"), len(world.commits())
    world.run(on_github.grade, "2025-08-19 14:10")
    world.new_computer("second")
    world.run(on_github.grade, "2025-08-19 14:40")
    assert world.on_github("live_log.csv") == before and len(world.commits()) == commits


def test_nothing_happens_before_the_weather_is_out(world, capsys):
    world.run(on_github.forecast, "2025-08-19 05:59")
    assert world.log() == [] and "too early" in capsys.readouterr().out


# --- A late run ---


def test_a_run_after_the_deadline_records_a_miss_and_fails(world, capsys):
    world.run(on_github.forecast)
    world.run(on_github.grade, "2025-08-19 13:40")
    world.run(on_github.forecast, "2025-08-20 10:00")  # 0 seconds late
    assert (("2025-08-21", "forecast")) not in world.log()
    with pytest.raises(SystemExit) as stopped:
        world.run(on_github.grade)
    assert stopped.value.code == 1 and "::error title=Missed::No forecast was published in time for Thursday, August 21" in capsys.readouterr().out
    assert world.log()[-1] == ("2025-08-21", "missed")
    # It's written down now, so the next run has nothing to complain about, and it's never filled in.
    world.run(on_github.grade, "2025-08-20 10:30")
    world.run(on_github.forecast, "2025-08-20 10:30")
    world.run(on_github.grade, "2025-08-20 13:40")
    assert [what for day, what in world.log() if day == "2025-08-21"] == ["missed", "prices"]


def test_a_forecast_that_is_ready_too_late_to_push_does_not_count(world, monkeypatch):
    original = daily.forecast_day

    def slowly(*words):
        world.now = texas("2025-08-19 09:58")  # still before the deadline, but the push might not be
        return original(*words)

    monkeypatch.setattr(daily, "forecast_day", slowly)
    with pytest.raises(publish.NotPublished, match="couldn't be put on GitHub by 9:58 AM"):
        world.run(on_github.forecast, "2025-08-19 09:57")
    assert world.log() == [] and len(world.commits()) == 1
    assert not live_record.LIVE_FILE.exists()  # nothing is left over that says otherwise


# --- A source that's down, and missing hours ---


def test_an_outage_of_the_weather_source_shows_its_error_and_the_next_run_works(world):
    world.weather_down = True
    with pytest.raises(ConnectionError, match="Open-Meteo doesn't answer"):
        world.run(on_github.forecast)
    assert world.log() == []
    world.weather_down = False
    world.run(on_github.forecast, "2025-08-19 06:40")
    assert world.log() == WRITTEN


def test_the_forecast_does_not_need_ercot_when_yesterdays_run_saved_its_prices(world):
    world.run(on_github.forecast)
    world.run(on_github.grade, "2025-08-19 13:40")
    world.new_computer("second")
    world.ercot_down = True
    world.run(on_github.forecast, "2025-08-20 06:10")
    assert ("2025-08-21", "forecast") in world.log()


def test_an_outage_of_ercot_leaves_the_day_pending_until_it_is_back(world):
    world.run(on_github.forecast)
    world.ercot_down = True
    with pytest.raises(ConnectionError, match="ERCOT doesn't answer"):
        world.run(on_github.grade, "2025-08-19 13:40")
    assert world.log() == WRITTEN
    assert live_log.day_by_day(world.now)[0]["status"] == "pending"
    world.ercot_down = False
    world.run(on_github.grade, "2025-08-19 19:10")
    assert world.log()[-1] == (DAY, "graded")


def test_a_miss_is_written_down_even_while_ercot_is_down(world):
    world.run(on_github.forecast)
    world.ercot_down = True
    with pytest.raises(ConnectionError):
        world.run(on_github.grade, "2025-08-20 13:40")
    assert world.log()[-1] == ("2025-08-21", "missed")


def test_prices_that_are_not_posted_yet_are_not_an_error(world, capsys):
    world.run(on_github.forecast)
    posted = as_of(world.prices, world.weather, texas("2025-08-19 12:00"))[0]
    world.monkeypatch.setattr(on_github.download_prices, "add_new_days", lambda: setattr(world, "got_prices", posted))
    world.run(on_github.grade, "2025-08-19 15:00")
    assert "::warning title=Pending::ERCOT's prices for 2025-08-20 aren't here yet" in capsys.readouterr().out
    assert world.log() == WRITTEN


def test_a_forecast_is_not_made_around_missing_hours_of_weather(world):
    hole = world.weather["Interval Start"].eq(texas("2025-08-20 17:00")) & world.weather["Place"].eq("Austin")
    whole, world.weather = world.weather, world.weather[~hole]
    with pytest.raises(SystemExit, match="something it needs isn't out"):
        world.run(on_github.forecast)
    assert world.log() == []
    world.weather = whole
    world.run(on_github.forecast, "2025-08-19 06:40")
    assert world.log() == WRITTEN


def test_a_day_is_not_graded_with_missing_hours_of_prices(world):
    world.run(on_github.forecast)
    hole = world.prices["Interval Start"].eq(texas("2025-08-20 17:00")) & world.prices["Location"].eq("LZ_WEST")
    whole, world.prices = world.prices, world.prices[~hole]
    with pytest.raises(ValueError, match="doesn't have a real price for every zone and hour"):
        world.run(on_github.grade, "2025-08-19 13:40")
    assert world.log() == WRITTEN
    world.prices = whole
    world.new_computer("second")
    world.run(on_github.grade, "2025-08-19 14:10")
    assert world.log()[-1] == (DAY, "graded")


def test_a_day_whose_prices_never_come_does_not_stop_the_others(world, capsys):
    never = world.prices["Interval Start"].dt.normalize().eq(texas(DAY))
    world.prices = world.prices[~never]  # as if ERCOT cancelled its auction for the 20th
    world.run(on_github.forecast)
    world.run(on_github.grade, "2025-08-19 13:40")
    assert "::warning title=Pending::ERCOT's prices for 2025-08-20 aren't here yet" in capsys.readouterr().out

    # The 21st and the 22nd can't be forecast, because Polaris looks at the 20th for them.
    for morning, missed in [("2025-08-20", "August 21"), ("2025-08-21", "August 22")]:
        world.new_computer(f"on {morning}")
        with pytest.raises(SystemExit, match="something it needs isn't out"):
            world.run(on_github.forecast, f"{morning} 06:10")
        assert f"Too early to forecast {pd.Timestamp(missed + ' 2025'):%A}, {missed}: ERCOT's prices for August 20 aren't out yet." in capsys.readouterr().out
        with pytest.raises(SystemExit):
            world.run(on_github.grade, f"{morning} 13:40")
    # After that everything goes on, and only the 20th is never graded.
    world.new_computer("later")
    world.run(on_github.forecast, "2025-08-22 06:10")
    world.run(on_github.grade, "2025-08-22 13:40")
    log = world.log()
    assert [day for day, what in log if what == "missed"] == ["2025-08-21", "2025-08-22"]
    assert [day for day, what in log if what == "graded"] == ["2025-08-23"]
    assert [day["status"] for day in live_log.day_by_day(world.now)] == ["pending", "missed", "missed", "graded"]


def test_a_blank_in_ercots_own_forecasts_does_not_hold_back_the_other_days(world, monkeypatch):
    saved = pd.DataFrame({"Interval Start": [texas("2025-08-19"), texas("2025-08-20")], "Demand": [50000.0, 51000.0]})

    def main():  # it saves the days it can, and then stops with the first error
        saved.to_csv(world.computer / "grid_forecasts.csv", index=False)
        raise ValueError("ERCOT's forecast for 2025-08-18 has blanks in: Wind West")

    world.run(on_github.forecast)
    monkeypatch.setattr(on_github.download_grid, "main", main)
    monkeypatch.setattr(on_github.download_grid, "load_grid", lambda: saved)
    with pytest.raises(ValueError, match="has blanks in: Wind West"):
        world.run(on_github.grid)
    assert world.on_github("grid_forecasts.csv").count("\n") == 3
    assert world.commits()[0] == "ERCOT's own forecasts through August 20, 2025"


def test_a_grade_that_fails_halfway_leaves_nothing_behind(world, monkeypatch):
    world.run(on_github.forecast)

    def fail(*_):
        raise ZeroDivisionError("the real error")

    with monkeypatch.context() as broken:
        broken.setattr(live_log, "grade_day", fail)
        with pytest.raises(ZeroDivisionError, match="the real error"):
            world.run(on_github.grade, "2025-08-19 13:40")
    assert world.log() == WRITTEN and world.on_github("live_prices.csv") is None
    world.new_computer("second")
    world.run(on_github.grade, "2025-08-19 14:10")
    assert world.log() == [*WRITTEN, (DAY, "prices"), (DAY, "graded")]


# --- Pushing ---


def test_two_runs_at_the_same_moment_publish_one_forecast(world, capsys):
    world.new_computer("second")
    first = world.computer
    original = on_github.publish.push

    def push(message, before=None):
        """While the second computer was still forecasting, the first one finished."""
        if world.computer == first:
            on_github.publish.push = original
            world.new_computer("first")
            world.run(on_github.forecast, "2025-08-19 06:11")
            world.new_computer("second")
            world.now = texas("2025-08-19 06:12")
        return original(message, before)

    world.monkeypatch.setattr(on_github.publish, "push", push)
    world.run(on_github.forecast)
    assert world.log() == WRITTEN and len(world.commits()) == 2
    assert "Another run added to the record first" in capsys.readouterr().out
    # The second computer now has the first one's lines, and not its own.
    assert live_record.LIVE_FILE.read_text() == world.on_github("live_forecasts.csv")
    assert "06:11:00" in world.on_github("live_forecasts.csv") and "06:12:00" not in world.on_github("live_forecasts.csv")


def test_somebody_elses_change_to_another_file_is_kept(world):
    world.new_computer("second")
    (world.computer / "README.md").write_text("Hello again\n")
    world.git("commit", "-qam", "Say hello again")
    world.git("push", "-q", "origin", "HEAD:main")
    world.new_computer("first")  # it still has the old README
    world.run(on_github.forecast)
    assert world.commits() == ["Forecast for August 20, 2025", "Say hello again", "Start"]
    assert world.on_github("README.md") == "Hello again\n" and world.log() == WRITTEN


def failing_pushes(monkeypatch, count):
    original, tried = publish.git, []

    def git(*words, **options):
        if words[0] == "push" and len(tried) < count:
            tried.append(words)
            return subprocess.CompletedProcess(words, 1, "", "the network is down")
        return original(*words, **options)

    monkeypatch.setattr(publish, "git", git)
    return tried


def test_a_push_that_fails_is_tried_again(world, monkeypatch, capsys):
    tried = failing_pushes(monkeypatch, 3)
    world.run(on_github.forecast)
    assert len(tried) == 3 and world.log() == WRITTEN
    assert "GitHub said: the network is down" in capsys.readouterr().out


def test_when_github_never_takes_it_nothing_pretends_it_was_published(world, monkeypatch):
    tried = failing_pushes(monkeypatch, 99)
    with pytest.raises(publish.NotPublished, match="the network is down"):
        world.run(on_github.forecast)
    assert len(tried) == publish.TRIES * on_github.TRIES
    assert world.log() == [] and not live_record.LIVE_FILE.exists()


def test_a_changed_old_line_is_never_pushed(world, monkeypatch):
    world.run(on_github.forecast)
    before, original = world.on_github("live_forecasts.csv"), daily.grade_finished_days

    def grade_and_change(now):
        text = live_record.LIVE_FILE.read_text()
        live_record.LIVE_FILE.write_text(text.replace("LZ_WEST,", "LZ_WEST,1", 1))
        return original(now)

    monkeypatch.setattr(daily, "grade_finished_days", grade_and_change)
    with pytest.raises(ValueError, match="were changed after they were written"):
        world.run(on_github.grade, "2025-08-19 13:40")
    assert world.on_github("live_forecasts.csv") == before and world.log() == WRITTEN


def test_what_a_failed_step_left_behind_is_not_pushed_later(world, monkeypatch):
    # The forecast is written down in time, but the step breaks before it's on GitHub. If the
    # next step pushed it after the deadline, the record would call it published in time.
    with monkeypatch.context() as broken:
        broken.setattr(live_log, "check", lambda prices: 1 / 0)
        with pytest.raises(ZeroDivisionError):
            world.run(on_github.forecast, "2025-08-19 09:50")
    assert live_record.LIVE_FILE.exists()
    world.run(on_github.grade, "2025-08-19 10:05")
    assert world.log() == [] and not live_record.LIVE_FILE.exists()


def test_the_next_steps_hear_about_new_lines_only(world, monkeypatch, tmp_path):
    answers = tmp_path / "answers"
    answers.touch()
    monkeypatch.setenv("GITHUB_OUTPUT", str(answers))
    world.run(on_github.forecast)
    assert answers.read_text() == "published=true\n"
    answers.write_text("")
    world.run(on_github.forecast, "2025-08-19 06:40")
    assert answers.read_text() == ""


def test_only_github_pushes(monkeypatch):
    monkeypatch.delenv("GITHUB_ACTIONS", raising=False)
    for act in (lambda: publish.push("Anything"), publish.get_newest):
        with pytest.raises(SystemExit, match="Only the daily job on GitHub"):
            act()


# --- The rule that can't be broken ---


def test_nothing_after_the_deadline_can_change_a_forecast(made_up, monkeypatch):
    monkeypatch.setattr(spikes, "DAYS_BACK", 20)
    monkeypatch.setattr(spikes, "FEWEST_PAST", 100)
    prices, weather = made_up
    day, deadline = texas(DAY), texas("2025-08-19 10:00")
    known = as_of(prices, weather, deadline)

    # Everything that came out later is wildly different, and it's all there to be used.
    random = np.random.default_rng(1)
    late_price = ~prices.index.isin(known[0].index)
    late_weather = ~weather.index.isin(known[1].index)
    assert late_price.sum() > 1000 and late_weather.sum() > 1000
    prices, weather = prices.copy(), weather.copy()
    prices.loc[late_price, "SPP"] = random.uniform(-250, 5000, late_price.sum())
    for column in ("Temperature", "Wind Speed", "Sunshine"):
        weather.loc[late_weather, column] = random.uniform(-100, 1000, late_weather.sum())

    def everything(prices, weather):
        forecast = daily.forecast_day(prices, weather, day)
        past = daily.replay_year_before(prices, weather, day)
        forecast = forecast.drop(columns="SPP")
        parts = forecast, daily.ranges_for(past, forecast), daily.chances_for(past, forecast)
        return [part.reset_index(drop=True) for part in parts]

    for with_known, with_all in zip(everything(*known), everything(prices, weather)):
        pd.testing.assert_frame_equal(with_known, with_all, check_exact=True)
