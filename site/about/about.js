// The About section. It's only words, so there's nothing to stop when you leave.

const PAGE = /* html */ `
  <h1>About this site</h1>

  <h2>What the map shows</h2>
  <p>
    Each star stands in for a wide region. It sits at one city, but its price is for a whole load
    zone, one of 8 areas of the Texas power market.
  </p>
  <p>
    A higher price makes a star taller, brighter and warmer. Below zero, it sinks under the map. The
    scale is squeezed, so each step up is a bigger jump in price.
  </p>
  <p>
    A green line lights up when two zones' prices split apart. It shows a price gap, not a real power
    line.
  </p>
  <p>
    Prices come from the day-ahead market, which sets each hour's price the day before. They're in
    dollars per megawatt-hour, written $/MWh. The simple guess is the price at the same hour one week
    earlier.
  </p>

  <h2>Not a safety tool</h2>
  <p>For real grid alerts, follow <a href="https://www.ercot.com">ERCOT</a>.</p>

  <h2>Where the data comes from</h2>
  <p>
    Prices are from ERCOT, through <a href="https://github.com/gridstatus/gridstatus">gridstatus</a>.
    Map lines are from the
    <a href="https://www.census.gov/geographies/mapping-files/time-series/geo/cartographic-boundary.html">US Census Bureau</a>.
    The small background stars are decoration.
  </p>
`;

export function mount(root) {
  root.className = 'page about';
  root.innerHTML = PAGE;
}

export function unmount() {}
