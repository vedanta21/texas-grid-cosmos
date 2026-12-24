// The map section's HTML.

export const PAGE = /* html */ `
  <canvas class="sky" tabindex="0" role="application" aria-label="Map of Texas. Arrow keys move it, plus and minus zoom."></canvas>
  <div class="labels" role="group" aria-label="Load zones"></div>

  <aside class="panel" aria-labelledby="zone" hidden>
    <button class="close" type="button" aria-label="Close">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
    </button>
    <h2 id="zone"></h2>
    <p class="stands-for"></p>
    <dl class="readings"></dl>
    <p class="no-guess">There's no price at this hour one week earlier, so there's no simple guess.</p>
    <h3 class="chart-title"></h3>
    <div class="plot">
      <div class="chart"></div>
      <div class="chart-tip" hidden></div>
    </div>
    <p class="note">
      Prices are in $/MWh. The simple guess is the price at the same hour one week earlier.
    </p>
    <details>
      <summary>Show the numbers</summary>
      <table class="numbers"></table>
    </details>
  </aside>

  <p class="message" role="status"></p>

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
    <div class="month">
      <canvas class="skyline" aria-hidden="true"></canvas>
      <input class="slider" type="range" min="0" max="1" value="0" step="1" aria-label="Hour of the month">
    </div>
    <button class="open-spikes" type="button" popovertarget="spikes">Price spikes</button>
    <button class="reset" type="button">Reset view</button>
    <button class="help" type="button" popovertarget="legend" aria-label="How to read the map"><span>?</span></button>
  </div>

  <div id="spikes" popover role="group" aria-label="Jump to a price spike">
    <p>Highest price that day, $/MWh</p>
  </div>

  <div id="legend" popover role="group" aria-label="How to read the map">
    <div class="magnitudes"></div>
    <p>A higher price makes a star taller, brighter and warmer. Below $0, it sinks under the map.</p>
    <div class="gap-key"><span>$10</span><i></i><span>$200 or more</span></div>
    <p>A green line means two regions' prices have split apart by that much.</p>
    <p class="for-mouse">Drag to move. Scroll to zoom. Right-drag to turn.</p>
    <p class="for-touch">Drag to move. Pinch to zoom. Slide two fingers to turn.</p>
    <p><a href="#/about">More about the map</a></p>
  </div>
`;
