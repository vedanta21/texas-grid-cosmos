"""The Desk's price: what a day's real-time prices will average, as far as anyone can tell by now.

Usage: .venv/bin/python desk_price.py   (shows what simple habits would earn on it)

On the Desk, a contract pays one zone's average real-time price for the day. A day has 96 of
those prices, one every 15 minutes (92 or 100 when the clocks change). At any moment some are
known. The simple price adds up those, and the auction's price for each one still to come:

    simple price = (real prices so far + the auction's prices for the rest) / 96

That isn't fair to trade, for two reasons. When power turns out dearer than the auction said, it
usually stays dearer for a while. So the simple price keeps moving the same way, and following it
is free money. It also ends lower than it began on most days, which helps anyone who sells. So the
fair price adds what earlier days teach about the hours still to come, in three steps:

  1. How far has power been from the auction's price just now, in the last half hour and in the
     last 6 hours, and how far does a spike stick out? Ridge regression learned from the past year
     what usually follows. It has one small model for each number of hours left in the day, trained
     again every Monday. Each of those four surprises counts three times: by itself, times how much
     dearer the auction expects the next 4 hours to be, and times how dear the whole day is. That's
     because a surprise grows as the evening gets expensive and shrinks after it. And at most
     hours, a spike lasts longer on a dear day than on a cheap one.
  2. Over the last 60 days, did the rest of the day still come out dearer or cheaper than step 1
     said at this time of day? Add that average miss. Without it, the price would drift the same
     way at the same hour every day, and a clock would be enough to earn money.
  3. After a move, a little more of the same still followed within the hour, and part of a big jump
     came back. Ridge regression learns from the past year how much, and it's added at once.
     Without it, anyone patient enough to wait for a good price could follow a move, or bet
     against a jump, and earn free money.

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

# The practice year. The Desk never uses the year after it, because Polaris is graded on that one.
FIRST_DAY = pd.Timestamp(CHOOSING_START)
LAST_DAY = pd.Timestamp(TEST_START) - ONE_DAY

# Chosen on 2024 and the practice year.
MEMORY = 365  # days to learn from
FEWEST_DAYS = 60  # don't trust a model that learned from less than this
PENALTY = 60
WILDEST = 4  # a surprise of more than 4 times the usual price counts as 4, so one storm can't decide everything
RECENT = 60  # days that the average miss comes from, and that a dear day is compared with
FEWEST_RECENT = 20  # those two and step 3 need at least this many
BIG_MOVE = 0.03  # of the day's usual price. What the last 15 minutes moved beyond this counts apart, because part of a jump comes back

SMALLEST_SIZE = 10  # dollars. Near $0, a surprise is measured as if the usual price were this.
SPIKE = 2  # a surprise of more than 2 times the usual price is a spike
HALF_HOUR, FOUR_HOURS, SIX_HOURS = 2, 16, 24  # in quarters of an hour
SURPRISES = ["Newest", "Half Hour", "Six Hours", "Spike"]
CLUES = SURPRISES + [f"{name} x {known}" for known in ["Ahead", "Dear"] for name in SURPRISES]

# The Desk opens at 6 AM. 18 hours are left then, even on the days when the clocks change.
AT_OPEN = 18 * 4

# What a trade costs: half the gap between buyers and sellers, and a fee of twice that. Nobody
# in the crowd trades further from the fair price than the fee (site/desk/crowd.js), so waiting
# for them never earns more than it costs. A contract held to midnight pays the fee once more,
# but there's no gap then.
HALF_GAP = 0.003  # of the day's usual price
TICK = 0.05  # dollars. Prices move in steps of this size, so half the gap is at least one.
STOP_SLIP = 0.032  # of the day's usual price: how far past its own price a stop trades (stop_slip() measures it)


# --- One row for each zone and quarter of an hour ---


def load_rows():
    """The rows for 2024 and the practice year. The year after it is dropped before anything else happens."""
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

    # The surprises so far, in usual prices. shift(1) leaves out the quarter that has only just begun.
    far = (rows["Real Time"] - rows["Auction"]) / rows["Size"]
    surprise = np.arcsinh(far).groupby(rows["Location"])  # squeezed, so a spike can't drown out the rest
    rows["Newest"] = surprise.shift(1)
    for name, half_life in {"Half Hour": HALF_HOUR, "Six Hours": SIX_HOURS}.items():
        # An average that fades: a surprise counts half as much after each half-life.
        rows[name] = surprise.transform(lambda past: past.ewm(halflife=half_life, adjust=False).mean().shift(1))
    # How far a spike sticks out, not squeezed. Dividing by 4 makes it about as big as the other clues.
    rows["Spike"] = ((far - far.clip(-SPIKE, SPIKE)) / 4).groupby(rows["Location"]).shift(1)
    for known, what in {"Ahead": dearer_ahead(rows), "Dear": dear_day(rows)}.items():
        for name in SURPRISES:
            rows[f"{name} x {known}"] = rows[name] * what

    # The answers. Only days that are over may teach with them.
    rows["Settle"] = day["Real Time"].transform("mean")
    rows["Rest"] = (rows["Settle"] - rows["Simple"]) / share_to_come(rows)
    return rows


def dearer_ahead(rows):
    """How much dearer the auction expects the next 4 hours to be than the 15 minutes just over, in usual prices. At most 1 either way."""
    by_day = [rows["Location"], rows["Day"]]
    day = rows["Auction"].groupby(by_day)
    so_far = day.cumsum() - rows["Auction"]
    then = so_far.groupby(by_day).shift(-FOUR_HOURS).fillna(day.transform("sum"))  # near midnight, it's what is left of the day
    ahead = (then - so_far) / rows["Left"].clip(upper=FOUR_HOURS)
    return ((ahead - day.shift(1).fillna(rows["Auction"])) / rows["Size"]).clip(-1, 1)


def dear_day(rows):
    """How dear the auction made this day, against the 60 days before it. 0 is as usual, and it's at most 1 either way."""
    sizes = rows.groupby(["Location", "Day"])["Size"].first()
    before = sizes.groupby("Location").transform(lambda days: days.shift(1).rolling(RECENT, min_periods=FEWEST_RECENT).mean())
    dear = np.log(sizes / before).clip(-1, 1)  # twice as dear is 0.7, and half as dear is -0.7
    return pd.Series(dear.reindex(pd.MultiIndex.from_frame(rows[["Location", "Day"]])).to_numpy(), index=rows.index)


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
    # The first days have no dear or cheap days to compare with, so they can't teach.
    first = first or rows["Day"].min() + (FEWEST_RECENT + FEWEST_DAYS) * ONE_DAY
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
    steady = learned + recent_miss(rows, learned) * share_to_come(rows)
    return rows.assign(Fair=steady + still_to_follow(rows, steady))


