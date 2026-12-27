"""Tests for the last check before the site goes online. They break a good site in every way that matters."""

import json
import re
import shutil
from pathlib import Path

import pytest

import check_site
import export_site_data
import live_log
import live_record

REPO = Path(__file__).parent.parent


@pytest.fixture(scope="module")
def finished(tmp_path_factory):
    """The whole site, made from what's in the repo."""
    folder = tmp_path_factory.mktemp("finished")
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(live_log, "LOG_FILE", REPO / "live_log.csv")
        for name, path in REAL_FILES.items():
            patch.setattr(live_record, name, path)
        shutil.copytree(REPO / "site", folder / "site", ignore=shutil.ignore_patterns("data"))
        patch.setattr(export_site_data, "SITE_DATA", folder / "site" / "data")
        export_site_data.main()
    return folder / "site"


REAL_FILES = {name: REPO / getattr(live_record, name).name for name in live_log.FILE_OF.values()}


@pytest.fixture
def site(finished, monkeypatch, tmp_path):
    """A copy that a test can break."""
    if not (REPO / "live_log.csv").exists():
        pytest.skip("the live record hasn't started")
    monkeypatch.setattr(live_log, "LOG_FILE", REPO / "live_log.csv")
    for name, path in REAL_FILES.items():
        monkeypatch.setattr(live_record, name, path)
    copy = shutil.copytree(finished, tmp_path / "site")
    monkeypatch.setattr(check_site, "SITE", copy)
    monkeypatch.setattr(check_site, "SITE_DATA", copy / "data")
    return copy


def change(path, act):
    contents = json.loads(path.read_text())
    act(contents)
    path.write_text(json.dumps(contents))


def test_the_real_site_passes(site, capsys):
    check_site.main()
    assert "The site is ready" in capsys.readouterr().out


def newest_month(site):
    return site / "data" / f"{json.loads((site / 'data' / 'index.json').read_text())['months'][-1]}.json"


BREAK = {
    "a month of prices is missing": lambda site: newest_month(site).unlink(),
    "a file is missing": lambda site: (site / "js" / "data.js").rename(site / "js" / "other.js"),
    "a blank price": lambda site: change(newest_month(site), lambda month: month["real"]["LZ_WEST"].__setitem__(5, None)),
    "a missing hour": lambda site: change(newest_month(site), lambda month: month["real"]["LZ_WEST"].pop()),
    "a number that isn't one": lambda site: newest_month(site).write_text(newest_month(site).read_text().replace('"real":{"LZ_AEN":[', '"real":{"LZ_AEN":[NaN,', 1)),
    "a better score than the test's": lambda site: change(site / "data" / "bot.json", lambda bot: bot["test"]["scores"]["all"].update(bot=9.99)),
    "a missed day left out": lambda site: change(site / "data" / "bot.json", lambda bot: bot["live"]["missed"].pop()),
    "an older record": lambda site: change(site / "data" / "bot.json", lambda bot: bot["live"].update(fingerprint="0" * 64)),
    "a file of another version": lambda site: change(site / "data" / "play.json", lambda play: play.update(schema_version=11)),
    "a hidden day is missing": lambda site: (site / "data" / "desk" / "7.json").unlink(),
    "a link that only works at the top of a website": lambda site: add_to_page(site, '<img src="/icon.svg">'),
    "a link to a file on this computer": lambda site: add_to_page(site, '<img src="../secret.png">'),
}


def add_to_page(site, text):
    page = site / "index.html"
    page.write_text(re.sub("</body>", f"{text}</body>", page.read_text()))


@pytest.mark.parametrize("name", BREAK)
def test_a_broken_site_never_goes_online(site, name):
    BREAK[name](site)
    with pytest.raises((SystemExit, ValueError)) as stopped:
        check_site.main()
    assert str(stopped.value), "it should say what's wrong"
