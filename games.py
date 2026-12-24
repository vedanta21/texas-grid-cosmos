"""Make the clues and questions for the two games, from hidden past days.

Usage: .venv/bin/python games.py   (prints a few, and checks if the bot's odds hold)

The hidden days come from the bot's 12-month test. Everything a player is told
about a day was known before 10 AM the day before it, just like the bot's own
inputs. Each clue carries the time it became known, and a late one stops the run.
"""

from typing import NamedTuple

import numpy as np
import pandas as pd

from bot import CHOOSING_START, TEST_END, TEST_START, squeeze, unsqueeze, walk_forward
from inputs import build_inputs
from places import CITIES, ZONE_NAMES
from prices import TEXAS_TIME, load_prices, load_weather

WIND_COLUMNS = ["sweetwater_wind", "mccamey_wind", "panhandle_wind"]
PAST_DAYS = 90  # how many of its own past misses the bot learns its odds from
ONE_DAY = pd.Timedelta(days=1)


class Clue(NamedTuple):
    text: str
    known: pd.Timestamp | None  # when it became known, or None if it always was
    price: float | None = None  # an average price, so the game can mark it on a scale


class Days:
    """Prices, forecasts and weather with a row per day and a column per hour.

    Days without exactly 24 hours, all of them forecast, are left out. That skips
    the two clock changes, and the days after spring's that lack a 2 AM to look up.
    """

    def __init__(self, inputs, known_at, forecasts):
        table = inputs.assign(known=known_at["city_temperature"], wind=inputs[WIND_COLUMNS].mean(axis=1))
        table = table.merge(
            forecasts[["Interval Start", "Location", "Forecast"]], on=["Interval Start", "Location"], how="left"
        )
        table["day"] = table["Interval Start"].dt.tz_localize(None).dt.normalize()
        self.real = self.by_hour(table, "SPP")
        self.forecast = self.by_hour(table, "Forecast")
        self.temperature = self.by_hour(table, "city_temperature")
        self.wind = self.by_hour(table, "wind")
        self.weather_known = table.groupby("day")["known"].max()

    @staticmethod
    def by_hour(table, column):
        ordinary = table.groupby(["Location", "day"])[column].transform("size") == 24
        wide = table[ordinary].pivot(index=["Location", "day"], columns="hour", values=column)
        return {zone: rows.droplevel("Location").dropna() for zone, rows in wide.groupby("Location")}

    def playable(self, zone):
        """The test days with everything a game needs."""
        days = self.forecast[zone].index
        for table in (self.real, self.temperature, self.wind):
            days = days.intersection(table[zone].index)
        days = days[(days >= TEST_START) & (days <= TEST_END)]
        # The clues also look at the two days before and the same weekday last week.
        return [day for day in days if all(day - n * ONE_DAY in self.real[zone].index for n in (1, 2, 7))]


def past_days(days, zone, day):
    """The last 90 days before this one with both a forecast and real prices."""
    both = days.forecast[zone].index.intersection(days.real[zone].index)
    return both[(both >= day - PAST_DAYS * ONE_DAY) & (both < day)]


def deadline_of(day):
    return (day - ONE_DAY + pd.Timedelta(hours=10)).tz_localize(TEXAS_TIME)


def prices_known(day):
    """ERCOT posts a day's prices by about 1:30 PM the day before."""
    return (day - ONE_DAY + pd.Timedelta(hours=13, minutes=30)).tz_localize(TEXAS_TIME)


def check_clues(day, clues):
    """Stop with an error if any clue wasn't known by the day's deadline."""
    for clue in clues:
        if clue.known is not None and not clue.known <= deadline_of(day):
            raise ValueError(f"This clue for {day:%Y-%m-%d} came too late: {clue.text}")
    return clues


# Words

MINUS = "\u2212"  # a real minus sign, like the rest of the site uses
NO_BREAK = "\u00a0"  # a space that a line can't end at, so "7 AM" stays in one piece


def dollars(price):
    return f"{MINUS}${-price:,.2f}" if price < 0 else f"${price:,.2f}"


def round_dollars(price):
    return f"{MINUS}${-price:,.0f}" if price < 0 else f"${price:,.0f}"


def clock(hour):
    return {0: "midnight", 12: "noon"}.get(hour, f"{hour % 12}{NO_BREAK}{'AM' if hour < 12 else 'PM'}")


def season_clue(day):
    return Clue(f"It's a {day:%A} in {day:%B}.", known=None)


def temperature_clue(days, zone, day):
    today = days.temperature[zone].loc[day]
    text = f"The forecast for {CITIES[zone][0]} is a low of {today.min():.0f}°F and a high of {today.max():.0f}°F."
    return Clue(text, days.weather_known[day])


def change_clue(days, zone, day):
    table = days.temperature[zone]
    change = table.loc[day].mean() - table.loc[day - ONE_DAY].mean()
    if abs(change) < 1:
        text = "It should be about as warm as the day before."
    else:
        text = f"It should be {abs(change):.0f}°F {'warmer' if change > 0 else 'colder'} than the day before."
    return Clue(text, days.weather_known[day])