def recent_miss(rows, learned):
    """How much dearer the rest of the day came out than `learned` said at this time of day, on average over the last 60 days."""
    left = rows["Left"].clip(upper=96)  # the extra hour of a 25-hour day counts as the start of a usual one
    miss = (rows["Settle"] - learned) / share_to_come(rows)
    by_day = miss.groupby([rows["Day"], left]).mean().unstack().asfreq("D")
    before = by_day.shift(1).rolling(RECENT, min_periods=FEWEST_RECENT).mean().stack()  # shift(1): never the day itself
    return pd.Series(before.reindex(pd.MultiIndex.from_arrays([rows["Day"], left])).to_numpy(), index=rows.index)


def still_to_follow(rows, price):
    """How many dollars more this price usually moves in the next hour, after its last 15 minutes and its last hour."""
    level = price / rows["Size"]
    day = level.groupby([rows["Location"], rows["Day"]])
    quarter, hour = ((level - day.shift(quarters)).fillna(0) for quarters in (1, 4))
    moves = pd.DataFrame({"Quarter": quarter.clip(-BIG_MOVE, BIG_MOVE), "Hour": hour.clip(-BIG_MOVE, BIG_MOVE)})
    moves["Jump"] = quarter - moves["Quarter"]  # what the last 15 minutes' move has beyond a big one
    followed = (day.shift(-4).fillna(rows["Settle"] / rows["Size"]) - level).clip(-WILDEST, WILDEST)
    lessons = price.notna() & (rows["Left"] <= AT_OPEN)  # only the hours when the Desk is open
    expected = pd.Series(np.nan, index=rows.index)
    for monday in pd.date_range(rows["Day"].min(), rows.loc[price.notna(), "Day"].max(), freq="W-MON"):
        past = lessons & rows["Day"].between(monday - MEMORY * ONE_DAY, monday - ONE_DAY)
        if rows.loc[past, "Day"].nunique() < FEWEST_RECENT:
            continue
        # The first answer is the average move whatever came before. Step 2 has taken that out already.
        # Three clues don't need a penalty. This tiny one only avoids dividing by 0 when nothing ever moves.
        _, weights = fit(moves[past].to_numpy(), followed[past].to_numpy(), penalty=1e-6)
        week = rows["Day"].between(monday, monday + 6 * ONE_DAY)
        expected[week] = moves[week].to_numpy() @ weights
    return expected * rows["Size"]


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


