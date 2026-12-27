"""Your own strategy for the battery game. decide() is asked once every 15 minutes.

Answer "charge", "hold" or "sell". The answer acts on the next 15 minutes, whose price nobody
has seen yet. battery_rules.py has the rules of the battery.

What `known` holds, and when each part came out (known.py):

  known.turn          how many turns are over, starting at 0
  known.turns         96, or 92 and 100 on the two days when the clocks change
  known.clock         the hour on a Texas clock, from 0 to 23
  known.zone          the price zone, like "LZ_AEN"
  known.level         what's in the battery, from 0 to 160 steps of 1.25 MWh
  known.prices        the real price of each turn that's over, in cents for each MWh.
                      Each one comes out when its 15 minutes end
  known.left          what Texas needed minus wind and sun, in megawatts, for each hour that's over.
                      ERCOT shows these live
                      (with --all-zones, two days in December 2025 have blanks here, written nan)
  known.expected_left the same as our own models saw it by 7 AM the day before, for every hour
  known.auction       the day-ahead price of every hour, in cents. Out about 1:30 PM the day before
  known.polaris       Polaris's forecast of those, made with what was known by 10 AM the day before
  known.past          the days before this one, oldest first, each with .prices and .auction.
                      Empty on a computer without the downloads

To score it on the game's days:       .venv/bin/python score_strategies.py my_strategy
On all 8 zones (needs the downloads): .venv/bin/python score_strategies.py my_strategy --all-zones
To have the game show its moves, set STRATEGY in game_days.py and run that.

The year after the practice year is sealed. Scoring it (--sealed) is written into a log every time.
"""


def decide(known):
    return "hold"
