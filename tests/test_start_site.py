"""Tests for when start_site.py makes the website's data again."""

import os

import export_site_data
import start_site


def test_the_data_is_made_again_only_when_something_is_newer(monkeypatch, tmp_path):
    prices, made = tmp_path / "prices.csv", []
    prices.write_text("prices")
    monkeypatch.setattr(start_site, "SOURCES", {prices: "download_prices.py"})
    monkeypatch.setattr(export_site_data, "SITE_DATA", tmp_path)
    monkeypatch.setattr(export_site_data, "main", lambda: made.append("again"))

    start_site.refresh_site_data()  # there's no data yet
    assert len(made) == 1
    (tmp_path / "bot.json").write_text("{}")
    start_site.refresh_site_data()  # it's newer than everything it was made from
    assert len(made) == 1
    later = (tmp_path / "bot.json").stat().st_mtime + 60
    os.utime(prices, (later, later))
    start_site.refresh_site_data()  # new prices came in
    assert len(made) == 2
