// Where the sun is, from the date and time alone. The formula is the short one from the
// Astronomical Almanac, and it's good to about a hundredth of a degree.
//
// The scene's directions: x points east, y up and z south.

const DEGREE = Math.PI / 180;
export const MIDDLE = { latitude: 31.17, longitude: -100.08 }; // of Texas, the same as in export_site_data.py

// The direction to the sun, seen from a place. time is in seconds since 1970.
export function sunDirection(time, { latitude, longitude } = MIDDLE) {
  const days = time / 86400 - 10957.5; // since noon on January 1, 2000
  const around = (357.528 + 0.9856003 * days) * DEGREE; // how far the Earth is along its orbit
  const along = (280.46 + 0.9856474 * days + 1.915 * Math.sin(around) + 0.02 * Math.sin(2 * around)) * DEGREE;
  const lean = (23.439 - 0.0000004 * days) * DEGREE; // of the Earth's axis
  const north = Math.asin(Math.sin(lean) * Math.sin(along)); // how far north of the equator the sun stands
  const east = Math.atan2(Math.cos(lean) * Math.sin(along), Math.cos(along));
  const spun = (280.46062 + 360.98564737 * days + longitude) * DEGREE - east; // how far past noon it is
  const here = latitude * DEGREE;
  return [
    -Math.cos(north) * Math.sin(spun),
    Math.sin(here) * Math.sin(north) + Math.cos(here) * Math.cos(north) * Math.cos(spun),
    -(Math.cos(here) * Math.sin(north) - Math.sin(here) * Math.cos(north) * Math.cos(spun)),
  ];
}

// How many degrees above the horizon a direction points
export const degreesUp = ([, y]) => Math.asin(Math.max(-1, Math.min(1, y))) / DEGREE;

// Shadows can't be drawn for a sun on the horizon, because they'd be endless. This lifts a
// direction to at least so many degrees, and keeps where on the compass it is.
export function liftedTo(degrees, [x, y, z]) {
  const least = Math.sin(degrees * DEGREE);
  if (y >= least) return [x, y, z];
  const flat = Math.hypot(x, z) || 1;
  const reach = Math.cos(degrees * DEGREE) / flat;
  return [x * reach, least, z * reach];
}
