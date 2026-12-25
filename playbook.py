"""The Desk's Playbook: do the setups that traders talk about really make money here?

Usage: .venv/bin/python playbook.py   (tests all five on every day up to the end of the practice year)

A setup is a situation and a side to take in it. Each one below has a rule that only uses what's
known at that moment, and a fixed time to get out. The rules were written down before looking at
any result, and none was changed after it.

For a day that's being replayed, a setup is tested on every earlier day in all 8 zones, after
what the trades cost. It passes if it made money on average by more than luck explains, on at
least 30 days. Luck is 2 standard errors, counted by day, because zones move together. Only a
setup that passed is ever shown.
"""

from typing import NamedTuple

import numpy as np
import pandas as pd

from desk_price import AT_OPEN, FIRST_DAY, LAST_DAY, ONE_DAY, add_fair_price, cost_of_one, fee, load_rows
from places import CITIES, WIND_AREAS
from prices import load_weather

CONTRACT = 100  # MWh
MONTH = 30  # days that "usual" looks back on
FEWEST_DAYS = 30

CALM = 0.6  # of the usual wind
FREEZING = 32  # °F
SQUEEZE = 1.5  # times the day's usual price
DARK = 50  # watts per square meter. Below this, solar farms make next to nothing.
JUMP = 0.05  # of the day's usual price
HOLD_JUMP = 2 * 4  # quarters of an hour


class Setup(NamedTuple):
    name: str
    side: int  # 1 buys and -1 sells
    rule: str


SETUPS = {
    "calm": Setup("Calm wind", 1, f"The wind country's forecast wind is under {CALM:.0%} of what's usual. Tested by owning from 6 AM to midnight."),
    "cold": Setup("Cold snap", 1, f"The zone's forecast low is {FREEZING}°F or less. Tested by owning from 6 AM to midnight."),
    "solar": Setup("Noon solar", -1, "More sun than usual is forecast for midday. Tested by being short from 10 AM to 2 PM."),
    "sunset": Setup("Sunset squeeze", 1, f"Two hours before dark, and the auction's dearest evening hour costs {SQUEEZE} times the usual price. Tested by owning until midnight."),
    "jump": Setup("Fading a jump", 0, f"The price just jumped by {JUMP:.0%} of the usual price or more. Tested by taking the other side for 2 hours."),
}


def daily_weather(weather):
    """What the forecasts from two days before say about each zone's day, next to the 30 days before it."""
    clock = weather["Interval Start"].dt.tz_localize(None)
    hours = weather.assign(Day=clock.dt.normalize(), Hour=clock.dt.hour)
    windy = hours[hours["Place"].isin([name for name, *_ in WIND_AREAS])]
    wind = windy.groupby("Day")["Wind Speed"].agg(lambda speeds: speeds.mean(skipna=False))
    tables = []
    for zone, (city, *_) in CITIES.items():
        here = hours[hours["Place"] == city]
        # Sunshine is the average over the hour before its time, so 11 AM to 3 PM is noon to 3 PM here.
        midday = here[here["Hour"].between(11, 15)].groupby("Day")["Sunshine"].mean()
        light = here[here["Sunshine"] >= DARK].groupby("Day")["Hour"].max()  # so the hour it gets dark
        table = pd.DataFrame({"Wind": wind, "Low": here.groupby("Day")["Temperature"].min(), "Midday Sun": midday, "Dark": light})
        for name in ["Wind", "Midday Sun"]:
            table[f"Usual {name}"] = table[name].shift(1).rolling(MONTH, min_periods=MONTH).mean()
        tables.append(table.assign(Location=zone).reset_index())
    return pd.concat(tables, ignore_index=True)


