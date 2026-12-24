"""Tests for how the website's files are written."""

import json
from pathlib import Path

import pytest

from site_files import save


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


def test_nothing_else_is_left_in_the_folder(tmp_path):
    save({"zones": 8}, tmp_path / "index.json")
    save({"zones": 9}, tmp_path / "index.json")
    assert [path.name for path in tmp_path.iterdir()] == ["index.json"]
    assert json.loads((tmp_path / "index.json").read_text()) == {"zones": 9}
