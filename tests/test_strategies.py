"""The rivals and the starter. tests/storm_day.json is a real day: May 6, 2025, in Austin."""

import copy
import itertools
import json
import random
from pathlib import Path

import pytest

import my_strategy
from battery_rules import FULL, play, turn
from known import PastDay, known_at
from strategies import best_plan, plan_many, rival_moves, run_strategy, same_moves, same_plan, starter

DAY = json.loads((Path(__file__).parent / "storm_day.json").read_text())


def made_up_day(seed, hours=24):
    rng = random.Random(seed)
    power = lambda: {name: [rng.randint(0, 80_000) for _ in range(hours)] for name in ("demand", "wind", "solar")}
    day = {
        "zone": "LZ_WEST", "prices": [rng.randint(-3000, 60_000) for _ in range(4 * hours)],
        "auction": [rng.randint(-500, 30_000) for _ in range(hours)], "polaris": [rng.randint(0, 30_000) for _ in range(hours)],
        "grid": power(), "expected": power(),
    }
    if hours != 24:
        day["clock"] = [0, 1, *range(3, 24)] if hours == 23 else [0, 1, 1, *range(2, 24)]
    return day


# --- The most a day could earn ---


def test_no_other_plan_earns_more_on_short_days():
    for seed in range(8):
        rng = random.Random(seed)
        prices = [rng.randint(-2000, 9000) for _ in range(8)]
        most = max(play(moves, prices).profit for moves in itertools.product("CHS", repeat=8))
        assert play(best_plan(prices), prices).profit == most


def most_by_the_rules(prices):
    """The same sum as best_plan's, one level and move at a time."""
    rest = [0] * (FULL + 1)
    for price in reversed(prices):
        now = []
        for level in range(FULL + 1):
            results = [turn(level, move, price) for move in "HCS"]
            now.append(max(cents + rest[after] for after, cents in results))
        rest = now
    return rest[0]


@pytest.mark.parametrize("seed", range(3))
def test_the_fast_sum_agrees_with_the_rules_on_whole_days(seed):
    prices = made_up_day(seed)["prices"]
    assert play(best_plan(prices), prices).profit == most_by_the_rules(prices)


def test_holding_wins_a_tie():
    assert best_plan([0] * 96) == "H" * 96
    # Buying at 85 and selling at 100 gets back exactly what it cost, so it isn't worth a move.
    assert best_plan([8500, 10_000]) == "HH"


def test_many_days_at_once_come_out_like_one_at_a_time():
    days = [made_up_day(seed)["prices"] for seed in range(5)]
    assert plan_many(days) == [best_plan(prices) for prices in days]


# --- The rivals ---


def test_the_rivals_on_a_real_day():
    moves = rival_moves([DAY], {"LZ_AEN": "H" * 96})[0]
    for name in ("polaris", "auction", "best"):
        assert moves[name] == DAY["moves"][name]
        assert play(moves[name], DAY["prices"]).profit == DAY["profits"][name]
    assert moves["same"] == "H" * 96


def test_the_same_hours_every_day_even_when_the_clocks_change():
    plan = same_plan([1000] * 3 + [500] * 3 + [1000] * 12 + [9000] * 6)
    assert same_moves(plan, made_up_day(0)) == plan
    spring = same_moves(plan, made_up_day(0, hours=23))
    assert spring == plan[:8] + plan[12:]
    fall = same_moves(plan, made_up_day(0, hours=25))
    assert fall == plan[:8] + plan[4:8] + plan[8:]


def test_days_of_different_lengths_can_be_planned_together():
    days = [made_up_day(1), made_up_day(2, hours=23), made_up_day(3, hours=25)]
    moves = rival_moves(days, {"LZ_WEST": "H" * 96})
    for day, made in zip(days, moves):
        assert made["best"] == best_plan(day["prices"])
        assert all(len(string) == len(day["prices"]) for string in made.values())


# --- Playing a strategy ---


def test_a_strategy_is_asked_once_a_turn_with_what_is_known_then():
    seen = []
    past = [PastDay([1] * 96, [1] * 24)]

    def decide(known):
        seen.append(known)
        return "charge" if known.turn < 2 else "sell" if known.turn == 5 else "hold"

    assert run_strategy(decide, DAY, past) == "CCHHHS" + "H" * 90
    assert [known.turn for known in seen] == list(range(96))
    assert [known.level for known in seen[:7]] == [0, 17, 34, 34, 34, 34, 14]
    assert seen[50] == known_at(DAY, 50, level=14, past=past)


@pytest.mark.parametrize("answer", ["buy", "Charge", None, ["sell"]])
def test_any_other_answer_is_an_error_that_names_the_turn(answer):
    with pytest.raises(ValueError, match="At turn 3 "):
        run_strategy(lambda known: answer if known.turn == 3 else "hold", DAY)


def test_your_own_strategy_starts_by_holding():
    assert run_strategy(my_strategy.decide, DAY) == "H" * 96


# --- The starter ---


def with_another_future(day, t):
    """Change everything that isn't known at turn t."""
    other = copy.deepcopy(day)
    other["prices"] = [price if i < t else -price + 7777 for i, price in enumerate(other["prices"])]
    for name, values in other["grid"].items():
        other["grid"][name] = [value if i < t // 4 else value + 999 for i, value in enumerate(values)]
    other |= {"day": "1999-01-01", "moves": {}, "profits": {}, "reason": "something else"}
    return other


@pytest.mark.parametrize("day", [DAY, made_up_day(4), made_up_day(5, hours=23), made_up_day(6, hours=25)], ids=["May 6", "made up", "92 turns", "100 turns"])
def test_a_later_value_never_changes_what_the_starter_already_chose(day):
    moves = run_strategy(starter, day)
    for t in range(len(day["prices"])):
        # The choice at turn t comes before that turn's price, so it must not move either.
        assert run_strategy(starter, with_another_future(day, t))[: t + 1] == moves[: t + 1], f"turn {t}"


def test_the_starter_leaves_nothing_in_the_battery():
    for seed in range(60):
        day = made_up_day(seed, hours=(23, 24, 25)[seed % 3])
        day["prices"] = [100] * len(day["prices"])  # never dear enough, so only the last turns can sell
        day["auction"] = [rng_price + 1000 for rng_price in day["auction"]]
        result = play(run_strategy(starter, day), day["prices"])
        assert result.leftover is None and max(result.levels) == FULL


def test_the_starter_charges_in_the_cheapest_stretch_before_the_evening():
    auction = [5000] * 24
    auction[9:12] = [100, 100, 100]
    auction[20:23] = [1, 1, 1]  # cheaper still, but too late to sell afterward
    day = made_up_day(1) | {"auction": auction, "prices": [100] * 96}
    moves = run_strategy(starter, day)
    assert [t for t, move in enumerate(moves) if move == "C"] == list(range(36, 46))
