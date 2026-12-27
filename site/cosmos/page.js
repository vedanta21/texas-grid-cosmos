// The map section's HTML.

import { WEATHER_CREDIT } from '../js/weather.js';

export const PAGE = /* html */ `
  <h1 class="spoken">Power prices across Texas, hour by hour</h1>
  <div class="surface" tabindex="0" role="application" aria-label="Map of Texas. Arrow keys move it, plus and minus zoom."></div>
  <div class="labels" role="group" aria-label="Load zones"></div>
  <div class="chooser" role="group" aria-label="Which star?" hidden></div>

  <aside class="panel" aria-labelledby="zone" hidden>
    <button class="close" type="button" aria-label="Close">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
    </button>
    <h2 id="zone"></h2>
    <p class="stands-for"></p>
    <dl class="readings"></dl>
    <h3 class="chart-title"></h3>
    <div class="plot">
      <div class="chart"></div>
      <div class="chart-tip" hidden></div>
    </div>
    <p class="weather"><span></span> ${WEATHER_CREDIT}</p>
    <p class="note"></p>
    <details>
      <summary>Show the numbers</summary>
      <table class="numbers"></table>
    </details>
  </aside>

  <p class="message" role="status"></p>
  <p class="hint">
    Each star is a price zone.
    <span class="for-mouse">Point at one to see its price.</span><span class="for-touch">Tap one to see its price.</span>
  </p>

  <div class="bar">
    <button class="play" type="button" aria-label="Play">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path class="play-shape" d="M8 5l11 7-11 7z"/><path class="pause-shape" d="M8 5v14M16 5v14"/>
      </svg>
    </button>
    <select class="speed" aria-label="Playing speed"></select>
    <label class="when">
      <span class="day">Loading prices</span> <strong class="clock"></strong>
      <input class="date" type="date" aria-label="Date" required>
    </label>
    <p class="average"><span>Texas average</span> <strong></strong></p>
    <div class="month">
      <canvas class="skyline" aria-hidden="true"></canvas>
      <input class="slider" type="range" min="0" max="1" value="0" step="1" aria-label="Hour of the month">
    </div>
    <button class="open-spikes" type="button" popovertarget="spikes">Price spikes</button>
    <button class="turn" type="button" aria-pressed="false">Turn slowly</button>
    <button class="reset" type="button">Reset view</button>
    <button class="help" type="button" popovertarget="legend" aria-label="How to read the map"><span>?</span></button>
  </div>

  <div id="spikes" popover role="group" aria-label="Jump to a price spike">
    <p>Highest price that day, $/MWh</p>
  </div>

  <div id="legend" popover role="group" aria-label="How to read the map">
    <div class="magnitudes"></div>
    <p>A higher price makes a star taller, brighter and warmer. Below $0, it sinks under the glass and glows blue.</p>

    <div class="sky-key"><span>$26 or less</span><i><b></b></i><span>$500 or more</span></div>
    <p>The sky follows the average price of the 8 zones. Emerald is an ordinary price or a cheap one. Crimson spreads from the north as power gets expensive.</p>

    <div class="gap-key"><svg viewBox="0 0 64 26" aria-hidden="true"><path d="M2 24Q32-12 62 24"/></svg>
      <p>An arc joins two zones whose prices are $100 or more apart, brighter at the expensive end. Point at a star to see all of its gaps. It's a price gap, not a power line.</p></div>

    <div class="weather-key"><svg viewBox="0 0 64 26" aria-hidden="true"><path d="M4 7h40M14 14h46M2 21h34"/></svg>
      <p>By day, sunshine lights up the county lines. Fine streaks drift with the wind. Both are the forecast Polaris got two days ahead, so they can be wrong.<br>${WEATHER_CREDIT}</p></div>

    <p class="for-mouse">Drag to move. Scroll to zoom. Right-drag to turn.</p>
    <p class="for-touch">Drag to move. Pinch to zoom. Slide two fingers to turn.</p>
    <p><a href="#/about">More about the map</a></p>
  </div>
`;
