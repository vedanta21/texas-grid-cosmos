# The battery game

You run a battery of 100 megawatts in one Texas price zone for one real, hidden day. Charge, hold or
sell, and try to beat Polaris, which runs the same battery with only its own forecast to go by.
Everything here is a simulation on real prices. No power is bought or sold.

This page describes the parts that fit together: the files, what may be known when, and the scene.

## One rule above all

A choice earns the price of the next 15 minutes, which nobody has seen yet. No player, rival,
strategy or picture gets a later value early. Two functions guard this, and nothing else reads a day:

- `whatIsKnown(day, sky, turn)` in `site/game/known.js`, for the screen and the 3D scene
- `known_at(day, turn, level, past)` in `known.py`, for strategies

`turn` counts 15-minute turns that are over. `reveal(day, turn)` gives the date and everything that
was hidden, and it's an error to ask before the last turn is over.

## The battery

`battery_rules.py` explains it, and `site/game/battery.js` does the same sums in the browser.
`tests/battery_cases.json` has cases that both must get exactly right, to the cent.

What it leaves out: what a battery costs to buy, run and wear down, the fees for using the grid, the
other things batteries get paid for, and the effect its own trades would have on the price. A real one
also gets the price at its own spot on the grid, not the average of its zone.

## A day: `frozen/site/days/N.json`

Days come from the practice year, December 24, 2024 to December 23, 2025. Each has one zone. They're
numbered in a shuffled order, so a number says nothing about the date.

| Name | What it holds |
| --- | --- |
| `schema_version` | the same number as every other file of the site |
| `day`, `zone` | like `2025-05-06` and `LZ_AEN` |
| `starts` | midnight in Texas, in seconds since 1970. The scene works out the sun's place from it |
| `clock` | the clock hour of each hour, only on the two days when the clocks change |
| `kinds` | any of `calm`, `heat`, `freeze` and `windy` |
| `prices` | the real price of each 15 minutes, in cents for each megawatt-hour |
| `auction`, `polaris` | the day-ahead price of each hour and Polaris's forecast of it, in cents |
| `grid` | `demand`, `wind` and `solar` for each hour, in megawatts: what really happened |
| `expected` | the same three as our own models saw them by 7 AM the day before |
| `usual` | the same three on average over 30 days before, for the sentence at the end |
| `moves` | each rival's moves, one letter for each turn: `C`, `H` or `S` |
| `profits` | what each rival made, in cents |
| `reason` | one sentence on what drove the price, or that no cause is clear |

The rivals are `polaris`, `auction` (the day-ahead plan), `same` (the same hours every day), `strategy`
and `best` (perfect foresight).

The two days when the clocks change are here for scoring, but are never picked as hidden days, because
the hours along the bottom of the chart would give the date away.

`days/index.json` has `days` (how many there are), `hidden` (the numbers any game may pick), `kinds`
(the hidden numbers of each kind), `lessons` (`guided`, `sunny`, `calm`, `winter` and `replay`, which
are never picked as hidden days) and `strategy` (the name of the strategy that made those moves).

## The weather: `frozen/site/skies/N.json`

It has the same number as its day, and holds only what happened, from Open-Meteo's archive. That's a
reconstruction from measurements, not a camera. It has `hours` and one long string for each part, with
a character for each place and hour. `site/game/sky-file.js` lists the parts and turns characters into
numbers. A level is a whole number from 0 to 90, and its character has the code 35 + level.

- Clouds, wind, temperature, snow on the ground and storm energy are the values at the start of the hour.
- Rain, new snow and sunshine are for the hour before it. So everything in a reading is known when its
  hour begins.

`skies/index.json` has the two nets of places. `fine` is for clouds and rain, and `coarse` for the
rest. Each net is a grid in map units: the place in column c and row r is at `x0 + c * step`,
`y0 + r * step`, and `cells` lists the places we have, as `r * columns + c`. Map units are the ones
from `export_site_data.map_point`: x goes east, y goes north, and one unit is 69 miles.

## The land: `frozen/site/land.json`

Real heights on the same kind of grid (`x0`, `y0`, `step`, `columns`, `rows`), in the same kind of
string, two characters for each place: `(first - 35) * 91 + (second - 35)` is the height in meters.
A place without a height has `~~`.

## The miniature: `frozen/site/miniature.json`

The land that the 3D scene shows. `download_miniature.py` makes it from two free sources: heights from
the Terrain Tiles on Amazon's open data, which for Texas come mostly from the US Geological Survey, and
the ecoregions of the Environmental Protection Agency. The heights are written as in `land.json`, but
every 1.4 miles instead of every 6. `regions` has one character for each place: A to L for the 12
natural regions in the order of the script's list, W for water and a blank for places outside.
`outline` is the edge of the slab. None of this changes from day to day.

## The 3D scene: `site/scene/scene.js`

```js
const scene = await openScene(box, { signal }); // fills an empty element, and stops when signal goes off
scene.setScene({ minute, known, label });       // call it as often as you like, up to every frame
scene.resetView();
scene.onTap(({ x, y, reading }) => {});         // the weather at that place, from the newest reading
scene.speed();                                  // how long recent frames took
```

`minute` counts from midnight and can be a fraction. `known` is what `whatIsKnown` returned for that
minute, so the scene can't see ahead. `label` is what a screen reader says about the picture. When a new hourly reading arrives, the scene blends into it from
the one before. It never starts early. Between readings, clouds drift with the recorded wind, averaged
over Texas.

The camera only moves when a hand moves it. Dragging turns and tilts, the right button or Shift slides,
and the wheel or a pinch zooms toward the pointer. On a touch screen one finger turns, and two slide and
zoom. A double click or double tap goes to that place, and `resetView` back to the starting view, which
is worked out for the shape of the screen. `camera-motion.js` smooths the motion, and
`view-limits.js` keeps the camera above the land and Texas in the picture.

The scene is a miniature, not a photo. What's true to the record: where and how much cloud and rain
there is, the wind, and the minutes of sunrise and sunset for the middle of Texas. What's made up for
the eye:

- The sun crosses the sky behind Texas, so the starting view shows it rise and set. The real one would
  pass behind the camera. The moon is up whenever the sun isn't, whatever its real hours were.
- Hills are stretched, and clouds are far too large.
- Clouds part around the player's city, and around the sun while it's low. A full sky leaves gaps.

Shapes between the places on the net are estimates, and the page says so.

## Strategies

A strategy is a function that gets what's known (`known.py`) and returns `"charge"`, `"hold"` or
`"sell"`. Python is the only place strategies run. The browser replays the moves they made.

Strategies are tuned on the practice year only. The year after it stays sealed, and every time it's
scored gets a line in a log.
