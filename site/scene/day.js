// The course of a day: when the sun comes up and goes down, where the sun and moon are drawn, which
// way the light falls, and the colors of the hour.
//
// The times are the real ones for the date and the middle of Texas. The path is not. The real sun
// passes behind the starting camera, where nobody would see it. So the sun and the moon cross the
// sky behind Texas instead: up behind the far edge of East Texas, down behind the mountains in the west.

import { degreesUp, sunDirection } from './sun.js';
import { FIELD, seat } from './view-limits.js';

const DAY = 1440; // minutes
const EDGE_OF_SUN = -0.833; // degrees. The sun rises when its upper edge does, and air bends its light a little

const heightAt = (starts, minute) => degreesUp(sunDirection(starts + minute * 60));

// The minutes when the sun comes up and goes down, counted from the day's midnight
export function sunTimes(starts) {
  let noon = 0;
  for (let minute = 0; minute < DAY; minute += 5) if (heightAt(starts, minute) > heightAt(starts, noon)) noon = minute;
  const crossing = (dark, light) => {
    for (let i = 0; i < 24; i++) {
      const middle = (dark + light) / 2;
      if (heightAt(starts, middle) > EDGE_OF_SUN) light = middle;
      else dark = middle;
    }
    return (dark + light) / 2;
  };
  return { rise: crossing(noon - DAY / 2, noon), noon, set: crossing(noon + DAY / 2, noon) };
}

// How far along its path the sun or the moon is: 0 when it comes up and 1 when it goes down.
// Below 0 and above 1 it's out of sight. The moon is up exactly while the sun isn't.
export function alongPaths(minute, { rise, set }) {
  const night = DAY - (set - rise);
  const sinceSet = minute > (rise + set) / 2 ? minute - set : minute - set + DAY;
  return { sun: (minute - rise) / (set - rise), moon: sinceSet / night };
}

// The path across the starting view, from -1 to 1 both ways. from and to are the spots on the
// horizon where it comes up and goes down, and top is how high it gets. It climbs fastest at first,
// so a sunrise is something you can see happen.
export function onPath(along, from, to, top) {
  const angle = Math.PI * along;
  const level = from[1] + (to[1] - from[1]) * along;
  return [from[0] + ((to[0] - from[0]) * (1 - Math.cos(angle))) / 2, level + (top - (from[1] + to[1]) / 2) * Math.sign(Math.sin(angle)) * Math.abs(Math.sin(angle)) ** 0.7];
}

// The direction that a spot of the starting view lies in. From then on it's fixed in the world, so
// it moves as it should when somebody turns the camera.
export function wayThrough([x, y], view, aspect) {
  const { at, toward } = seat(view);
  const ahead = toward.map((part, i) => (part - at[i]) / view.distance);
  const right = [Math.cos(view.turn), 0, -Math.sin(view.turn)];
  const up = cross(right, ahead);
  const half = Math.tan((FIELD / 360) * Math.PI);
  return unit(ahead.map((part, i) => part + right[i] * x * half * aspect + up[i] * y * half));
}

// Which way the light of the sun or the moon comes from. It follows the drawn path: from the east,
// over the top and a little from behind Texas, to the west. It never gets so low that shadows would be endless.
const LOWEST = Math.sin((21 * Math.PI) / 180);
export function lightFrom(along) {
  const angle = Math.PI * Math.min(1, Math.max(0, along));
  const [x, y, z] = unit([Math.cos(angle), Math.sin(angle) * 1.25, -0.52]);
  if (y >= LOWEST) return [x, y, z];
  const flat = Math.sqrt(1 - LOWEST * LOWEST) / Math.hypot(x, z);
  return [x * flat, LOWEST, z * flat];
}

export const unit = (way) => way.map((part) => part / Math.hypot(...way));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// Colors. They're written like in CSS, and mixed in OKLab, a way of counting colors in which halfway
// between two of them also looks halfway. A plain mix of a sunset's orange and the blue of dusk is gray.

const toLinear = (value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);

export function light(hex) {
  return [1, 3, 5].map((start) => toLinear(Number.parseInt(hex.slice(start, start + 2), 16) / 255));
}
function toLab([r, g, b]) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromLab([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map((part) => Math.max(0, part));
}

// The looks of a day, each for a height of the sun in degrees, from night to noon. A look is a list
// of named colors and numbers. This gives the look for a height, blended between the two around it.
export function lookAt(looks, up) {
  const above = looks.findIndex((look) => look.up >= up);
  if (above === 0) return finished(looks[0]);
  if (above === -1) return finished(looks.at(-1));
  const [low, high] = [looks[above - 1], looks[above]];
  const share = (up - low.up) / (high.up - low.up);
  return Object.fromEntries(Object.keys(high).map((name) => {
    if (typeof high[name] === 'number') return [name, low[name] + (high[name] - low[name]) * share];
    const [a, b] = [toLab(light(low[name])), toLab(light(high[name]))];
    return [name, fromLab(a.map((part, i) => part + (b[i] - part) * share))];
  }));
}
const finished = (look) => Object.fromEntries(Object.entries(look).map(([name, value]) => [name, typeof value === 'number' ? value : light(value)]));

// Everything about a minute. looks has two lists, morning and evening: dawn is softer than sunset.
export function dayAt(minute, starts, times, looks) {
  const up = heightAt(starts, minute);
  const along = alongPaths(minute, times);
  return { up, along, look: lookAt(minute < times.noon ? looks.morning : looks.evening, up) };
}
