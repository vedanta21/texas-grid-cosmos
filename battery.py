"""Turn forecasts into dollars, with a simulated battery that buys low and sells high.

Usage: .venv/bin/python battery.py

Every day, a battery in each zone picks its hours using only a forecast made before
the auction closes. Then it pays and gets its zone's real prices. Nothing is really
traded, and a real battery would get the price at its own spot on the grid.

It can move 1 MW, so it buys or sells for a whole hour at a time, and it holds 2
hours of power. Some power is lost on the way: to sell 1 MWh it has to buy 1.18. It
starts and ends every day empty, so each day stands on its own.
"""

import pandas as pd

from bot import FORECASTS_FILE, TEST_END, TEST_START
from bot_report import add_simple_guesses
from live_record import hours_in
from prices import TEXAS_TIME, load_prices

# What each battery goes by when it plans a day. All but the first were known by the
# deadline. Perfect foresight wasn't: it shows the most anyone could have made.
PLANNERS = {
    "SPP": "Perfect foresight",
    "Forecast": "Polaris",
    "Yesterday": "Yesterday's price",
    "Last Week": "Last week's price",
    "Typical": "The usual price at that hour",
}

HOURS_OF_STORAGE = 2
KEPT = 0.85  # the share of the power it buys that it can sell again. This is an assumption

BUY, REST, SELL = 1, 0, -1


def cash(action, price):
    """Return the dollars one hour brings in. Buying costs money, unless the price is below $0."""
    if action == BUY:
        return -price / KEPT
    if action == SELL:
        return price
    return 0.0


def plan_day(prices):
    """Choose to buy, rest or sell in each hour, so that these prices earn the most.

    Trying every plan would take 3 x 3 x 3... = 282 billion tries for 24 hours. Instead
    it works backward from midnight. For each hour and each amount in the battery, it
    finds the most that the rest of the day can still earn, using the answers it already
    has for the next hour. Then it walks forward and takes the best step every time.
    This is called dynamic programming.
    """
    levels = range(HOURS_OF_STORAGE + 1)
    rest_of_day = [0.0 if stored == 0 else float("-inf") for stored in levels]  # it must end empty
    best_steps = []
    for price in reversed(prices):
        now, steps = [], []
        for stored in levels:
            choices = [
                (cash(action, price) + rest_of_day[stored + action], action)
                for action in (REST, BUY, SELL)
                if stored + action in levels
            ]
            most, step = max(choices, key=lambda choice: choice[0])  # resting comes first, so it wins a tie
            now.append(most)
            steps.append(step)
        rest_of_day = now
        best_steps.append(steps)

    plan, stored = [], 0
    for steps in reversed(best_steps):
        plan.append(steps[stored])
        stored += steps[stored]
    return plan


def earnings(plan, prices):
    """Return the dollars a plan brings in at these prices."""
    return sum(cash(action, price) for action, price in zip(plan, prices, strict=True))


def keep_whole_days(table):
    """Drop a zone's day if any planner is missing any hour of it, so all plan the same days.

    An hour can be missing as a blank or as a whole row. Around clock changes, for
    example, some hours have no price from a day or a week earlier.
    """
    filled = table.dropna(subset=list(PLANNERS))
    filled = filled.assign(Day=filled["Interval Start"].dt.tz_localize(None).dt.normalize())
    found = filled.groupby(["Location", "Day"])["Day"].transform("size")
    needed = filled["Day"].map({day: len(hours_in(day.tz_localize(TEXAS_TIME))) for day in filled["Day"].unique()})
    return filled[found == needed]


def run_batteries(table):
    """Return the dollars each planner's battery made, for each zone and day."""
    days = []
    for (zone, day), hours in table.sort_values("Interval Start").groupby(["Location", "Day"]):
        real = hours["SPP"].tolist()
        made = {column: earnings(plan_day(hours[column].tolist()), real) for column in PLANNERS}
        days.append({"Location": zone, "Day": day, **made})
    return pd.DataFrame(days)


def load_test_year():
    """Return the bot's test year with the real prices and the simple guesses."""
    forecasts = pd.read_csv(FORECASTS_FILE)
    forecasts["Interval Start"] = pd.to_datetime(forecasts["Interval Start"], utc=True).dt.tz_convert(TEXAS_TIME)
    table = add_simple_guesses(forecasts, load_prices())
    return table[table["Interval Start"].dt.strftime("%Y-%m-%d").between(TEST_START, TEST_END)]


def summarize(made):
    """Return each planner's dollars a year for one battery, and its share of the most possible."""
    yearly = made.groupby("Location")[list(PLANNERS)].sum().mean()  # the average zone
    return pd.DataFrame({"Dollars": yearly, "Share": yearly / yearly["SPP"]}).rename(index=PLANNERS)


def main():
    table = load_test_year()
    whole = keep_whole_days(table)
    made = run_batteries(whole)
    days = made["Day"].nunique()
    print(f"One 1 MW battery with {HOURS_OF_STORAGE} hours of storage, in the average zone.")
    print(f"{made['Day'].min():%b %d, %Y} to {made['Day'].max():%b %d, %Y}: {days} whole days, {len(made)} zone-days.\n")
    summary = summarize(made)
    for name, (dollars, share) in summary.iterrows():
        print(f"  {name:<30} ${dollars:>8,.0f}   {share:>4.0%} of the most possible")
    print("\nBy zone, going by Polaris and by the best simple guess:")
    zones = made.groupby("Location")[list(PLANNERS)].sum().sort_values("Forecast", ascending=False)
    for zone, dollars in zones.iterrows():
        guess = dollars[["Yesterday", "Last Week", "Typical"]].max()
        print(f"  {zone:<12} ${dollars['Forecast']:>8,.0f}   ${guess:>8,.0f}")
    by_day = made.groupby("Day")[list(PLANNERS)].mean().sort_values("SPP", ascending=False)
    top = by_day.head(10).sum() / by_day.sum()
    print(f"\nThe 10 best days held {top['SPP']:.0%} of the money, and {top['Forecast']:.0%} of Polaris's.")
    print(f"Polaris's battery lost money on {(made['Forecast'] < 0).mean():.0%} of zone-days.")


if __name__ == "__main__":
    main()
