// The 3D Texas that Home and Cosmos share. It lives in the sky's scene and is built
// once. Going from one tab to the other only changes its look and moves the camera,
// so the constellation turns into the map in a single shot.

import * as THREE from 'three';
import { loadIndex, loadMatches, loadTexas, loadWeatherPlaces, orElse } from '../js/data.js';
import { whenLeaving } from '../js/leaving.js';
import { brightnessAt, colorAt, GAP_AT_REST, gapGlow, heightAt, squeeze } from '../js/scale.js';
import { addPart, redraw, stage } from '../sky/sky.js';
import { addGapArcs } from './gaps.js';
import { addBorder, addConstellation, addDust, addLand } from './land.js';
import { addMatchLines } from './matches.js';
import { addStar, RING } from './star.js';
import { createView } from './view.js';
import { createWeather } from './weather.js';

const TABS_WITH_TEXAS = ['#/home', '#/cosmos'];
const HIGH_PRICE = 500; // dollars; climbing past it sends out one ring of light
const DIMMED = 0.62; // the other stars, while one has your attention

let texas = null; // built the first time a tab asks for it

export async function openTexas() {
  if (!stage.scene) throw new Error("This part needs 3D graphics, and they're turned off in this browser.");
  // The map still works without the weather, or the lines between the zones that match. But it's
  // built only once, so those two files get a second try.
  const tryTwice = (load, instead) => orElse(load().catch(load), instead);
  const files = [loadIndex(), loadTexas(), tryTwice(loadWeatherPlaces, []), tryTwice(loadMatches, { lines: [] })];
  const [index, shapes, places, matches] = await Promise.all(files);
  texas ??= build(index.zones, shapes, places, matches.lines);
  return texas;
}

