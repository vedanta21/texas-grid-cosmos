"""Tests for the bot's website files: what they hold, and that bad ones are refused."""

import copy

import pandas as pd
import pytest

import spikes
from bot import INPUT_GROUPS
from export_bot_data import check_month, check_questions, choose_chances, choose_shown, month_files, range_record, share
from places import CITIES


def texas(time):
    return pd.Timestamp(time, tz="US/Central")


def make_forecasts(first, last, forecast=40.0):
    hours = pd.date_range(texas(first), texas(last) + pd.DateOffset(days=1), freq="h", inclusive="left")
    table = pd.DataFrame([(hour, zone) for hour in hours for zone in CITIES], columns=["Interval Start", "Location"])
    table = table.assign(Forecast=forecast, Low=forecast - 9, High=forecast + 12)
    # Every group of inputs adds $1 to the typical price.
    table = table.assign(Typical=forecast - len(INPUT_GROUPS), **{group: 1.0 for group in INPUT_GROUPS})
    return table.assign(SPP=35.0)


def make_live(issued_at, range_issued_at):
    """A live forecast of $99 for Christmas 2025, as the two live files hold it."""
    live = make_forecasts("2025-12-25", "2025-12-25", forecast=99.0).drop(columns="SPP")
    times = {"Issued At": texas(issued_at), "Range Issued At": pd.NaT if range_issued_at is None else texas(range_issued_at)}
    return live.assign(**times) if range_issued_at else live.assign(**times, Low=float("nan"), High=float("nan"))


CHANCES = {zone: 0.25 for zone in CITIES}
REPLAY = {"mode": "replay", "issued_at": None, "range_issued_at": None, "chances": CHANCES, "chances_issued_at": None}


def make_chances(first, last, chance=0.25, issued_at=None):
    """The same chance of a spike for every zone and day."""
    days = pd.date_range(texas(first), texas(last), freq="D")
    table = pd.DataFrame([(day, zone) for day in days for zone in CITIES], columns=["Interval Start", "Location"])
    return table.assign(Chance=chance, **{"Chance Issued At": pd.NaT if issued_at is None else texas(issued_at)})


def make_prices(first, last):
    table = make_forecasts(first, last)[["Interval Start", "Location"]]
    return table.assign(SPP=table["Interval Start"].dt.day.astype(float), **{"Location Type": "Load Zone"})


@pytest.fixture
def month():
    shown = choose_shown(make_forecasts("2025-12-20", "2025-12-26"), pd.DataFrame())
    return month_files(shown, make_chances("2025-12-24", "2025-12-26"), make_prices("2025-12-01", "2025-12-26"))["2025-12"]


def test_days_from_before_the_test_are_left_out(month):
    assert sorted(month["days"]) == ["2025-12-24", "2025-12-25", "2025-12-26"]
    assert all(day == REPLAY for day in month["days"].values())


def test_numbers_line_up_with_their_hours(month):
    assert len(month["hours"]) == 72
    i = month["hours"].index("2025-12-25T17-06")
    west = month["zones"]["LZ_WEST"]
    assert west["forecast"][i] == 40
    assert (west["low"][i], west["high"][i]) == (31, 52)
    assert west["yesterday"][i] == 24  # these prices are the day of the month
    assert west["typical"][i] + sum(effect[i] for effect in west["effects"].values()) == 40


def test_a_live_forecast_replaces_the_replay_of_that_day():
    live = make_live("2025-12-24 08:15", "2025-12-24 08:16")
    shown = choose_shown(make_forecasts("2025-12-24", "2025-12-26"), live)
    written = make_chances("2025-12-25", "2025-12-25", 0.75, "2025-12-24 08:17")
    chances = pd.concat([make_chances("2025-12-24", "2025-12-24"), written, make_chances("2025-12-26", "2025-12-26")])
    month = month_files(shown, chances, make_prices("2025-12-01", "2025-12-26"))["2025-12"]
    assert month["days"]["2025-12-25"] == {
        "mode": "live",
        "issued_at": "2025-12-24T08:15:00-06:00",
        "range_issued_at": "2025-12-24T08:16:00-06:00",
        "chances": {zone: 0.75 for zone in CITIES},
        "chances_issued_at": "2025-12-24T08:17:00-06:00",
    }
    assert month["zones"]["LZ_WEST"]["low"][24:48] == [90.0] * 24
    assert month["days"]["2025-12-24"]["mode"] == "replay"
    assert month["zones"]["LZ_WEST"]["forecast"][24:48] == [99.0] * 24
    assert len(month["hours"]) == len(set(month["hours"])) == 72


