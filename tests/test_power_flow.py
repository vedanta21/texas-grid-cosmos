"""Tests for power flow, on a grid of three points you can work out by hand.

    0 is a power plant that makes 300 MW, and 2 is a city that uses all of it. There are
    two ways to get there: straight across, or the long way around through 1.

        0 ----------- 2
         \\           /
          \\--- 1 ---/

They're skipped until power_flow.py has its function.
"""

import numpy as np
import pytest

from power_flow import line_flows

LINES = [(0, 2), (0, 1), (1, 2)]
EQUAL = [1.0, 1.0, 1.0]
PLANT_TO_CITY = [300.0, 0.0, -300.0]


@pytest.fixture(autouse=True)
def skip_until_written():
    try:
        line_flows([(0, 1)], [1.0], [1.0, -1.0])
    except NotImplementedError:
        pytest.skip("power_flow.py is still empty")
    except Exception:
        pass  # it's being written, so let the tests say what's wrong


def test_power_takes_both_ways_at_once():
    # The long way is two lines in a row, so it's twice as hard and carries half as much.
    assert line_flows(LINES, EQUAL, PLANT_TO_CITY) == pytest.approx([200, 100, 100])


def test_a_stronger_line_carries_more():
    # Straight across is now four times as easy as the long way.
    assert line_flows(LINES, [2.0, 1.0, 1.0], PLANT_TO_CITY) == pytest.approx([240, 60, 60])


def test_losing_a_line_moves_its_power_to_the_other_way():
    assert line_flows(LINES[1:], EQUAL[1:], PLANT_TO_CITY) == pytest.approx([300, 300])


def test_a_line_drawn_backwards_only_changes_its_sign():
    assert line_flows([(2, 0), (0, 1), (1, 2)], EQUAL, PLANT_TO_CITY) == pytest.approx([-200, 100, 100])


def test_a_second_city_changes_every_flow():
    # Point 1 takes 150 MW, and so does point 2. By symmetry the line between them is idle.
    assert line_flows(LINES, EQUAL, [300.0, -150.0, -150.0]) == pytest.approx([150, 150, 0], abs=1e-9)


def test_both_rules_hold_on_a_bigger_grid():
    # 40 points in a row, plus 40 lines between points picked at random.
    random = np.random.default_rng(1)
    lines = [(point, point + 1) for point in range(39)]
    while len(lines) < 79:
        start, end = random.integers(0, 40, size=2)
        if start != end:
            lines.append((int(start), int(end)))
    strengths = random.uniform(0.5, 20, size=79)
    injections = random.normal(0, 100, size=40)
    injections -= injections.mean()  # so they add up to 0
    flows = line_flows(lines, strengths, injections)

    # Nothing piles up: what a point puts in is what leaves it, minus what arrives.
    leaving = np.zeros(40)
    for (start, end), flow in zip(lines, flows):
        leaving[start] += flow
        leaving[end] -= flow
    assert leaving == pytest.approx(injections)

    # Walk along the row to find each point's angle. Every other line has to agree with them.
    angles = np.zeros(40)
    for point in range(39):
        angles[point + 1] = angles[point] - flows[point] / strengths[point]
    expected = [strength * (angles[start] - angles[end]) for (start, end), strength in zip(lines, strengths)]
    assert flows == pytest.approx(expected)