def find_trades(rows, weather):
    """Every time a setup's rule fit: when it got in and out, and what one contract made after costs."""
    rows = rows[rows["Fair"].notna() & (rows["Left"] <= AT_OPEN)].merge(daily_weather(weather), on=["Location", "Day"], how="left")
    rows = rows.sort_values(["Location", "Day", "Left"], ascending=[True, True, False], ignore_index=True)
    day = rows.groupby(["Location", "Day"])
    hour = 24 - rows["Left"] / 4  # 10.25 is 10:15 AM
    evening = rows["Auction"].where(hour >= 17).groupby([rows["Location"], rows["Day"]]).transform("max")
    jump = rows["Fair"] - day["Fair"].shift(1)

    fits = {
        "calm": (hour == 6) & (rows["Wind"] < CALM * rows["Usual Wind"]),
        "cold": (hour == 6) & (rows["Low"] <= FREEZING),
        "solar": (hour == 10) & (rows["Midday Sun"] > rows["Usual Midday Sun"]),
        "sunset": (hour == rows["Dark"] - 2) & (evening >= SQUEEZE * rows["Size"]),
        "jump": (jump.abs() >= JUMP * rows["Size"]) & (rows["Left"] > HOLD_JUMP),
    }
    held = {"calm": None, "cold": None, "solar": 16, "sunset": None, "jump": HOLD_JUMP}  # quarters, or None for midnight
    trades = []
    for key, fit in fits.items():
        side = SETUPS[key].side or -np.sign(jump)
        out = rows["Settle"] if held[key] is None else day["Fair"].shift(-held[key]).fillna(rows["Settle"])
        paid = cost_of_one(rows) + (fee(rows["Size"]) if held[key] is None else cost_of_one(rows))  # midnight only costs the fee
        result = (side * (out - rows["Fair"]) - paid) * CONTRACT
        trades.append(rows.loc[fit, ["Day", "Location", "Left"]].assign(Setup=key, Result=result[fit]))
    return pd.concat(trades, ignore_index=True)


def grade(trades):
    """How trades like these did: on how many days, the average with its luck, how often they won, and the worst."""
    by_day = trades.groupby("Day")["Result"].mean()
    if len(by_day) < 2:
        return None
    luck = 2 * by_day.std() / np.sqrt(len(by_day))
    return {
        "days": len(by_day), "average": by_day.mean(), "luck": luck, "won": (by_day > 0).mean(), "worst": trades["Result"].min(),
        "passed": bool(len(by_day) >= FEWEST_DAYS and by_day.mean() > luck),
    }


def setups_for(day, zone, trades):
    """The setups that fit this zone's day and passed on the days before it, in the site's words and units."""
    ready = []
    for key, setup in SETUPS.items():
        mine = trades[trades["Setup"] == key]
        record = grade(mine[mine["Day"] < day])
        if record and record["passed"]:
            today = mine[(mine["Day"] == day) & (mine["Location"] == zone)]
            shown = {"name": setup.name, "rule": setup.rule, "days": record["days"], "won": round(record["won"], 3)}
            shown |= {name: round(record[name]) for name in ["average", "luck", "worst"]}
            ready += [{"left": int(left), **shown} for left in today["Left"]]
    return ready


def main():
    rows, weather = add_fair_price(load_rows()), load_weather()
    trades = find_trades(rows, weather)
    print("One contract each time, after costs, on every day up to the end of the practice year. Dollars.")
    for key, setup in SETUPS.items():
        mine = trades[trades["Setup"] == key]
        result = grade(mine)
        print(f"\n{setup.name}. {setup.rule}")
        print(f"  {result['days']} days, average {result['average']:+,.0f} +- {result['luck']:,.0f}, won on {result['won']:.0%} of them, worst {result['worst']:+,.0f}: {'passes' if result['passed'] else 'fails'}")
        passed = [day for day in pd.date_range(FIRST_DAY, LAST_DAY) if (g := grade(mine[mine["Day"] < day])) and g["passed"]]
        print(f"  Tested only on the days before, it passes on {len(passed)} days of the practice year" + (f", from {passed[0]:%b %d} to {passed[-1]:%b %d, %Y}" if passed else ""))


if __name__ == "__main__":
    main()
