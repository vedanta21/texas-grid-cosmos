"""Could a trader who searches for patterns beat the Desk's price?

Usage: .venv/bin/python desk_search.py

This is that trader. It takes 11 things anyone can see on the Desk, like the last hour's move, and
cuts each one into steps. A rule is one step of one thing and one step of another, such as "the price
just jumped by 20% or more, and it's between 6 and 9 PM". Whenever a rule fits, it buys or sells one
contract and closes it 1 hour later, 4 hours later or at midnight. That makes about 9,000 rules.

Some of so many rules look great on any past, by luck alone. So the trader picks the ones that beat
luck on 2024, and trades those in the practice year, on days that had no part in picking them. A rule
that found a real mistake in the price keeps earning there. A lucky one loses what trading costs.
"""

import itertools

import numpy as np
import pandas as pd

from desk_price import AT_OPEN, FIRST_DAY, LAST_DAY, add_fair_price, cost_of_one, dearer_ahead, fee, load_rows

# Where each thing is cut into steps. Moves, prices and surprises are in percent of the day's usual
# price. A surprise is how far a real price is above the auction's.
CUTS = {
    "the last 15 minutes' move": [-5, -1, 1, 5, 20],
    "the last hour's move": [-10, -3, 3, 10, 40],
    "the last 4 hours' move": [-20, -5, 5, 20, 60],
    "the move since 6 AM": [-20, -5, 5, 20, 60],
    "moves in a row, down or up": [-5, -2, 3, 6],
    "the price": [70, 90, 110, 150],
    "the newest surprise": [-100, -30, 30, 100, 400],
    "the surprise before that": [-100, -30, 30, 100, 400],
    "how much dearer the auction's next 4 hours are": [-50, -10, 10, 50],
    "the hour": [9, 12, 15, 18, 21],
    "the usual price in dollars": [25, 35, 50],
}
ENDS = {"1 hour": 4, "4 hours": 16, "midnight": 100}  # in quarters of an hour. No day has 100 left.
FEWEST_DAYS = 15  # a rule that fits on fewer days than this says nothing


def what_you_see(rows, column):
    """The 11 things at the start of each 15 minutes. Rows must be in order."""
    by_day = [rows["Location"], rows["Day"]]
    level = 100 * rows[column] / rows["Size"]
    day = level.groupby(by_day)
    way = np.sign(day.diff()).fillna(0)
    turn = (way != way.groupby(by_day).shift(1)).groupby(by_day).cumsum()  # counts up each time the price turns
    over = (100 * (rows["Real Time"] - rows["Auction"]) / rows["Size"]).groupby(rows["Location"])
    things = [day.diff(), day.diff(4), day.diff(16), level - level.where(rows["Left"] == AT_OPEN).groupby(by_day).transform("first")]
    things += [way * (way.groupby([*by_day, turn]).cumcount() + 1), level, over.shift(1), over.shift(2)]
    things += [100 * dearer_ahead(rows), 24 - rows["Left"] / 4, rows["Size"]]
    return pd.concat(things, axis=1, keys=CUTS)


def search(rows, column):
    """What every rule earned each day after costs, in percent of the usual price, and how often it traded."""
    rows = rows.sort_values(["Location", "Day", "Left"], ascending=[True, True, False], ignore_index=True)
    steps = {name: np.digitize(seen.fillna(0), CUTS[name]) for name, seen in what_you_see(rows, column).items()}
    trading = rows["Left"].between(2, AT_OPEN).to_numpy()
    days, names = pd.factorize(rows["Day"][trading])
    level, once = (100 * price / rows["Size"] for price in (rows[column], cost_of_one(rows)))
    rules, profits, counts = [], [], []
    for end, quarters in ENDS.items():
        later = level.groupby([rows["Location"], rows["Day"]]).shift(-quarters)
        gain = (later.fillna(100 * rows["Settle"] / rows["Size"]) - level)[trading]
        paid = (once + once.where(later.notna(), 100 * fee(rows["Size"]) / rows["Size"]))[trading]  # there's no gap at midnight
        for one, two in itertools.combinations(CUTS, 2):
            fits = steps[one][trading] * 10 + steps[two][trading]
            trades, gained, costs = (np.bincount(fits * len(names) + days, each, 60 * len(names)).reshape(60, -1) for each in (np.ones(len(days)), gain, paid))
            often = np.flatnonzero((trades > 0).sum(axis=1) >= FEWEST_DAYS)
            for side, sign in {"buy": 1, "short": -1}.items():
                rules += [(side, end, one, fit // 10, two, fit % 10) for fit in often]
                profits.append((sign * gained - costs)[often])
                counts.append(trades[often])
    rules = pd.MultiIndex.from_tuples(rules)
    return tuple(pd.DataFrame(np.concatenate(table), index=rules, columns=names) for table in (profits, counts))


def per_trade(profits, trades):
    """The average profit a trade, and what luck explains: 2 standard errors. Trades on the same day rise and fall together, so luck counts days."""
    count = trades.sum(axis=1)
    return pd.DataFrame({"Average": profits.sum(axis=1) / count, "Luck": 2 * np.sqrt((profits**2).sum(axis=1)) / count})


def pick_and_trade(before, after):
    """Pick the rules that beat luck on the first days, and trade them all on the later ones.

    Returns how many were tried, both results of each one picked, and what all of them earned together later.
    """
    results = per_trade(*before).join(per_trade(*after), rsuffix=" Later", how="inner")
    picked = results[results["Average"] > results["Luck"]].sort_values("Average", ascending=False)
    together = [table.loc[picked.index].sum().to_frame().T for table in after]
    return len(results), picked, per_trade(*together).iloc[0]


def in_words(side, end, *steps):
    """Such as: buy for 1 hour when the hour is 9 to 12 and the price is under 70"""
    fits = []
    for name, step in zip(steps[::2], steps[1::2]):
        cuts = CUTS[name]
        low, high = cuts[step - 1] if step else None, cuts[step] if step < len(cuts) else None
        fits.append(f"{name} is " + (f"under {high}" if low is None else f"{low} or more" if high is None else f"{low} to {high}"))
    return f"{side} {'to midnight' if end == 'midnight' else f'for {end}'} when {' and '.join(fits)}"


def main():
    rows = add_fair_price(load_rows())
    rows = rows[rows["Fair"].notna()]
    practice = rows["Day"].between(FIRST_DAY, LAST_DAY)
    for column, title in {"Simple": "The simple price", "Fair": "The fair price"}.items():
        tried, picked, together = pick_and_trade(search(rows[~practice], column), search(rows[practice], column))
        again = (picked["Average Later"] > picked["Luck Later"]).sum()
        print(f"\n{title}. Of {tried:,} rules, {len(picked):,} beat luck on 2024, and {again:,} of those beat it again in the practice year.")
        print(f"Trading them all there earns {together['Average']:+.1f}% of the usual price a trade after costs, and luck explains {together['Luck']:.1f}%. The best on 2024:")
        for rule, result in picked.head(3).iterrows():
            print(f"  {in_words(*rule)}: {result['Average']:+.1f}% a trade on 2024, then {result['Average Later']:+.1f} +- {result['Luck Later']:.1f}%")


if __name__ == "__main__":
    main()
