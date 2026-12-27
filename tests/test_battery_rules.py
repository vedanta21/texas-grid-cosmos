"""The battery's sums, to the cent. tests/battery_cases.json was worked out apart from battery_rules.py."""

import json
import math
import random
import shutil
import subprocess
from fractions import Fraction
from pathlib import Path

import pytest

from battery_rules import FULL, divide, play, turn

CASES = json.loads((Path(__file__).parent / "battery_cases.json").read_text())


def as_dict(day):
    return {
        "profit": day.profit, "levels": day.levels, "money": day.money,
        "trades": [trade._asdict() for trade in day.trades],
        "leftover": day.leftover and day.leftover._asdict(),
    }


@pytest.mark.parametrize("case", CASES, ids=[case["name"] for case in CASES])
def test_every_case_to_the_cent(case):
    assert as_dict(play(case["moves"], case["prices"])) == {name: case[name] for name in ("profit", "levels", "money", "trades", "leftover")}


def test_there_are_enough_cases():
    assert len(CASES) >= 15
    assert {len(case["prices"]) for case in CASES} >= {92, 96, 100}


def test_dividing_rounds_a_half_up():
    for bottom in (1, 4, 17, 160):
        for top in range(-500, 501):
            assert divide(top, bottom) == math.floor(Fraction(top, bottom) + Fraction(1, 2))


def someday(seed):
    """Moves and prices made up to try the rules, with long runs of charging so the battery fills."""
    rng = random.Random(seed)
    moves = "".join(rng.choice(rng.choice(["CHS", "CCCH", "SSSH"])) for _ in range(100))
    return moves, [rng.randint(-25_000, 900_000) for _ in moves]


def test_trades_and_leftover_add_up_to_the_profit_and_the_battery_stays_in_bounds():
    for seed in range(300):
        day = play(*someday(seed))
        assert sum(trade.cents for trade in day.trades) + (day.leftover.cents if day.leftover else 0) == day.profit
        assert all(0 <= level <= FULL for level in day.levels)


def test_an_unknown_move_or_a_missing_price_is_refused():
    with pytest.raises(ValueError, match="isn't a move"):
        turn(0, "c", 100)
    with pytest.raises(ValueError, match="moves for"):
        play("HH", [1])


@pytest.mark.skipif(not shutil.which("node"), reason="needs node")
def test_the_browser_gets_the_same_on_hundreds_of_days():
    days = [someday(seed) for seed in range(500)]
    script = (
        "import { play } from './site/game/battery.js';"
        "let text = ''; for await (const part of process.stdin) text += part;"
        "process.stdout.write(JSON.stringify(JSON.parse(text).map(([moves, prices]) => play(moves, prices))));"
    )
    done = subprocess.run(
        ["node", "--input-type=module", "-e", script], input=json.dumps(days), capture_output=True, text=True,
        cwd=Path(__file__).parent.parent, check=True,
    )
    assert json.loads(done.stdout) == [as_dict(play(*day)) for day in days]
