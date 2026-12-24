"""Keep every test away from the real live record, which must only hold real forecasts."""

import pytest

import live_record


@pytest.fixture(autouse=True)
def temporary_record(monkeypatch, tmp_path):
    monkeypatch.setattr(live_record, "LIVE_FILE", tmp_path / "live_forecasts.csv")
    monkeypatch.setattr(live_record, "RANGES_FILE", tmp_path / "live_ranges.csv")
    monkeypatch.setattr(live_record, "CHANCES_FILE", tmp_path / "live_chances.csv")