def test_a_live_day_without_ranges_never_borrows_them_from_the_replay():
    shown = choose_shown(make_forecasts("2025-12-24", "2025-12-26"), make_live("2025-12-24 08:15", None))
    month = month_files(shown, make_chances("2025-12-24", "2025-12-24"), make_prices("2025-12-01", "2025-12-26"))["2025-12"]
    assert month["days"]["2025-12-25"]["range_issued_at"] is None
    assert month["days"]["2025-12-25"]["chances"] is None
    west = month["zones"]["LZ_WEST"]
    assert west["low"][24:48] == west["high"][24:48] == [None] * 24
    assert west["low"][23] == 31 and west["forecast"][24] == 99


@pytest.mark.parametrize("late", ["Issued At", "Range Issued At"])
def test_a_day_cannot_mix_forecasts_made_at_different_times(late):
    live = make_live("2025-12-24 08:15", "2025-12-24 08:16")
    live.loc[live.index[-1], late] = texas("2025-12-24 13:00")  # one line, after the deadline
    shown = choose_shown(make_forecasts("2025-12-24", "2025-12-26"), live)
    with pytest.raises(ValueError, match="2025-12-25 mixes"):
        month_files(shown, make_chances("2025-12-24", "2025-12-24"), make_prices("2025-12-01", "2025-12-26"))


def test_a_live_day_only_shows_a_chance_that_was_written_down(monkeypatch):
    monkeypatch.setattr(spikes, "FEWEST_PAST", 8)
    replays, live = make_forecasts("2025-12-20", "2025-12-26"), make_live("2025-12-24 08:15", None)
    chances_on = lambda table, day: table.loc[table["Interval Start"] == texas(day), "Chance"].tolist()
    replayed = choose_chances(replays, pd.DataFrame(), pd.DataFrame())
    assert len(chances_on(replayed, "2025-12-25")) == len(CITIES)
    # Nothing was written down for Christmas in time, so it gets nothing, not the replay's.
    without = choose_chances(replays, live, pd.DataFrame())
    assert chances_on(without, "2025-12-25") == []
    assert chances_on(without, "2025-12-26") == chances_on(replayed, "2025-12-26")
    written = make_chances("2025-12-25", "2025-12-25", 0.75, "2025-12-24 08:17")
    assert chances_on(choose_chances(replays, live, written), "2025-12-25") == [0.75] * len(CITIES)


def test_a_blank_forecast_stays_blank():
    forecasts = make_forecasts("2025-12-24", "2025-12-24")
    forecasts = forecasts[forecasts["Interval Start"] != texas("2025-12-24 02:00")]
    late = make_forecasts("2025-12-24", "2025-12-24")
    keep_hour = late[(late["Interval Start"] == texas("2025-12-24 02:00")) & (late["Location"] == "LZ_WEST")]
    shown = choose_shown(pd.concat([forecasts, keep_hour]), pd.DataFrame())
    month = month_files(shown, make_chances("2025-12-24", "2025-12-24"), make_prices("2025-12-01", "2025-12-24"))["2025-12"]
    assert month["zones"]["LZ_WEST"]["forecast"][2] == 40
    assert month["zones"]["LZ_HOUSTON"]["forecast"][2] is None


def break_it(month, change):
    broken = copy.deepcopy(month)
    change(broken)
    return broken


