// The lines between the stars on Home, in words. Python picks them, in matches.py.

import { formatDay } from './data.js';
import { formatPrice } from './scale.js';

// Two sentences on the best match and the worst one, for the About tab.
export function describeMatches(zones, { within, last, lines }) {
  const name = (id) => zones.find((zone) => zone.id === id).name;
  const pair = (line) => line.zones.map(name).join(' and ');
  const share = (line) => `${Math.round(line.share * 100)}%`;
  const [best, worst] = [lines[0], lines.at(-1)];
  const day = formatDay(last, { month: 'long', day: 'numeric', year: 'numeric' });
  return (
    `The brightest joins ${pair(best)}: in the year up to ${day}, their prices were within ` +
    `${formatPrice(within, true)} of each other in ${share(best)} of hours. The faintest joins ${pair(worst)}, at ${share(worst)}.`
  );
}
