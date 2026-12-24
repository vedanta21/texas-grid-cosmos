"""Tests for the bot, using made-up prices and weather for two zones."""

import numpy as np
import pandas as pd
import pytest

import bot
from bot import BOT_INPUTS, INPUT_GROUPS, squeeze, unsqueeze, walk_forward
from inputs import build_inputs, input_names
from places import CITIES, WIND_AREAS

ZONES = ["LZ_HOUSTON", "LZ_WEST"]


def make_history(last_day, days=230, seed=0):
    """Prices that rise with cold, fall with wind, and wobble at random."""
    random = np.random.default_rng(seed)
    end = pd.Timestamp(last_day, tz="US/Central") + pd.DateOffset(days=1)
    hours = pd.date_range(end - pd.DateOffset(days=days), end, freq="h", inclusive="left")

    weather = {}
    for place in [*(city for city, _, _ in CITIES.values()), *(area for area, _, _ in WIND_AREAS)]:
        temperature = 60 + 25 * np.sin(np.arange(len(hours)) / 500) + random.normal(0, 6, len(hours))
        weather[place] = pd.DataFrame({
            "Interval Start": hours, "Place": place, "Temperature": temperature,
            "Wind Speed": random.uniform(0, 30, len(hours)),
            "Sunshine": random.uniform(0, 900, len(hours)) * hours.hour.isin(range(8, 18)),
        })
    prices = []
    for zone in ZONES:
        local = weather[CITIES[zone][0]]
        price = 30 + (60 - local["Temperature"]).clip(lower=0) - 0.5 * local["Wind Speed"]
        prices.append(pd.DataFrame({
            "Interval Start": hours, "Location": zone, "Location Type": "Load Zone",
            "SPP": price + random.normal(0, 3, len(hours)),
        }))
    return pd.concat(prices, ignore_index=True), pd.concat(weather.values(), ignore_index=True)


def test_unsqueeze_undoes_squeeze():
    prices = np.array([-250.0, -5.0, 0.0, 20.0, 9000.0])
    assert unsqueeze(squeeze(prices)) == pytest.approx(prices)


def test_squeeze_matches_numbers_worked_out_by_hand():
    # arcsinh(x) = ln(x + sqrt(x^2 + 1)). At $20, x is 1, so that's ln(1 + 1.41421).
    assert squeeze(0) == 0
    assert squeeze(20) == pytest.approx(0.88137, abs=1e-5)
    # For big prices, multiplying by 10 adds about ln(10) = 2.303 every time.
    assert squeeze(50000) - squeeze(5000) == pytest.approx(2.303, abs=0.001)


def test_the_bot_only_uses_inputs_we_have_known_times_for():
    inputs, _ = build_inputs(*make_history("2025-08-20", days=20))
    assert set(BOT_INPUTS) <= set(input_names(inputs))
    assert len(set(BOT_INPUTS)) == len(BOT_INPUTS)


# A Monday, a Sunday, and the days after the spring and fall clock changes.
@pytest.mark.parametrize("target", ["2025-08-18", "2025-08-24", "2025-03-10", "2025-11-03"])
def test_changing_the_future_does_not_change_the_forecast(target):
    # At 10 AM the day before, the target day's prices and all later weather
    # forecasts don't exist yet. Replace them with nonsense. If the bot peeked at
    # any of it, in training or in forecasting, its answer would move.
    day = pd.Timestamp(target, tz="US/Central")
    prices, weather = make_history(pd.Timestamp(target) + pd.DateOffset(days=9))
    honest = walk_forward(build_inputs(prices, weather)[0], target, target)

    prices.loc[prices["Interval Start"] >= day, "SPP"] = 1e6
    later = weather["Interval Start"] >= day + pd.DateOffset(days=1)
    weather.loc[later, ["Temperature", "Wind Speed", "Sunshine"]] = -1e6
    peeking = walk_forward(build_inputs(prices, weather)[0], target, target)

    columns = ["Forecast", "Typical", *INPUT_GROUPS]
    pd.testing.assert_frame_equal(honest[columns], peeking[columns], check_exact=True)
    assert len(honest) == 2 * 24 - 2 * (target == "2025-03-10")  # 2 AM had no "yesterday"


