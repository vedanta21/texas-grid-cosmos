"""Find the zones whose prices match most often, for the lines between the stars on Home.

Two zones match in an hour when their prices are at most $1 apart. To tie all 8 zones
together with as few lines as possible, go through the pairs from the best match to the
worst, and keep a pair only if its two zones aren't tied together yet, directly or
through others. That always leaves 7 lines. In math this is called a maximum spanning
tree, and the recipe is Kruskal's algorithm.

This describes prices that are already posted. It isn't a forecast, and Polaris never
sees it.
"""

from itertools import combinations

import pandas as pd

from places import CITIES

CLOSE = 1  # dollars; two prices this near each other count as a match
DAYS = 365


def find_matches(prices):
    """Return the lines for the past year of prices, best match first, ready to save."""
    last_day = prices["Interval Start"].max().normalize()
    first_day = last_day - pd.DateOffset(days=DAYS - 1)
    year = prices[prices["Interval Start"] >= first_day]
    lines = pick_lines(match_shares(year))
    return {
        "within": CLOSE,
        "first": f"{first_day:%Y-%m-%d}",
        "last": f"{last_day:%Y-%m-%d}",
        "lines": [{"zones": list(pair), "share": round(share, 4)} for pair, share in lines],
    }


def match_shares(prices):
    """For each pair of zones, the share of hours when their prices match."""
    table = prices.pivot(index="Interval Start", columns="Location", values="SPP")
    shares = {}
    for one, other in combinations(CITIES, 2):
        apart = (table[one] - table[other]).abs().dropna().round(2)  # whole cents, so exactly $1.00 counts
        shares[one, other] = float((apart <= CLOSE).mean())
    return shares


def pick_lines(shares):
    """Keep only the best matches it takes to tie every zone together."""
    tied = {zone: {zone} for pair in shares for zone in pair}  # each zone, and all it's tied to so far
    lines = []
    for (one, other), share in sorted(shares.items(), key=lambda item: item[1], reverse=True):
        if other in tied[one]:
            continue
        lines.append(((one, other), share))
        together = tied[one] | tied[other]
        for zone in together:
            tied[zone] = together
    return lines