def wind_clue(days, zone, day):
    daily = days.wind[zone].mean(axis=1)
    earlier = daily[(daily.index < day) & (daily.index >= day - 30 * ONE_DAY)]
    calmer_days = (earlier < daily[day]).sum()
    if calmer_days >= len(earlier) / 2:
        words = f"windier than on {calmer_days} of the last {len(earlier)} days, and wind tends to lower prices"
    else:
        words = f"calmer than on {len(earlier) - calmer_days} of the last {len(earlier)} days, and calm tends to raise prices"
    return Clue(f"West Texas should be {words}.", days.weather_known[day])


def average_clue(days, zone, day, ago, words):
    earlier = day - ago * ONE_DAY
    average = days.real[zone].loc[earlier].mean()
    return Clue(f"{words}, the average price was {dollars(average)}.", prices_known(earlier), average)


def highest_clue(days, zone, day, ago=1, words="The day before"):
    earlier = days.real[zone].loc[day - ago * ONE_DAY]
    text = f"{words}, the priciest hour was {clock(earlier.idxmax())}, at {dollars(earlier.max())}."
    return Clue(text, prices_known(day - ago * ONE_DAY))


def lowest_clue(days, zone, day):
    earlier = days.real[zone].loc[day - ONE_DAY]
    text = f"The day before, the cheapest hour was {clock(earlier.idxmin())}, at {dollars(earlier.min())}."
    return Clue(text, prices_known(day - ONE_DAY))


def year_clue(days, zone, day):
    average = days.real[zone].loc[day - 365 * ONE_DAY : day - ONE_DAY].to_numpy().mean()
    text = f"Over the past year, the average price was {dollars(average)}."
    return Clue(text, prices_known(day - ONE_DAY), average)


# The Trading Floor


def trading_day(days, zone, day):
    """One hidden day to trade. Each contract pays the day's real average price."""
    real, forecast = days.real[zone], days.forecast[zone]
    past = past_days(days, zone, day)
    misses = (forecast.loc[past].mean(axis=1) - real.loc[past].mean(axis=1)).abs()
    polaris = forecast.loc[day].mean()
    clues = [
        season_clue(day),
        year_clue(days, zone, day),
        average_clue(days, zone, day, 7, "The same day a week earlier"),
        average_clue(days, zone, day, 2, "Two days before"),
        temperature_clue(days, zone, day),
        change_clue(days, zone, day),
        wind_clue(days, zone, day),
        average_clue(days, zone, day, 1, "The day before"),
        highest_clue(days, zone, day),
        # The bot's inputs were all known by the deadline, so its forecast was too.
        Clue(f"Polaris forecasts an average of {dollars(polaris)}.", days.weather_known[day], polaris),
    ]
    return {
        "day": f"{day:%Y-%m-%d}",
        "zone": zone,
        "real": round(real.loc[day].mean(), 2),
        "forecast": round(polaris, 2),
        "usual_miss": round(misses.mean(), 2),
        "public": round(real.loc[day - 7 * ONE_DAY : day - ONE_DAY].to_numpy().mean(), 2),
        "clues": [
            {"text": clue.text, "price": None if clue.price is None else round(clue.price, 2)}
            for clue in check_clues(day, clues)
        ],
    }


# The Prediction Market


# What a question can be about: one number from each day's prices, or all 24 of them.


def highest(prices):
    return prices.max(axis=1)


def lowest(prices):
    return prices.min(axis=1)


def average(prices):
    return prices.mean(axis=1)


def every_hour(prices):
    return prices


def possibilities(days, zone, day, pick):
    """What the day could turn out like, judging by the bot's own past misses.

    pick says what the question is about, such as highest. See how far off the bot was
    about that on each of the last 90 days, then add each of those misses to what it
    forecasts for this day. Every past day gives one possible answer. Misses are measured
    on squeezed prices, so an expensive day gets bigger ones.

    Picking comes first for a reason. Adding a past day's 24 misses to this day, and then
    taking the highest price, says yes too often. When the two days peak at different
    hours, it adds a peak that wouldn't be there.
    """
    real, forecast = pick(days.real[zone]), pick(days.forecast[zone])
    past = past_days(days, zone, day)
    misses = squeeze(real.loc[past]) - squeeze(forecast.loc[past])
    return unsqueeze(misses + squeeze(forecast.loc[day]))


def chance_of(happened):
    """The share of possible days with a yes. Adding one yes and one no to the
    count means the bot is never completely certain."""
    return round((happened.sum() + 1) / (len(happened) + 2), 3)


def friendly(price):
    """Round to a number that's easy to say: to $5 from $20 up, or else to $1."""
    return float(5 * round(price / 5) if price >= 20 else round(price))


def recent(days, zone, day, count=30):
    return days.real[zone].loc[day - count * ONE_DAY : day - ONE_DAY]