def next_hour(rows, column):
    """After a move of 3% of the usual price or more in an hour, how much more of the same does the next hour bring? In percent."""
    rows = rows[rows["Left"] <= AT_OPEN]
    level = rows[column] / rows["Size"]
    day = level.groupby([rows["Location"], rows["Day"]])
    moved = level - day.shift(4)
    more = np.sign(moved) * (day.shift(-4).fillna(rows["Settle"] / rows["Size"]) - level) * 100
    big = more[moved.abs() >= 0.03].groupby(rows["Day"])
    by_day = big.sum().reindex(rows["Day"].unique(), fill_value=0)  # zones move together, so luck counts days
    average = big.sum().sum() / big.count().sum()
    return average, 2 * by_day.std() / np.sqrt(len(by_day)) * abs(average / by_day.mean())


def stop_slip(rows, far=0.06):
    """How much worse than its own price a stop trades on average, as a share of the day's usual price.

    The price jumps every 15 minutes, so a stop goes off somewhere past its price, and right after a
    jump the gap is about twice as wide. This sets a stop 6% away at 6 AM, on both sides of every day.
    """
    rows = rows[rows["Left"] <= AT_OPEN]
    level = rows["Fair"] / rows["Size"]
    moved = level - level.groupby([rows["Location"], rows["Day"]]).transform("first")
    past = []
    for side in (1, -1):
        beyond = -side * moved - far
        past.append(beyond[beyond >= 0].groupby([rows["Location"], rows["Day"]]).first())
    return pd.concat(past).mean() + 2 * HALF_GAP


def main():
    rows = add_fair_price(load_rows())
    practice = rows[rows["Day"].between(FIRST_DAY, LAST_DAY)]
    opening = practice[practice["Left"] == AT_OPEN]
    print(f"The practice year: {practice['Day'].nunique()} days, in {practice['Location'].nunique()} zones. Results are dollars a day for one contract of 100 MWh.")
    for column, title in {"Simple": "The simple price", "Fair": "The fair price"}.items():
        moves = practice.groupby(["Location", "Day"])[column].diff()
        again = np.sign(moves).eq(np.sign(moves.groupby([practice["Location"], practice["Day"]]).shift(1)))[moves.notna()].mean()
        more, luck = next_hour(practice, column)
        print(f"\n{title}. It ends lower than at 6 AM on {(opening['Settle'] < opening[column]).mean():.0%} of days. A move goes the same way as the one before {again:.0%} of the time.")
        print(f"After a move of 3% in an hour, the next hour brings {more:+.2f}% more of the same, and luck explains {luck:.2f}%.")
        print(habit_results(practice, column).to_string(float_format="{:+,.0f}".format))
        clock = clock_results(practice, column)
        print(f"Of {len(clock)} habits that only need a clock, {(clock['after costs'] > clock['luck']).sum()} earn more than luck explains.")
        print(clock.sort_values("after costs", ascending=False).head(3).to_string(float_format="{:+,.0f}".format))
    before = rows[rows["Fair"].notna() & (rows["Day"] < FIRST_DAY)]
    print(f"\nOn the days before the practice year, a stop traded {stop_slip(before):.1%} of the usual price past its own price on average.")


if __name__ == "__main__":
    main()
