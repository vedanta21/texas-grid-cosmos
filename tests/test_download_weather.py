"""Tests for the weather download that don't need the internet."""

import pandas as pd
import pytest
import requests

import download_weather
from download_weather import VARIABLES, add_new_days, ask, download_places, find_gaps
from places import CITIES, WIND_AREAS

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


# --- A service that stalls or refuses ---


class Answer:
    def __init__(self, status, text="", contents=None):
        self.status_code, self.ok, self.text, self.contents = status, status == 200, text, contents

    def json(self):
        return self.contents


GOOD = Answer(200, contents={"hourly": {}})
BUSY = Answer(429, '{"reason":"Minutely API request limit exceeded. Please try again in one minute."}')
USED_UP = Answer(429, '{"reason":"Daily API request limit exceeded. Please try again tomorrow."}')


@pytest.fixture
def service(monkeypatch):
    """Answers with whatever is in the list, one after the other, and remembers the waits."""
    pretend = type("Service", (), {"answers": [], "asked": [], "waits": []})()

    def get(address, params, timeout):
        assert timeout, "without a time limit, one stuck connection would hold up everything"
        pretend.asked.append(params)
        answer = pretend.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer

    monkeypatch.setattr(download_weather.requests, "get", get)
    monkeypatch.setattr(download_weather.time, "sleep", pretend.waits.append)
    return pretend


DAYS = pd.Timestamp("2026-12-27"), pd.Timestamp("2026-12-28")


def test_a_stuck_connection_is_dropped_and_tried_again(service):
    service.answers = [requests.ConnectTimeout("stuck"), requests.ReadTimeout("stuck"), Answer(502, "Bad gateway"), GOOD]
    assert ask(30, -97, *DAYS) == GOOD.contents
    assert max(service.waits) <= 5


def test_it_waits_a_minute_when_it_asked_too_much(service):
    service.answers = [BUSY, GOOD]
    ask(30, -97, *DAYS)
    assert service.waits == [60]


@pytest.mark.parametrize("answer", [USED_UP, Answer(400, "no such variable")])
def test_it_stops_with_the_exact_error_when_waiting_cannot_help(service, answer):
    service.answers = [answer, GOOD]
    with pytest.raises(RuntimeError) as stopped:
        ask(30, -97, *DAYS)
    assert answer.text in str(stopped.value) and service.waits == []


def test_it_gives_up_with_the_last_error(service):
    service.answers = [requests.ConnectTimeout("stuck")] * download_weather.MAX_TRIES
    with pytest.raises(requests.ConnectTimeout, match="stuck"):
        ask(30, -97, *DAYS)
    assert len(service.asked) == download_weather.MAX_TRIES


# --- Only the new days ---


@pytest.fixture
def saved(monkeypatch, tmp_path):
    """A saved file that ends with Dec 27, and a morning when Dec 28 can be added."""
    hours = pd.date_range("2026-12-26", "2026-12-28", freq="h", tz="US/Central", inclusive="left")
    places = [place for place, *_ in [*CITIES.values(), *WIND_AREAS]]
    table = pd.MultiIndex.from_product([hours, places], names=["Interval Start", "Place"]).to_frame(index=False)
    table = table.assign(**{column: 1.0 for column in VARIABLES.values()})
    for module in ("download_weather", "prices"):
        monkeypatch.setattr(f"{module}.WEATHER_FILE", tmp_path / "weather.csv")
    download_weather.save_table(table, tmp_path / "weather.csv")
    clock = lambda time: monkeypatch.setattr(download_weather, "texas_now", lambda: pd.Timestamp(time, tz="US/Central"))
    clock("2026-12-27 06:10")
    return clock


def made_up_places(first, last, count=11):
    hours = pd.date_range(first, last, freq="h", inclusive="left")
    return [{"hourly": {"time": hours.strftime("%Y-%m-%dT%H:%M").tolist(), **{name: [float(i)] * len(hours) for name in VARIABLES}}} for i in range(count)]


def test_the_new_day_comes_in_one_request(service, saved):
    service.answers = [Answer(200, contents=made_up_places("2026-12-28", "2026-12-30"))]
    add_new_days()
    asked = service.asked[0]
    assert len(asked["latitude"].split(",")) == len(asked["longitude"].split(",")) == 11
    assert (asked["start_date"], asked["end_date"]) == ("2026-12-28", "2026-12-29")  # the last evening is on the next UTC day

    weather = download_weather.load_weather()
    new = weather[weather["Interval Start"] >= pd.Timestamp("2026-12-28", tz="US/Central")]
    assert len(new) == 24 * 11 and len(weather) == 72 * 11
    # The places are in the order they were asked for.
    order = [place for place, *_ in [*CITIES.values(), *WIND_AREAS]]
    assert all((rows["Temperature"] == order.index(place)).all() for place, rows in new.groupby("Place"))

    add_new_days()  # now there's nothing left to ask for
    assert len(service.asked) == 1


def test_hours_whose_forecast_is_not_out_yet_are_left_out(service, saved):
    saved("2026-12-27 03:30")  # the forecast for 9 PM comes out at 4 AM
    service.answers = [Answer(200, contents=made_up_places("2026-12-28", "2026-12-30"))]
    add_new_days()
    assert download_weather.load_weather()["Interval Start"].max() == pd.Timestamp("2026-12-28 20:00", tz="US/Central")


def test_an_answer_without_every_place_is_refused(service, saved):
    service.answers = [Answer(200, contents=made_up_places("2026-12-28", "2026-12-30", count=10))]
    with pytest.raises(RuntimeError, match="sent 10 places, not 11"):
        add_new_days()