function build(zones, shapes, places, matches) {
  const { time, pixelRatio, motion } = stage;
  const group = new THREE.Group();
  group.visible = false;
  stage.scene.add(group);
  const view = createView();

  const screen = { value: new THREE.Vector2(1, 1) };
  const shrink = { value: 1 }; // zooming in spreads the stars apart more than it swells them
  const map = { value: 0 }; // 0 is the constellation, 1 the map
  const drawn = { value: 1 }; // how much of the constellation's outline has been drawn
  const strength = { border: { value: 0 }, constellation: { value: 0 }, dust: { value: 0 } };
  const light = {
    starPlace: { value: zones.map((zone) => new THREE.Vector2(zone.x, -zone.y)) },
    starColor: { value: zones.map(() => new THREE.Vector3()) },
    starGlow: { value: zones.map(() => 0) },
  };

  const weather = createWeather(places, motion);

  addLand(group, shapes, light, weather.sun, map, stage.mood);
  weather.addStreaks(group, shapes, screen);
  addBorder(group, shapes, { screen, strength: strength.border, width: { value: 1 } });
  addConstellation(group, shapes, { screen, strength: strength.constellation, width: { value: 1 }, drawn, pixelRatio });
  addDust(group, shapes, { map, strength: strength.dust, pixelRatio });
  const stars = zones.map((zone, i) => ({
    ...addStar(group, zone, { time, shrink }),
    level: 0, // its squeezed price now, on the way to goal
    goal: 0,
    price: null,
    lit: 0, // 1 is fully lit
    litGoal: 1,
    sharp: 0,
    sharpGoal: 0,
    ripple: 0, // above 0 while the ring of light spreads
    // Each star breathes at its own pace, every 5 to 8 seconds.
    rhythm: { seconds: 5 + (i * 3) / (zones.length - 1), start: i * 2.4 },
  }));
  const gaps = addGapArcs(group, stars, screen);
  const matchLines = addMatchLines(group, stars, zones, matches, { screen, strength: strength.constellation, width: { value: 1 }, drawn });

  const now = { presence: 0, map: 0, faded: 1 };
  const goal = { presence: 0, map: 0, faded: 1 };
  let glide = 5; // how quickly stars move to a new price
  let attention = null; // the star you're pointing at
  let changed = true;
  let afterDraw = () => {};

  // Move a value toward its goal. Returns whether it had to move.
  function ease(item, name, goalValue, step) {
    const left = goalValue - item[name];
    if (left === 0) return false;
    item[name] = Math.abs(left) < 0.002 ? goalValue : item[name] + left * step;
    return true;
  }

  function moveStars(seconds) {
    const step = (speed) => (motion.reduced ? 1 : 1 - Math.exp(-seconds * speed));
    const shown = now.presence * now.faded;
    let moving = false;
    stars.forEach((star, i) => {
      moving = ease(star, 'level', star.goal, step(glide)) || moving;
      moving = ease(star, 'lit', star.litGoal, step(6)) || moving;
      moving = ease(star, 'sharp', star.sharpGoal, step(12)) || moving;
      if (star.ripple > 0) star.ripple = star.ripple >= 1 || motion.reduced ? 0 : star.ripple + seconds / 1.5;

      const color = colorAt(star.level);
      const glow = star.price === null ? 0.1 : brightnessAt(star.level);
      const height = heightAt(star.level);
      const breath = motion.reduced ? 1 : 1 + 0.045 * Math.sin((time.value / star.rhythm.seconds) * Math.PI * 2 + star.rhythm.start);
      star.uniforms.color.value.fromArray(color);
      star.uniforms.glow.value = glow;
      star.uniforms.light.value = star.lit * shown;
      star.face.position.y = height;
      const face = star.face.material.uniforms;
      face.size.value = (0.42 + glow * 0.95) * breath * (1.35 - 0.35 * now.map);
      face.sharp.value = star.sharp;
      face.under.value = THREE.MathUtils.smoothstep(-star.level, 0, 0.25);
      star.post.material.uniforms.height.value = height;
      star.post.material.uniforms.light.value = star.lit * shown * (0.4 + 0.6 * now.map);
      star.foot.material.uniforms.light.value = star.lit * shown * now.map;
      star.foot.material.uniforms.ripple.value = Math.min(1, star.ripple);
      light.starColor.value[i].fromArray(color);
      light.starGlow.value[i] = glow * star.lit;
    });
    matchLines.follow();
    return gaps.follow(step(glide), shown * now.map) || moving;
  }

  // At rest, only gaps of $100 or more show. Point at a star to see all of its gaps.
  function chooseGaps() {
    for (const pair of gaps.pairs) {
      const [a, b] = [stars[pair.a].price, stars[pair.b].price];
      const wide = a !== null && b !== null && Math.abs(a - b) >= GAP_AT_REST;
      const mine = attention === pair.a || attention === pair.b;
      pair.flip = a > b;
      pair.target = (attention === null ? wide : mine) ? gapGlow(a, b) : 0;
    }
  }

  const point = new THREE.Vector3();
  function onScreen(position) {
    point.copy(position).project(stage.camera);
    return {
      x: ((point.x + 1) / 2) * stage.size.width,
      y: ((1 - point.y) / 2) * stage.size.height,
      visible: point.z < 1,
    };
  }

  // Where a star is on the screen, and how many pixels its bright part reaches out.
  function spotAndReach({ face }) {
    const { camera, size } = stage;
    const depth = -point.copy(face.position).applyMatrix4(camera.matrixWorldInverse).z;
    const perUnit = (camera.projectionMatrix.elements[5] * size.height) / 2 / depth; // pixels for each map unit
    return { ...onScreen(face.position), reach: RING * face.material.uniforms.size.value * shrink.value * perUnit };
  }

  addPart({
    resize(size) {
      screen.value.set(size.width, size.height);
      view.resize(size);
      changed = true;
    },

    update(seconds) {
      const step = motion.reduced ? 1 : 1 - Math.exp(-seconds * 3.4);
      let busy = changed;
      for (const name of Object.keys(goal)) busy = ease(now, name, goal[name], step) || busy;
      group.visible = now.presence > 0;
      changed = false;
      if (!group.visible) return busy;
      busy = view.update(seconds) || busy;
      shrink.value = Math.sqrt(view.closeness());
      const shown = now.presence * now.faded;
      map.value = now.map * now.presence;
      strength.border.value = 0.34 * now.map * shown;
      strength.constellation.value = 0.75 * (1 - now.map) * shown;
      const room = Math.min(1, Math.max(0.25, view.pixelsPerUnit() / 62)); // on a small Texas, dust and wind are thinner
      strength.dust.value = shown * room;
      busy = weather.update(seconds, shown * now.map * room) || busy;
      return moveStars(seconds) || busy;
    },

    drawn() {
      if (group.visible) afterDraw(stars.map(spotAndReach));
    },
  });

  return {
    view,

    // Take Texas over for a tab. look is 'constellation' or 'map'. When you leave for
    // a tab without it, it fades away.
    show(look, signal) {
      goal.presence = 1;
      goal.map = look === 'map' ? 1 : 0;
      goal.faded = 1;
      drawn.value = 1;
      this.pointAt(null);
      whenLeaving(signal, () => {
        afterDraw = () => {};
        if (!TABS_WITH_TEXAS.includes(window.location.hash)) goal.presence = 0;
        redraw();
      });
      redraw();
    },

    setPrices(prices, quick = false) {
      glide = quick ? 16 : 5;
      prices.forEach((price, i) => {
        const star = stars[i];
        if (star.price !== null && star.price < HIGH_PRICE && price >= HIGH_PRICE) star.ripple = 0.001;
        star.price = price;
        star.goal = price === null ? 0 : squeeze(price);
      });
      chooseGaps();
      redraw();
    },

    // The forecast for the hour on show, from weatherAt, or null if there isn't one.
    setWeather(hour) {
      weather.set(hour);
      redraw();
    },

    // Give one star your attention: it sharpens and the others dim. null for none.
    pointAt(i) {
      attention = i;
      stars.forEach((star, k) => {
        star.sharpGoal = k === i ? 1 : 0;
        star.litGoal = i === null || k === i ? 1 : DIMMED;
      });
      chooseGaps();
      redraw();
    },

    goToStar: (i) => view.goTo(zones[i].x, -zones[i].y, () => heightAt(stars[i].goal)),

    // For the opening of the home page: which stars are lit, and how much of the
    // outline is drawn. Both run from 0 to 1.
    setOpening(lit, outline) {
      stars.forEach((star, i) => (star.lit = star.litGoal = lit[i]));
      drawn.value = outline;
      now.presence = goal.presence;
      redraw();
    },

    // Fade it all while words scroll over it. 1 is fully there.
    fade(share) {
      now.faded = goal.faded = share;
      redraw();
    },

    // The stars near a tap, closest first, counting their whole beams.
    starsNear(x, y, reach = 30) {
      const near = [];
      stars.forEach(({ face }, i) => {
        const top = onScreen(face.position);
        const foot = onScreen(new THREE.Vector3(face.position.x, 0, face.position.z));
        const length = (foot.x - top.x) ** 2 + (foot.y - top.y) ** 2 || 1;
        const along = ((x - top.x) * (foot.x - top.x) + (y - top.y) * (foot.y - top.y)) / length;
        const share = Math.min(1, Math.max(0, along));
        const distance = Math.hypot(x - top.x - share * (foot.x - top.x), y - top.y - share * (foot.y - top.y));
        if (top.visible && distance < reach) near.push({ i, distance });
      });
      return near.sort((a, b) => a.distance - b.distance);
    },

    // Call this after every drawing with each star's place on the screen.
    onDraw(callback) {
      afterDraw = callback;
      redraw();
    },
  };
}
