"""The Desk's price: what a day's real-time prices will average, as far as anyone can tell by now.

Usage: .venv/bin/python desk_price.py   (shows what simple habits would earn on it)

On the Desk, a contract pays one zone's average real-time price for the day. A day has 96 of
those prices, one every 15 minutes (92 or 100 when the clocks change). At any moment some are
known. The simple price adds up those, and the auction's price for each one still to come:

    simple price = (real prices so far + the auction's prices for the rest) / 96

That isn't fair to trade, for two reasons. When power turns out dearer than the auction said, it
usually stays dearer for a while. So the simple price keeps moving the same way, and following it
is free money. It also ends lower than it began on most days, which helps anyone who sells. So the
fair price adds what earlier days teach about the hours still to come, in two steps:

  1. How far has power been from the auction's price just now, in the last half hour and in the
     last 6 hours? Ridge regression learned from the past year what usually follows. It has one
     small model for each number of hours left in the day, trained again every Monday.
  2. Over the last 60 days, did the rest of the day still come out dearer or cheaper than step 1
     said at this time of day? Add that average miss. Without it, the price would drift the same
     way at the same hour every day, and a clock would be enough to earn money.

What's known, and when:
  the auction's prices      about 1:30 PM the day before
  each real-time price      when its 15 minutes end
  what earlier days teach   from whole days before this one, so by midnight
"""

import numpy as np
import pandas as pd

from bot import CHOOSING_START, TEST_START
from prices import TEXAS_TIME, load_prices, load_quarters
from ridge import fit, predict
from simple_guess import load_zones_only

ONE_DAY = pd.Timedelta(days=1)

# The practice year. The Desk never uses the year after it, which stays sealed.
FIRST_DAY = pd.Timestamp(CHOOSING_START)
LAST_DAY = pd.Timestamp(TEST_START) - ONE_DAY

# Chosen on 2024 and the practice year.
MEMORY = 365  # days to learn from
FEWEST_DAYS = 60  # don't trust a model that learned from less than this
PENALTY = 120
WILDEST = 4  # a surprise of more than 4 times the usual price counts as 4, so one storm can't decide everything
RECENT = 60  # days that the average miss comes from
FEWEST_RECENT = 20

SMALLEST_SIZE = 10  # dollars. Near $0, a surprise is measured as if the usual price were this.
CLUES = ["Newest", "Half Hour", "Six Hours"]
HALF_HOUR, SIX_HOURS = 2, 24  # in quarters of an hour

# The Desk opens at 6 AM. 18 hours are left then, even on the days when the clocks change.
AT_OPEN = 18 * 4

# What a trade costs: half the gap between buyers and sellers, and a fee of twice that. Nobody
# in the crowd trades further from the fair price than the fee (site/desk/crowd.js), so waiting
# for them never earns more than it costs. A contract held to midnight pays the fee once more,
# but there's no gap then.
HALF_GAP = 0.003  # of the day's usual price
TICK = 0.05  # dollars. Prices move in steps of this size, so half the gap is at least one.


# --- One row for each zone and quarter of an hour ---


def load_rows():
    """The rows for 2024 and the practice year. The sealed year is dropped before anything else happens."""
    prices, quarters = load_prices(), load_quarters()
    end = pd.Timestamp(TEST_START, tz=TEXAS_TIME)
    return quarter_rows(prices[prices["Interval Start"] < end], quarters[quarters["Interval Start"] < end])