def ask(days, zone, day, kind, random):
    """Return the question, what it's about, its yes-or-no test, the clues and the result."""
    name, real = f"the {ZONE_NAMES[zone]} zone", days.real[zone].loc[day]
    weather = temperature_clue(days, zone, day)

    if kind == "high":
        mark = friendly(recent(days, zone, day).max(axis=1).median())
        return (
            f"Will any hour in {name} cost more than {round_dollars(mark)}?",
            highest,
            lambda price: price > mark,
            [highest_clue(days, zone, day), weather, wind_clue(days, zone, day)],
            f"The priciest hour was {clock(real.idxmax())}, at {dollars(real.max())}.",
        )
    if kind == "low":
        mark = friendly(recent(days, zone, day).min(axis=1).median())
        return (
            f"Will any hour in {name} cost less than {round_dollars(mark)}?",
            lowest,
            lambda price: price < mark,
            [lowest_clue(days, zone, day), wind_clue(days, zone, day), weather],
            f"The cheapest hour was {clock(real.idxmin())}, at {dollars(real.min())}.",
        )
    if kind == "average":
        before = days.real[zone].loc[day - ONE_DAY].mean()
        return (
            f"Will the average price in {name} beat the day before's {dollars(before)}?",
            average,
            lambda price: price > before,
            [change_clue(days, zone, day), wind_clue(days, zone, day), season_clue(day)],
            f"The average was {dollars(real.mean())}.",
        )
    if kind == "hour":
        hour = int(random.choice([7, 14, 18, 20]))
        mark = friendly(recent(days, zone, day)[hour].median())
        before = days.real[zone].loc[day - ONE_DAY, hour]
        return (
            f"Will power in {name} cost more than {round_dollars(mark)} at {clock(hour)}?",
            lambda prices: prices[hour],
            lambda price: price > mark,
            [
                Clue(f"The day before, it cost {dollars(before)} at {clock(hour)}.", prices_known(day - ONE_DAY)),
                weather,
                wind_clue(days, zone, day),
            ],
            f"At {clock(hour)} it cost {dollars(real[hour])}.",
        )
    if kind == "evening":
        return (
            f"Will the priciest hour in {name} be {clock(17)} or later?",
            every_hour,
            lambda prices: prices.idxmax(axis=1) >= 17,
            [highest_clue(days, zone, day), season_clue(day), weather],
            f"The priciest hour was {clock(real.idxmax())}, at {dollars(real.max())}.",
        )
    raise ValueError(f"No such kind of question: {kind}")


KINDS = ["high", "low", "average", "hour", "evening"]


def question(days, zone, day, kind, random):
    text, pick, test, clues, result = ask(days, zone, day, kind, random)
    return {
        "day": f"{day:%Y-%m-%d}",
        "zone": zone,
        "question": text,
        "clues": [clue.text for clue in check_clues(day, clues)],
        "chance": chance_of(test(possibilities(days, zone, day, pick))),
        "answer": bool(test(pick(days.real[zone].loc[[day]])).iloc[0]),
        "result": result,
    }


def make_games(inputs, known_at, forecasts, seed=2026):
    """One trading day and one question for each test day, in a random zone each."""
    days = Days(inputs, known_at, forecasts)
    random = np.random.default_rng(seed)
    zones = list(ZONE_NAMES)
    playable = {zone: set(days.playable(zone)) for zone in zones}
    trading, questions = [], []
    for day in sorted(set.intersection(*playable.values())):
        trading.append(trading_day(days, str(random.choice(zones)), day))
        questions.append(question(days, str(random.choice(zones)), day, str(random.choice(KINDS)), random))
    return trading, questions


def show_odds(questions):
    """Print how good the bot's odds were, and how often each size of chance came true."""
    table = pd.DataFrame(questions)
    chance, answer = table["chance"], table["answer"]
    # The Brier score is the average of (chance - what happened) squared.
    print(f"Brier score: {((chance - answer) ** 2).mean():.3f}. Always saying 50% scores 0.250, and lower is better.")
    sure = chance.where(chance >= 0.5, 1 - chance).mean()
    print(f"It was {sure:.1%} sure on average, and right {((chance >= 0.5) == answer).mean():.1%} of the time.")
    print("When it says a chance is in this range, how often is the answer yes?")
    group = pd.cut(chance, [0, 0.2, 0.4, 0.6, 0.8, 1])
    print(answer.groupby(group, observed=True).agg(["size", "mean"]).round(2).to_string())


def main():
    inputs, known_at = build_inputs(load_prices(), load_weather())
    forecasts = walk_forward(inputs, CHOOSING_START, TEST_END)
    trading, questions = make_games(inputs, known_at, forecasts)

    print(f"{len(trading)} trading days. For example:")
    for name, value in trading[20].items():
        print(f"  {name}: {value}")

    print(f"\n{len(questions)} questions. For example:")
    for name, value in questions[20].items():
        print(f"  {name}: {value}")
    print("\nThe bot's odds in the game")
    show_odds(questions)

    # One question a day leaves a lot to luck, so also ask every kind for every zone and day.
    days, random = Days(inputs, known_at, forecasts), np.random.default_rng(2026)
    everything = [
        question(days, zone, day, kind, random) for zone in ZONE_NAMES for day in days.playable(zone) for kind in KINDS
    ]
    print(f"\nThe bot's odds on all {len(everything):,} questions it could have been asked")
    show_odds(everything)


if __name__ == "__main__":
    main()
