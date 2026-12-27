"""Tests for the heights of the land that don't need the internet."""

import json

import pytest

import download_land
from download_land import LAND_FILE, as_letters, pack
from export_site_data import map_point


def height(letters):
    return (ord(letters[0]) - 35) * 91 + ord(letters[1]) - 35


def test_heights_survive_the_packing():
    for meters in [0, 1, 90, 91, 159, 2667, 8280]:
        assert height(as_letters(meters)) == meters
    assert height(as_letters(-3)) == 0  # below the sea
    assert height(as_letters(12.6)) == 13


def test_places_without_a_height_are_marked():
    net = {"x0": 0, "y0": 0, "step": 1, "columns": 2, "rows": 2, "cells": [1, 2]}
    assert pack(net, [5, 700])["heights"] == "~~" + as_letters(5) + as_letters(700) + "~~"


def test_it_only_asks_for_what_is_missing(monkeypatch, tmp_path):
    asked = []

    def ask(_, settings):
        asked.append(settings["latitude"].split(","))
        return {"elevation": [float(latitude) for latitude in asked[-1]]}

    monkeypatch.setattr(download_land, "LAND_DIR", tmp_path)
    monkeypatch.setattr(download_land, "ask", ask)
    places = [(float(number), -100.0) for number in range(250)]
    assert download_land.download(places[:130]) == [latitude for latitude, _ in places[:130]]
    assert download_land.download(places) == [latitude for latitude, _ in places]
    assert [len(batch) for batch in asked] == [100, 30, 100, 20]


def test_a_blank_stops_it(monkeypatch, tmp_path):
    monkeypatch.setattr(download_land, "LAND_DIR", tmp_path)
    monkeypatch.setattr(download_land, "ask", lambda *_: {"elevation": [None]})
    with pytest.raises(RuntimeError, match="blanks"):
        download_land.download([(31.0, -100.0)])
    assert not list(tmp_path.iterdir())


def test_the_saved_land_looks_like_texas():
    land = json.loads(LAND_FILE.read_text())
    assert len(land["heights"]) == 2 * land["columns"] * land["rows"]
    assert LAND_FILE.stat().st_size < 150_000

    def near(latitude, longitude):
        x, y = map_point(longitude, latitude)
        column, row = round((x - land["x0"]) / land["step"]), round((y - land["y0"]) / land["step"])
        place = 2 * (row * land["columns"] + column)
        return height(land["heights"][place : place + 2])

    assert near(29.76, -95.37) < 40  # Houston
    assert 850 < near(31.997, -102.078) < 880  # Midland
    assert 1050 < near(35.2, -101.83) < 1130  # Amarillo
    assert max(height(land["heights"][i : i + 2]) for i in range(0, len(land["heights"]), 2) if land["heights"][i] != "~") > 2000