def quarter_rows(prices, quarters):
    """Everything known at the start of each 15 minutes, and two columns that aren't: Rest and Settle."""
    quarters = quarters[quarters["Location"].isin(prices["Location"].unique())]
    utc = quarters["Interval Start"].dt.tz_convert("UTC")
    auction = load_zones_only(prices)[["Interval Start", "Location", "SPP"]].rename(columns={"Interval Start": "Hour", "SPP": "Auction"})
    rows = quarters.assign(Hour=utc.dt.floor("h").dt.tz_convert(TEXAS_TIME), Day=quarters["Interval Start"].dt.tz_localize(None).dt.normalize())
    rows = rows.merge(auction, on=["Hour", "Location"], how="left").drop(columns="Hour")
    rows = only_whole_days(rows).sort_values(["Location", "Interval Start"], ignore_index=True)

    day = rows.groupby(["Location", "Day"])
    rows["Quarters"] = day["Auction"].transform("size")
    rows["Left"] = rows["Quarters"] - day.cumcount()  # counting the one that starts now
    rows["Known"] = day["Real Time"].cumsum() - rows["Real Time"]
    rows["To Come"] = day["Auction"].transform("sum") - day["Auction"].cumsum() + rows["Auction"]
    rows["Simple"] = (rows["Known"] + rows["To Come"]) / rows["Quarters"]
    rows["Size"] = day["Auction"].transform("mean").clip(lower=SMALLEST_SIZE)

    # The surprises so far. shift(1) leaves out the quarter that has only just begun.
    surprise = np.arcsinh((rows["Real Time"] - rows["Auction"]) / rows["Size"]).groupby(rows["Location"])
    rows["Newest"] = surprise.shift(1)
    for name, half_life in {"Half Hour": HALF_HOUR, "Six Hours": SIX_HOURS}.items():
        # An average that fades: a surprise counts half as much after each half-life.
        rows[name] = surprise.transform(lambda past: past.ewm(halflife=half_life, adjust=False).mean().shift(1))

    # The answers. Only days that are over may teach with them.
    rows["Settle"] = day["Real Time"].transform("mean")
    rows["Rest"] = (rows["Settle"] - rows["Simple"]) / share_to_come(rows)
    return rows


def only_whole_days(rows):
    """Leave out a zone's day if any of its prices is missing. Nothing is ever filled in."""
    day = rows.groupby(["Location", "Day"])
    whole = day["Real Time"].transform("count") == rows["Day"].map(quarters_in)
    return rows[whole & (day["Auction"].transform("count") == day["Auction"].transform("size"))]


def quarters_in(day):
    """96, or 92 when the clocks go forward and 100 when they go back."""
    start, end = (moment.tz_localize(TEXAS_TIME) for moment in (day, day + ONE_DAY))
    return round((end - start) / pd.Timedelta(minutes=15))


def share_to_come(rows):
    """How far the day's average moves if every price still to come is dearer by the day's usual price."""
    return rows["Left"] / rows["Quarters"] * rows["Size"]


# --- The fair price ---


