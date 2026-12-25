"""Tests for how files are written: in one piece, or not at all."""

import json
import subprocess
import sys
from pathlib import Path

import pandas as pd
import pytest

from prices import save_table, swapped_in
from site_files import delete_old_files, save


def test_a_write_that_fails_halfway_keeps_the_old_file(tmp_path, monkeypatch):
    file = tmp_path / "index.json"
    save({"zones": 8}, file)

    def fill_the_disk(path, text):
        path.write_bytes(text[:5].encode())
        raise OSError("No space left on device")

    monkeypatch.setattr(Path, "write_text", fill_the_disk)
    with pytest.raises(OSError, match="No space left"):
        save({"zones": 9}, file)
    assert json.loads(file.read_bytes()) == {"zones": 8}
    assert [path.name for path in tmp_path.iterdir()] == ["index.json"]


def test_only_the_file_itself_is_left_in_the_folder(tmp_path):
    for zones in (8, 9):
        save({"zones": zones}, tmp_path / "index.json")
        save_table(pd.DataFrame({"zones": [zones]}), tmp_path / "zones.csv")
    assert sorted(path.name for path in tmp_path.iterdir()) == ["index.json", "zones.csv"]
    assert json.loads((tmp_path / "index.json").read_text()) == {"zones": 9}
    assert (tmp_path / "zones.csv").read_text() == "zones\n9\n"


def test_the_old_file_stays_until_the_new_one_is_done(tmp_path):
    file = tmp_path / "prices.csv"
    file.write_text("old")
    with swapped_in(file) as fresh:
        fresh.write_text("new")
        assert file.read_text() == "old"
    assert file.read_text() == "new"


def test_only_the_files_of_old_games_are_deleted(tmp_path):
    for name in ["questions.json", "paper.json", "spread.json", "sealed.json", "bot.json", "play.json", "polaris.csv"]:
        (tmp_path / name).write_text("{}")
    delete_old_files(tmp_path)
    delete_old_files(tmp_path)  # the next export finds nothing to delete
    assert sorted(path.name for path in tmp_path.iterdir()) == ["bot.json", "play.json", "polaris.csv"]


def test_two_programs_can_save_the_same_file_at_once(tmp_path):
    file = tmp_path / "index.json"
    another = "import sys, pathlib, site_files; site_files.save('theirs', pathlib.Path(sys.argv[1]))"
    with swapped_in(file) as fresh:
        fresh.write_text('"ours"')
        # A second program starts after this one and finishes first.
        subprocess.run([sys.executable, "-c", another, str(file)], cwd=Path(__file__).parent.parent, check=True)
        assert json.loads(file.read_text()) == "theirs"
    assert json.loads(file.read_text()) == "ours"
    assert list(tmp_path.iterdir()) == [file]
