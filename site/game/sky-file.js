// Unpacks a day's weather file. GAME.md describes the format, and download_sky.py writes it.
//
// Each part is one long string: a character for each place and hour, first every place at midnight,
// then every place at 1 AM. A character stands for a level from 0 to 90, and MEANS turns a level
// into a number people use.

const FIRST = 35; // the character code of level 0

export const MEANS = {
  cloudLow: (level) => level * 2, // % of the sky covered, below about 2 miles
  cloudMid: (level) => level * 2, // from about 2 to 5 miles up
  cloudHigh: (level) => level * 2, // above that
  rain: (level) => (level / 10) ** 2, // millimeters in the hour before, with showers
  snow: (level) => (level / 10) ** 2, // centimeters of new snow in the hour before
  snowDepth: (level) => (level / 10) ** 2, // centimeters on the ground
  temperature: (level) => level * 1.6 - 25, // °F
  wind: (level) => level, // mph, at the height of a wind turbine
  windFrom: (level) => level * 4, // degrees, where it blows from: 0 is north and 90 is east
  sun: (level) => level * 12, // watts per square meter, over the hour before
  storm: (level) => level * 60, // the energy a storm could use (CAPE), in joules per kilogram
};

// Clouds and rain come on a finer net of places than the rest.
export const FINE = ['cloudLow', 'cloudMid', 'cloudHigh', 'rain'];

export function openSky(file, nets) {
  const parts = Object.keys(MEANS).filter((name) => file[name]);
  const places = (name) => nets[FINE.includes(name) ? 'fine' : 'coarse'].cells.length;
  for (const name of parts) {
    if (file[name].length !== file.hours * places(name)) throw new Error(`${name} has ${file[name].length} readings, not ${file.hours} hours of ${places(name)}`);
  }
  const readings = [];
  const read = (hour) => (readings[hour] ??= Object.fromEntries(parts.map((name) => {
    const count = places(name);
    return [name, Float32Array.from({ length: count }, (_, i) => MEANS[name](file[name].charCodeAt(hour * count + i) - FIRST))];
  })));

  // Only the first so many hours. Asking for a later one is an error, so a mistake can't show it.
  const upTo = (hours) => ({
    nets,
    hours,
    reading(hour) {
      if (!(hour >= 0 && hour < hours)) throw new RangeError(`The weather at hour ${hour} isn't known yet.`);
      return read(hour);
    },
  });
  return { hours: file.hours, upTo };
}
