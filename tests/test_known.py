"""A strategy never sees what comes later. tests/storm_day.json is a real day: May 6, 2025, in Austin."""

import copy
import json
from pathlib import Path

import pytest

from known import known_at, left_over

DAY = json.loads((Path(__file__).parent / "storm_day.json").read_text())


def with_another_future(turn):
    other = copy.deepcopy(DAY)
    other["prices"] = [price if i < turn else price + 777 for i, price in enumerate(other["prices"])]
    for name in ("demand", "wind", "solar"):
        other["grid"][name] = [value if i < turn // 4 else value + 999 for i, value in enumerate(other["grid"][name])]
    other |= {"day": "1999-01-01", "moves": {}, "profits": {}, "reason": "something else"}
    return other


def test_another_future_looks_the_same_at_every_turn():
    for turn in range(96):
        assert known_at(with_another_future(turn), turn) == known_at(DAY, turn)


def test_the_price_being_decided_is_not_there():
    known = known_at(DAY, 43, level=17)
    assert len(known.prices) == 43 and len(known.left) == 10 and known.clock == 10 and known.level == 17
    assert len(known.expected_left) == len(known.auction) == len(known.polaris) == 24
    assert known.left == left_over(DAY["grid"])[:10]


def test_there_is_nothing_to_decide_after_the_last_turn():
    for turn in (-1, 96):
        with pytest.raises(ValueError, match="no turn"):
            known_at(DAY, turn)


def test_a_strategy_cannot_change_the_day():
    known = known_at(DAY, 10)
    known.prices[0] = known.auction[0] = -1
    assert DAY["prices"][0] != -1 and DAY["auction"][0] != -1
