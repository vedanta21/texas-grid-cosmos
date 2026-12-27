"""The scorer, and its log of the sealed year. Every day here is made up: no test reads the sealed year."""

import csv
import json

import pytest

import score_strategies as s
from battery_rules import play
from strategies import starter


def pretend_day(date, price):
    hourly = {name: [1000] * 24 for name in ("demand", "wind", "solar")}
    prices = [100] * 40 + [price] * 56
    return {
        "day": date, "zone": "LZ_WEST", "prices": prices, "auction": [200] * 24, "polaris": [200] * 24,
        "grid": hourly, "expected": hourly,
        "moves": {"polaris": "H" * 96, "auction": "C" + "H" * 94 + "S", "same": "H" * 96, "best": "C" * 10 + "H" * 30 + "S" * 8 + "H" * 48},
    }


DAYS = [pretend_day("2030-01-02", 900), pretend_day("2030-01-01", -500)]


@pytest.fixture(autouse=True)
def only_pretend_days(monkeypatch, tmp_path):
    def zone_year(first, last):
        return [dict(day) for day in DAYS], lambda day: []

    monkeypatch.setattr(s, "zone_year", zone_year)
    monkeypatch.setattr(s, "SEALED_LOG", tmp_path / "sealed_log.csv")


def lines():
    with open(s.SEALED_LOG, newline="") as file:
        return list(csv.DictReader(file))


def buy_once(known):
    return "charge" if known.turn == 0 else "hold"


def test_the_table_counts_what_it_says():
    rows = s.summarize(s.score(DAYS, lambda day: [], buy_once))
    each = [play("C" + "H" * 95, day["prices"]).profit for day in DAYS]
    best = sum(play(day["moves"]["best"], day["prices"]).profit for day in DAYS)
    assert rows["strategy"] == {"dollars": sum(each) / 100, "share": sum(each) / best, "beat": 0, "lost": 2, "worst": min(each) / 100}
    assert rows["best"]["share"] == 1
    assert rows["auction"]["lost"] == 1 and rows["auction"]["beat"] == 1


def test_every_sealed_score_adds_a_line_to_the_log(capsys):
    s.main(["starter", "--sealed"])
    s.main(["starter", "--sealed"])
    first, second = lines()
    assert list(first) == s.LOG_COLUMNS
    assert first["Strategy"] == "starter" and first["Zone Days"] == "2"
    assert first["Code"] == second["Code"] == s.fingerprint(starter)
    mine = s.summarize(s.score(DAYS, lambda day: [], starter))["strategy"]
    assert first["Dollars"] == f"{mine['dollars']:.2f}" and first["Share of Best"] == f"{mine['share']:.4f}"
    assert "strategy: starter" in capsys.readouterr().out


def test_a_sealed_score_that_fails_is_logged_too():
    def breaks(known):
        raise RuntimeError("halfway")

    with pytest.raises(RuntimeError, match="halfway"):
        s.score_sealed(breaks, "breaks")
    assert [(line["Strategy"], line["Share of Best"]) for line in lines()] == [("breaks", "failed")]


def test_nothing_is_shown_unless_the_line_was_written(monkeypatch, capsys):
    monkeypatch.setattr(s, "SEALED_LOG", s.SEALED_LOG.parent / "no such folder" / "log.csv")
    with pytest.raises(OSError):
        s.main(["starter", "--sealed"])
    assert capsys.readouterr().out == ""


def test_scoring_the_practice_year_writes_no_log(capsys):
    s.main(["starter", "--all-zones"])
    assert not s.SEALED_LOG.exists() and "2030-01-01 to 2030-01-02" in capsys.readouterr().out


def test_a_change_to_a_strategy_changes_its_fingerprint(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(tmp_path))
    file = tmp_path / "pretend_strategy.py"
    file.write_text("def decide(known):\n    return 'hold'\n")
    decide = s.find_strategy("pretend_strategy")
    before = s.fingerprint(decide)
    file.write_text("def decide(known):\n    return 'sell'\n")
    assert s.fingerprint(decide) != before


def test_the_games_days_score_without_any_download(monkeypatch, tmp_path, capsys):
    monkeypatch.setattr(s, "QUARTERS_FILE", tmp_path / "nothing.csv")
    days, past = s.saved_days()
    assert past(days[0]) == []
    s.main(["starter"])
    out = capsys.readouterr().out
    assert f"{len(days)} days" in out and "strategy: starter" in out
    index = json.loads((s.game_days.DAYS_DIR / "index.json").read_text())
    assert len(days) == index["days"]