def add_fair_price(rows, first=None, last=LAST_DAY):
    """Add a Fair column, from the first day with enough days before it (or from `first`) to `last`.

    Every price uses only what was known at its moment, and days that were already over.
    """
    first = first or rows["Day"].min() + FEWEST_DAYS * ONE_DAY
    expected = pd.Series(np.nan, index=rows.index)
    hours_left = ((rows["Left"] - 1) // 4).clip(upper=23)
    for monday in pd.date_range(first - first.weekday() * ONE_DAY, last, freq="7D"):
        week = rows["Day"].between(max(monday, first), min(monday + 6 * ONE_DAY, last))
        past = rows["Day"].between(monday - MEMORY * ONE_DAY, monday - ONE_DAY)
        for hour in range(24):
            lesson, now = rows[past & (hours_left == hour)], rows[week & (hours_left == hour)]
            lesson = lesson.dropna(subset=CLUES)
            intercept, weights = fit(lesson[CLUES].to_numpy(), lesson["Rest"].clip(-WILDEST, WILDEST).to_numpy(), PENALTY)
            expected[now.index] = predict(now[CLUES].to_numpy(), intercept, weights)

    learned = rows["Simple"] + expected * share_to_come(rows)
    return rows.assign(Fair=learned + recent_miss(rows, learned) * share_to_come(rows))


def recent_miss(rows, learned):
    """How much dearer the rest of the day came out than `learned` said at this time of day, on average over the last 60 days."""
    left = rows["Left"].clip(upper=96)  # the extra hour of a 25-hour day counts as the start of a usual one
    miss = (rows["Settle"] - learned) / share_to_come(rows)
    by_day = miss.groupby([rows["Day"], left]).mean().unstack().asfreq("D")
    before = by_day.shift(1).rolling(RECENT, min_periods=FEWEST_RECENT).mean().stack()  # shift(1): never the day itself
    return pd.Series(before.reindex(pd.MultiIndex.from_arrays([rows["Day"], left])).to_numpy(), index=rows.index)


# --- What simple habits earn ---


def half_gap(size):
    return np.maximum(HALF_GAP * size, TICK)


def fee(size):
    return 2 * half_gap(size)


def cost_of_one(rows):
    """What it costs to buy or sell one contract, in dollars per MWh. Half a step is lost to rounding."""
    return half_gap(rows["Size"]) + TICK / 2 + fee(rows["Size"])


def habit_results(rows, column):
    """For each habit: the average result a day of trading one contract from 6 AM, with and without costs.

    A contract is 100 MWh, so $1 per MWh is $100 a contract.
    """
    rows = rows[rows["Left"] <= AT_OPEN].sort_values(["Location", "Day", "Left"], ascending=[True, True, False])
    day = rows.groupby(["Location", "Day"])
    price = rows[column]
    gain = day[column].shift(-1).fillna(rows["Settle"]) - price  # what a contract bought now makes by the next price
    opening = day[column].transform("first")

    def last_move(quarters):
        """Up is 1 and down is -1, looked at once every so many quarters and held in between."""
        looks = rows["Left"] % quarters == 0
        moved = np.sign(price - day[column].shift(quarters)).where(looks)
        return moved.where(moved != 0).groupby([rows["Location"], rows["Day"]]).ffill().fillna(0)

    def day_so_far(hour):
        looks = rows["Left"] == (24 - hour) * 4
        return np.sign(price - opening).where(looks).groupby([rows["Location"], rows["Day"]]).ffill().fillna(0)

    habits = {
        "always buy": pd.Series(1.0, index=rows.index),
        "follow every 15 minutes": last_move(1),
        "follow every hour": last_move(4),
        "follow every 4 hours": last_move(16),
        "follow the day at noon": day_so_far(12),
        "follow the day at 6 PM": day_so_far(18),
    }
    results = {}
    for name, held in habits.items():
        before = held.groupby([rows["Location"], rows["Day"]]).shift(1).fillna(0)
        gross, paid = held * gain, (held - before).abs() * cost_of_one(rows)
        paid += held.abs().where(rows["Left"] == 1, 0) * fee(rows["Size"])  # what's left at midnight
        for side, label in ((1, name), (-1, opposite(name))):
            by_day = pd.DataFrame({"before costs": side * gross, "after costs": side * gross - paid}).groupby([rows["Location"], rows["Day"]]).sum() * 100
            days = by_day.groupby("Day").mean()
            results[label] = {**days.mean(), "luck": 2 * days["after costs"].std() / np.sqrt(len(days)), "worst day": by_day["after costs"].min()}
    return pd.DataFrame(results).T


def opposite(habit):
    return "always short" if habit == "always buy" else habit.replace("follow", "fade")


def clock_results(rows, column):
    """The same for habits that only need a clock: own a contract from one hour to a later one every day, or be short."""
    hours = rows[(rows["Left"] <= AT_OPEN) & (rows["Left"] % 4 == 0)].assign(Hour=lambda table: 24 - table["Left"] // 4)
    zones = hours.groupby(["Day", "Location"])
    prices = hours.pivot(index=["Day", "Location"], columns="Hour", values=column)
    prices[24] = zones["Settle"].first()
    costs = zones[["Size"]].first()
    results = {}
    for start in range(6, 24):
        for end in range(start + 1, 25):
            paid = cost_of_one(costs) + (fee(costs["Size"]) if end == 24 else cost_of_one(costs))
            for side, name in ((1, "buy"), (-1, "short")):
                days = 100 * (side * (prices[end] - prices[start]) - paid).groupby("Day").mean()
                results[f"{name} from {start}:00 to {end}:00"] = {"after costs": days.mean(), "luck": 2 * days.std() / np.sqrt(len(days))}
    return pd.DataFrame(results).T


def main():
    rows = add_fair_price(load_rows())
    practice = rows[rows["Day"].between(FIRST_DAY, LAST_DAY)]
    opening = practice[practice["Left"] == AT_OPEN]
    print(f"The practice year: {practice['Day'].nunique()} days, in {practice['Location'].nunique()} zones. Results are dollars a day for one contract of 100 MWh.")
    for column, title in {"Simple": "The simple price", "Fair": "The fair price"}.items():
        moves = practice.groupby(["Location", "Day"])[column].diff()
        again = np.sign(moves).eq(np.sign(moves.groupby([practice["Location"], practice["Day"]]).shift(1)))[moves.notna()].mean()
        print(f"\n{title}. It ends lower than at 6 AM on {(opening['Settle'] < opening[column]).mean():.0%} of days. A move goes the same way as the one before {again:.0%} of the time.")
        print(habit_results(practice, column).to_string(float_format="{:+,.0f}".format))
        clock = clock_results(practice, column)
        print(f"Of {len(clock)} habits that only need a clock, {(clock['after costs'] > clock['luck']).sum()} earn more than luck explains.")
        print(clock.sort_values("after costs", ascending=False).head(3).to_string(float_format="{:+,.0f}".format))


if __name__ == "__main__":
    main()