def test_each_memory_ends_right_before_its_monday(monkeypatch):
    # Use the day number as the price, so the lessons say which days they're from.
    prices, weather = make_history("2025-08-24", days=780)
    clock = prices["Interval Start"].dt.tz_localize(None).dt.normalize()
    prices["SPP"] = (clock - pd.Timestamp("2025-01-01")).dt.days.astype(float)
    lessons = []
    real_train = bot.train
    monkeypatch.setattr(bot, "train", lambda i, p, *rest: lessons.append(p) or real_train(i, p, *rest))

    walk_forward(build_inputs(prices, weather)[0], "2025-08-14", "2025-08-19", squeezed=False)

    # Thursday, August 14 belongs to the week of Monday the 11th, which is day 222.
    # Tuesday the 19th belongs to the week of the 18th, which is day 229.
    assert {(days.min(), days.max()) for days in lessons} == {
        (monday - memory, monday - 1) for monday in (222, 229) for memory in (182, 365, 730)
    }


def test_the_forecast_is_the_average_of_the_three_memories():
    table, _ = build_inputs(*make_history("2025-08-24", days=780))
    ask = lambda memories: walk_forward(table, "2025-08-20", "2025-08-20", memories=memories)["Forecast"]
    # The average is taken in squeezed units, where the models work.
    alone = np.mean([squeeze(ask([days])) for days in bot.MEMORIES], axis=0)
    assert squeeze(ask(bot.MEMORIES)).to_numpy() == pytest.approx(alone)


def test_typical_price_plus_every_effect_is_the_forecast():
    table, _ = build_inputs(*make_history("2025-08-24"))
    forecasts = walk_forward(table, "2025-08-11", "2025-08-24")
    total = forecasts["Typical"] + forecasts[list(INPUT_GROUPS)].sum(axis=1)
    assert total.to_numpy() == pytest.approx(forecasts["Forecast"].to_numpy())


def test_it_learns_that_cold_raises_prices():
    # These made-up prices do rise with cold, so the bot should beat guessing
    # each hour's typical price by a lot.
    table, _ = build_inputs(*make_history("2025-08-24"))
    forecasts = walk_forward(table, "2025-08-11", "2025-08-24")
    miss = (forecasts["SPP"] - forecasts["Forecast"]).abs().mean()
    typical_miss = (forecasts["SPP"] - forecasts["Typical"]).abs().mean()
    assert miss < 0.6 * typical_miss


def test_an_hour_with_a_blank_input_gets_no_forecast():
    prices, weather = make_history("2025-08-24")
    noon = pd.Timestamp("2025-08-20 12:00", tz="US/Central")
    weather.loc[weather["Interval Start"] == noon, "Wind Speed"] = np.nan
    forecasts = walk_forward(build_inputs(prices, weather)[0], "2025-08-20", "2025-08-20")
    assert len(forecasts) == 2 * 23
    assert noon not in set(forecasts["Interval Start"])


def test_one_freezing_day_does_not_blow_up_the_forecast():
    # Degrees below freezing are 0 on every day but one. Dividing by their own
    # tiny spread once sent forecasts into the billions.
    prices, weather = make_history("2025-08-24")
    weather["Temperature"] = weather["Temperature"].clip(lower=40)
    clock = weather["Interval Start"].dt.strftime("%Y-%m-%d")
    weather.loc[clock == "2025-07-01", "Temperature"] = 31.5  # a touch below freezing, once
    weather.loc[clock == "2025-08-20", "Temperature"] = 5  # then bitter cold
    forecasts = walk_forward(build_inputs(prices, weather)[0], "2025-08-20", "2025-08-20")
    assert forecasts["Forecast"].abs().max() < 5000


def test_it_refuses_to_learn_from_too_little():
    table, _ = build_inputs(*make_history("2025-08-24", days=60))
    with pytest.raises(ValueError, match="to learn from"):
        walk_forward(table, "2025-08-20", "2025-08-20")
