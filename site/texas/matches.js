// The lines between the constellation's stars. Each joins two zones whose prices match
// often, and the more often they match, the brighter the line. Python picks them, in
// matches.py. They belong to Home and fade out as the constellation turns into the map.

import { color, number } from '../sky/look.js';
import { lineMesh } from './land.js';

const ROOM = 0.17; // map units left empty around each star, as on a star chart

export function addMatchLines(group, stars, zones, lines, { screen, strength, width, drawn }) {
  const ends = lines.map((line) => line.zones.map((id) => stars[zones.findIndex((zone) => zone.id === id)].face));
  const dimmest = 0.3;
  const mesh = lineMesh(
    lines.map(({ share }, i) => ({
      from: [0, 0, 0],
      to: [0, 0, 0],
      along: [i / lines.length, (i + 1) / lines.length], // the opening draws them one after another
      light: dimmest + (1 - dimmest) * (share / lines[0].share),
    })),
    { screen, strength, width, drawn, tint: color('--starlight').map((part) => part * number('--home-lines')) },
  );
  mesh.renderOrder = 2;
  group.add(mesh);

  const { from, to } = mesh.geometry.attributes;
  return {
    // Keep the lines on their stars, which rise and fall with the price.
    follow() {
      ends.forEach(([one, other], i) => {
        const [a, b] = [one.position, other.position];
        const room = ROOM / a.distanceTo(b);
        from.setXYZ(i, a.x + (b.x - a.x) * room, a.y + (b.y - a.y) * room, a.z + (b.z - a.z) * room);
        to.setXYZ(i, b.x + (a.x - b.x) * room, b.y + (a.y - b.y) * room, b.z + (a.z - b.z) * room);
      });
      from.needsUpdate = to.needsUpdate = true;
    },
  };
}
