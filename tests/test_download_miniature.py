"""Tests for the land of the miniature that don't need the internet."""

import json

import numpy as np
import pytest

import download_miniature
from download_miniature import MINIATURE_FILE, REGIONS, albers, as_letters, between, fetch, spread, thinned
from export_site_data import map_point

LAND = json.loads(MINIATURE_FILE.read_text())


def place(latitude, longitude):
    x, y = map_point(longitude, latitude)
    return round((y - LAND["y0"]) / LAND["step"]) * LAND["columns"] + round((x - LAND["x0"]) / LAND["step"])


def height(latitude, longitude):
    first, second = LAND["heights"][2 * place(latitude, longitude) :][:2]
    return (ord(first) - 35) * 91 + ord(second) - 35


def region(latitude, longitude):
    return LAND["regions"][place(latitude, longitude)]


def test_the_saved_heights_are_the_real_ones():
    assert len(LAND["heights"]) == 2 * LAND["columns"] * LAND["rows"] == 2 * len(LAND["regions"])
    assert height(29.76, -95.37) < 40  # Houston
    assert 840 < height(31.997, -102.078) < 880  # Midland
    assert 1050 < height(35.2, -101.83) < 1130  # Amarillo
    assert 1900 < height(31.891, -104.861) < 2667  # around Guadalupe Peak. The peak itself is 2,667 meters high


def test_the_saved_regions_are_the_real_ones():
    for name, spot in {
        "Chihuahuan Deserts": (31.0, -104.8), "High Plains": (33.58, -101.85), "Edwards Plateau": (30.5, -100.0),
        "Texas Blackland Prairies": (32.78, -96.8), "Western Gulf Coastal Plain": (29.3, -95.6), "South Central Plains": (31.34, -94.73),
    }.items():
        assert region(*spot) == chr(ord("A") + REGIONS.index(name)), name
    assert region(29.55, -94.85) == "W"  # Galveston Bay
    assert region(36.4, -97.0) == " "  # Oklahoma


def test_the_outline_is_closed_and_fine():
    outline = LAND["outline"]
    assert outline[0] == outline[-1]
    assert 400 < len(outline) < 1000
    assert MINIATURE_FILE.stat().st_size < 1_100_000


def test_a_value_between_pixels_is_blended():
    grid = np.array([[0.0, 10.0], [20.0, 30.0]])
    assert between(grid, np.array([0.5]), np.array([0.5]))[0] == 0  # a pixel's own spot is its middle
    assert between(grid, np.array([1.0]), np.array([1.0]))[0] == pytest.approx(15)


def test_the_flat_map_is_the_one_the_agency_uses():
    x, y = albers(np.array([23.0, 30.267]), np.array([-96.0, -97.743]))
    assert (x[0], y[0]) == pytest.approx((0, 0), abs=1e-6)
    # Austin is about 168 kilometers west of the map's middle line and 798 north of its start
    assert x[1] == pytest.approx(-168_000, rel=0.02) and y[1] == pytest.approx(798_000, rel=0.02)


def test_blanks_are_filled_from_the_closest_region():
    numbers = np.array([[1, 255, 255, 255, 2]])
    assert spread(numbers, 255, numbers == 255)[0].tolist() in ([1, 1, 1, 2, 2], [1, 1, 2, 2, 2])
    with pytest.raises(RuntimeError, match="empty"):
        spread(np.full((2, 2), 255), 255, np.ones((2, 2), dtype=bool))


def test_points_on_a_straight_line_are_left_out():
    square = [[0, 0], [1, 0.001], [2, 0], [2, 2], [0, 2], [0, 0]]
    assert thinned(square) == [[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]


def test_letters_hold_every_height():
    for meters in [0, 90, 91, 2667]:
        first, second = as_letters(meters)
        assert (ord(first) - 35) * 91 + ord(second) - 35 == meters
    assert as_letters(-3) == as_letters(0)


def test_a_failed_download_is_an_error_and_leaves_no_file(monkeypatch, tmp_path):
    class Refused:
        def raise_for_status(self):
            raise RuntimeError("404 Not Found")

    monkeypatch.setattr(download_miniature, "FOLDER", tmp_path)
    monkeypatch.setattr(download_miniature.requests, "get", lambda *_, **__: Refused())
    with pytest.raises(RuntimeError, match="404"):
        fetch("https://example.com/a.png", "a.png")
    assert not list(tmp_path.iterdir())