@pytest.mark.parametrize(
    "change, complaint",
    [
        (lambda m: m.update(schema_version=1), "schema_version"),
        (lambda m: m["hours"].__setitem__(1, m["hours"][0]), "twice"),
        (lambda m: m["days"].pop("2025-12-25"), "don't match"),
        (lambda m: m["days"]["2025-12-25"].update(issued_at="2025-12-24T08:00:00-06:00"), "can't have an issue time"),
        (lambda m: m["days"]["2025-12-25"].update(mode="live"), "needs an issue time"),
        (lambda m: m["days"]["2025-12-25"].update(mode="live", issued_at="2025-12-24T10:00:00-06:00"), "after its deadline"),
        (lambda m: m["days"]["2025-12-25"].update(range_issued_at="2025-12-24T08:00:00-06:00"), "can't have an issue time"),
        (
            lambda m: m["days"]["2025-12-25"].update(
                mode="live", issued_at="2025-12-24T08:00:00-06:00", range_issued_at="2025-12-24T10:00:00-06:00"
            ),
            "after its deadline",
        ),
        (
            lambda m: m["days"]["2025-12-25"].update(mode="live", issued_at="2025-12-24T08:00:00-06:00", chances=None),
            "range needs an issue time",
        ),
        (lambda m: m["days"]["2025-12-25"].update(mode="live", issued_at="2025-12-24T08:00:00-06:00"), "chances need an issue time"),
        (
            lambda m: m["days"]["2025-12-25"].update(
                mode="live", issued_at="2025-12-24T08:00:00-06:00", chances_issued_at="2025-12-24T10:00:00-06:00"
            ),
            "after its deadline",
        ),
        (lambda m: m["days"]["2025-12-25"].update(chances_issued_at="2025-12-24T08:00:00-06:00"), "can't have an issue time"),
        (lambda m: m["days"]["2025-12-25"]["chances"].pop("LZ_WEST"), "a chance for every zone"),
        (lambda m: m["days"]["2025-12-25"]["chances"].update(LZ_WEST=1), "isn't between 0 and 1"),
        (lambda m: m["zones"]["LZ_WEST"]["low"].__setitem__(0, 40.01), "doesn't fit its range"),
        (lambda m: m["zones"]["LZ_WEST"]["high"].__setitem__(0, 39.99), "doesn't fit its range"),
        (lambda m: m["zones"]["LZ_WEST"]["high"].__setitem__(0, None), "doesn't fit its range"),
        (lambda m: m["days"]["2025-12-25"].update(mode="maybe"), "unknown mode"),
        (lambda m: m["zones"].pop("LZ_WEST"), "zone is missing"),
        (lambda m: m["zones"]["LZ_WEST"]["forecast"].pop(), "numbers for 72 hours"),
        (lambda m: m["zones"]["LZ_WEST"]["typical"].__setitem__(0, float("nan")), "isn't finite"),
        (lambda m: m["zones"]["LZ_WEST"]["forecast"].__setitem__(0, 41.0), "don't add up"),
        (lambda m: m.update(month="2021-02"), "another month"),
    ],
)
def test_a_broken_month_is_refused(month, change, complaint):
    check_month(month)
    with pytest.raises(ValueError, match=complaint):
        check_month(break_it(month, change))


CLUE = {"fact": "$24.27", "name": "day before", "more": "The day before, it cost $24.27 at 2 PM."}
QUESTION = {"day": "2026-02-16", "zone": "LZ_WEST", "clues": [CLUE] * 3, "before": False, "chance": 0.5, "answer": True}


@pytest.mark.parametrize(
    "change, complaint",
    [
        ({"day": "2021-02-16"}, "outside the bot's test"),
        ({"zone": "HB_WEST"}, "No such zone"),
        ({"chance": 1.0}, "between 0 and 1"),
        ({"answer": 1}, "true or false"),
        ({"before": 0}, "true, false or nothing"),
        ({"clues": [CLUE] * 2}, "3 clues"),
        ({"clues": [CLUE, CLUE, CLUE | {"fact": ""}]}, "3 clues"),
    ],
)
def test_a_broken_question_never_reaches_the_site(change, complaint):
    check_questions([QUESTION, QUESTION | {"before": None}])
    with pytest.raises(ValueError, match=complaint):
        check_questions([QUESTION, QUESTION | change])


def test_a_share_is_only_rounded_once():
    # The ranges held 1,874 of 3,503 expensive hours. That's 53.497%, so the page should say 53%.
    # Rounding to 53.5% first would make it 54%.
    assert share(1874 / 3503) == 0.53497
    assert round(100 * share(1874 / 3503)) == 53


def test_the_range_record_counts_what_landed_inside():
    test = make_forecasts("2026-01-31", "2026-02-01")  # every range is $31 to $52
    west = test["Location"] == "LZ_WEST"
    january = test["Interval Start"].dt.month == 1
    test.loc[west & january, "SPP"] = 60.0  # 1 zone of 8 missed, on 1 day of 2
    result = range_record(test, test.assign(Low=0.0, High=100.0))
    assert result["promised"] == 0.8
    assert result["all"] == {"held": 0.9375, "typical_width": 21.0}  # 15 of 16
    assert result["months"]["2026-01"]["held"] == 0.875 and result["months"]["2026-02"]["held"] == 1
    assert result["yesterday"] == {"held": 1.0, "typical_width": 100.0}
