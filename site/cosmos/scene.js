// Draws the 3D scene: the sky, Texas, and a star for each load zone.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { watchSize, whenLeaving } from '../js/leaving.js';
import { brightnessAt, colorAt, gapGlow, heightAt, hexToRgb, squeeze } from '../js/scale.js';
import * as shaders from './shaders.js';

const GROUND_SIZE = 16; // wide enough for Texas (11 by 11) and its glow
const GAP_COLOR = '#5fe8b8'; // green, which no star ever is
const VIEW_ANGLE = 34; // degrees the camera sees from top to bottom
const START_DIRECTION = new THREE.Vector3(0.04, 0.74, 1).normalize();

// Things that glow add their light to what's behind them, in any order.
const GLOWING = { blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, transparent: true };

export function createScene(canvas, zones, texas, motion, signal) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(VIEW_ANGLE, 1, 0.1, 200);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.screenSpacePanning = false; // panning slides along the ground
  controls.minDistance = 4;
  controls.maxDistance = 80;
  controls.minPolarAngle = 0.12;
  controls.maxPolarAngle = 1.4; // stop just above the ground
  controls.zoomToCursor = true;

  const time = { value: 0 };
  const pixelRatio = { value: 1 };
  const light = {
    starPlace: { value: zones.map((zone) => new THREE.Vector2(zone.x, -zone.y)) },
    starColor: { value: zones.map(() => new THREE.Vector3()) },
    starGlow: { value: zones.map(() => 0) },
  };

  const skyPicture = addSky(renderer, scene, time, pixelRatio);
  const landPicture = addGround(renderer, scene, texas, light);
  const outline = addOutline(scene, texas);
  const stars = zones.map((zone) => addStar(scene, zone));
  const gaps = addGapLines(scene, stars);

  let glide = 6; // how quickly stars move to a new price
  let changed = true; // does anything need drawing again?
  let insets = { top: 0, right: 0, bottom: 0, left: 0 };
  const shift = { x: 0, y: 0 };
  let size = { width: 1, height: 1 };
  let touched = false; // has the viewer moved the camera?
  let afterDraw = () => {};

  // A plain click also starts and ends a "move", so wait for a real change.
  let holding = false;
  controls.addEventListener('start', () => (holding = true));
  controls.addEventListener('end', () => (holding = false));
  controls.addEventListener('change', () => {
    changed = true;
    if (holding) touched = true;
  });

  function resize() {
    size = { width: canvas.clientWidth, height: canvas.clientHeight };
    pixelRatio.value = Math.min(window.devicePixelRatio, 2);
    renderer.setPixelRatio(pixelRatio.value);
    renderer.setSize(size.width, size.height, false);
    outline.material.resolution.set(size.width, size.height);
    gaps.screen.set(size.width, size.height);
    camera.aspect = size.width / size.height;
    changed = true;
  }

  // How far back to stand so all of Texas fits in the free part of the screen.
  function fittingDistance() {
    const freeWidth = Math.max(200, size.width - insets.left - insets.right);
    const freeHeight = Math.max(200, size.height - insets.top - insets.bottom);
    const perUnit = Math.min(freeWidth / 12.4, freeHeight / 9.2); // pixels for each map unit
    return size.height / perUnit / (2 * Math.tan(THREE.MathUtils.degToRad(VIEW_ANGLE / 2)));
  }

  function resetView() {
    touched = false;
    controls.target.set(0, 0.9, 0); // halfway from the tallest star to the southern tip
    camera.position.copy(START_DIRECTION).multiplyScalar(fittingDistance()).add(controls.target);
    controls.update();
    changed = true;
  }

  // Tell the scene which edges are covered by words and buttons.
  function setInsets(next) {
    insets = { ...insets, ...next };
    changed = true;
  }

  function moveStars(seconds) {
    const step = motion.reduced ? 1 : 1 - Math.exp(-seconds * glide);
    let moving = false;
    stars.forEach((item, i) => {
      const gap = item.target - item.level;
      if (gap === 0) return;
      moving = true;
      item.level = Math.abs(gap) < 0.002 ? item.target : item.level + gap * step;
      shapeStar(item, i);
    });
    return gaps.follow(step) || moving;
  }

  function shapeStar(item, i) {
    const color = colorAt(item.level);
    const glow = item.known ? brightnessAt(item.level) : 0.1;
    const height = heightAt(item.level);
    item.beam.uniforms.height.value = height;
    item.sprite.position.y = height;
    for (const part of [item.beam, item.face]) {
      part.uniforms.color.value.fromArray(color);
      part.uniforms.glow.value = glow;
    }
    item.face.uniforms.size.value = 0.42 + glow * 0.95;
    light.starColor.value[i].fromArray(color);
    light.starGlow.value[i] = glow;
  }

  // Keep Texas centered in the free space. Until you move the camera yourself,
  // also keep it at a distance where everything fits.
  function moveView(seconds) {
    const step = motion.reduced ? 1 : 1 - Math.exp(-seconds * 7);
    const goal = { x: (insets.right - insets.left) / 2, y: (insets.bottom - insets.top) / 2 };
    const moving = Math.abs(goal.x - shift.x) + Math.abs(goal.y - shift.y) > 0.2;
    shift.x = moving ? shift.x + (goal.x - shift.x) * step : goal.x;
    shift.y = moving ? shift.y + (goal.y - shift.y) * step : goal.y;
    camera.setViewOffset(size.width, size.height, shift.x, shift.y, size.width, size.height);

    if (touched) return moving;
    const distance = camera.position.distanceTo(controls.target);
    const left = fittingDistance() - distance;
    if (Math.abs(left) < 0.01) return moving;
    camera.position.sub(controls.target).setLength(distance + left * step).add(controls.target);
    return true;
  }

  let last = performance.now();
  function frame(now) {
    const seconds = Math.min(0.1, (now - last) / 1000);
    last = now;
    controls.enableDamping = !motion.reduced;
    controls.update();
    const busy = [moveStars(seconds), moveView(seconds)].some(Boolean);

    // With reduced motion the sky holds still, so only draw when something changed.
    if (busy || changed || !motion.reduced) {
      changed = false;
      if (!motion.reduced) time.value += seconds;
      renderer.render(scene, camera);
      afterDraw(stars.map((item) => onScreen(item.sprite.position)));
    }
  }

  const point = new THREE.Vector3();
  function onScreen(position) {
    point.copy(position).project(camera);
    return {
      x: ((point.x + 1) / 2) * size.width,
      y: ((1 - point.y) / 2) * size.height,
      visible: point.z < 1,
    };
  }

  // The star nearest to a tap, counting its whole beam. Null if none is close.
  function starNear(x, y) {
    let best = null;
    let closest = 30;
    stars.forEach((item, i) => {
      const top = onScreen(item.sprite.position);
      const foot = onScreen(new THREE.Vector3(item.sprite.position.x, 0, item.sprite.position.z));
      const length = (foot.x - top.x) ** 2 + (foot.y - top.y) ** 2 || 1;
      const along = ((x - top.x) * (foot.x - top.x) + (y - top.y) * (foot.y - top.y)) / length;
      const share = Math.min(1, Math.max(0, along));
      const distance = Math.hypot(x - top.x - share * (foot.x - top.x), y - top.y - share * (foot.y - top.y));
      if (top.visible && distance < closest) {
        closest = distance;
        best = i;
      }
    });
    return best;
  }

  watchSize(canvas, resize, signal);
  resize();
  resetView();
  renderer.setAnimationLoop(frame);

  // The graphics card keeps everything we send it until we say to let go.
  whenLeaving(signal, () => {
    renderer.setAnimationLoop(null);
    controls.dispose();
    scene.traverse((item) => {
      item.geometry?.dispose();
      item.material?.dispose();
    });
    skyPicture.dispose();
    landPicture.dispose();
    renderer.dispose();
    renderer.forceContextLoss(); // browsers allow only a few 3D views at once
  });

  return {
    canvas,
    setInsets,
    resetView,
    starNear,
    setPrices(prices, quick) {
      glide = quick ? 16 : 5;
      prices.forEach((price, i) => {
        stars[i].known = price !== null;
        stars[i].target = price === null ? 0 : squeeze(price);
        shapeStar(stars[i], i);
      });
      gaps.setPrices(prices);
      changed = true;
    },
    choose(chosen) {
      stars.forEach((item, i) => (item.face.uniforms.chosen.value = i === chosen ? 1 : 0));
      changed = true;
    },
    onDraw(callback) {
      afterDraw = callback;
      changed = true;
    },
  };
}

function addSky(renderer, scene, time, pixelRatio) {
  const band = new THREE.Vector3(-0.5, 0.82, -0.35).normalize();
  const ball = new THREE.SphereGeometry(10, 48, 32);

  const picture = new THREE.WebGLCubeRenderTarget(1024);
  const paint = new THREE.ShaderMaterial({
    vertexShader: shaders.paintSky.vertex,
    fragmentShader: shaders.paintSky.fragment,
    uniforms: { band: { value: band } },
    side: THREE.BackSide,
  });
  new THREE.CubeCamera(0.1, 100, picture).update(renderer, new THREE.Scene().add(new THREE.Mesh(ball, paint)));
  paint.dispose();

  const sky = new THREE.Mesh(
    ball,
    new THREE.ShaderMaterial({
      vertexShader: shaders.showSky.vertex,
      fragmentShader: shaders.showSky.fragment,
      uniforms: { sky: { value: picture.texture } },
      side: THREE.BackSide,
      depthTest: false,
      depthWrite: false,
    }),
  );
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  scene.add(sky);

  // Background stars are decoration, scattered by chance and thicker near the
  // Milky Way. The same starting number gives the same sky every visit.
  const random = repeatableRandom(1845);
  const count = 15000;
  const places = [];
  const sizes = [];
  const shines = [];
  const phases = [];
  const place = new THREE.Vector3();
  while (sizes.length < count) {
    place.set(random() * 2 - 1, random() * 2 - 1, random() * 2 - 1);
    if (place.lengthSq() > 1 || place.lengthSq() < 0.01) continue;
    place.normalize();
    if (random() > 0.3 + 0.7 * Math.exp(-(place.dot(band) ** 2) / 0.04)) continue;
    const bright = random() ** 9;
    places.push(place.x * 10, place.y * 10, place.z * 10);
    sizes.push(1.2 + random() * 0.5 + bright * 2.2);
    shines.push(0.16 + random() * 0.34 + bright * 0.5);
    phases.push(random() * 40);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(places, 3));
  geometry.setAttribute('size', new THREE.Float32BufferAttribute(sizes, 1));
  geometry.setAttribute('shine', new THREE.Float32BufferAttribute(shines, 1));
  geometry.setAttribute('phase', new THREE.Float32BufferAttribute(phases, 1));
  const points = new THREE.Points(
    geometry,
    new THREE.ShaderMaterial({
      vertexShader: shaders.backgroundStars.vertex,
      fragmentShader: shaders.backgroundStars.fragment,
      uniforms: { time, pixelRatio },
      ...GLOWING,
    }),
  );
  points.frustumCulled = false;
  points.renderOrder = -9;
  scene.add(points);
  return picture;
}

function addGround(renderer, scene, texas, light) {
  const picture = new THREE.CanvasTexture(paintTexas(texas));
  picture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const plane = new THREE.PlaneGeometry(GROUND_SIZE, GROUND_SIZE).rotateX(-Math.PI / 2);
  const defines = { STARS: light.starPlace.value.length };

  const land = new THREE.Mesh(
    plane,
    new THREE.ShaderMaterial({
      vertexShader: shaders.ground.vertex,
      fragmentShader: shaders.ground.fragment,
      uniforms: { picture: { value: picture }, ...light },
      defines,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      // Cover what's behind the land, and add glow on top of it.
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    }),
  );
  land.renderOrder = 0;
  scene.add(land);

  const corners = texas.counties.flatMap(([x1, y1, x2, y2]) => [x1, 0, -y1, x2, 0, -y2]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(corners, 3));
  const lines = new THREE.LineSegments(
    geometry,
    new THREE.ShaderMaterial({
      vertexShader: shaders.countyLines.vertex,
      fragmentShader: shaders.countyLines.fragment,
      uniforms: light,
      defines,
      ...GLOWING,
    }),
  );
  lines.renderOrder = 1;
  scene.add(lines);
  return picture;
}

// Paint the land in red and the outline's glow in green. The graphics card
// reads them as two separate layers.
function paintTexas(texas) {
  const pixels = 2048;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = pixels;
  const pen = canvas.getContext('2d');
  const toPixel = (value) => (value / GROUND_SIZE + 0.5) * pixels;

  const shape = new Path2D();
  for (const ring of texas.outline) {
    ring.forEach(([x, y], i) => shape[i ? 'lineTo' : 'moveTo'](toPixel(x), toPixel(-y)));
    shape.closePath();
  }

  pen.fillStyle = '#000';
  pen.fillRect(0, 0, pixels, pixels);
  pen.globalCompositeOperation = 'lighter';
  pen.fillStyle = '#f00';
  pen.fill(shape);
  pen.lineJoin = 'round';

  // Draw the outline off the edge of the canvas so only its soft shadow lands
  // on it. Three shadows, wide to narrow, add up to a glow.
  pen.translate(-2 * pixels, 0);
  pen.shadowOffsetX = 2 * pixels;
  pen.strokeStyle = '#000';
  for (const [blur, width, strength] of [[260, 90, 0.34], [90, 34, 0.4], [26, 11, 0.62]]) {
    pen.shadowBlur = blur;
    pen.shadowColor = `rgb(0 255 0 / ${strength})`;
    pen.lineWidth = width;
    pen.stroke(shape);
  }
  return canvas;
}

function addOutline(scene, texas) {
  const corners = [];
  for (const ring of texas.outline) {
    for (let i = 1; i < ring.length; i++) {
      corners.push(ring[i - 1][0], 0, -ring[i - 1][1], ring[i][0], 0, -ring[i][1]);
    }
  }
  const outline = new LineSegments2(
    new LineSegmentsGeometry().setPositions(corners),
    new LineMaterial({ color: '#b9d3ff', linewidth: 1.5, depthTest: false }),
  );
  outline.renderOrder = 2;
  scene.add(outline);
  return outline;
}

function addStar(scene, zone) {
  const beam = new THREE.ShaderMaterial({
    vertexShader: shaders.beam.vertex,
    fragmentShader: shaders.beam.fragment,
    uniforms: {
      height: { value: 0 },
      width: { value: 0.16 },
      color: { value: new THREE.Vector3() },
      glow: { value: 0 },
    },
    side: THREE.DoubleSide,
    ...GLOWING,
  });
  const face = new THREE.ShaderMaterial({
    vertexShader: shaders.star.vertex,
    fragmentShader: shaders.star.fragment,
    uniforms: {
      size: { value: 0 },
      color: { value: new THREE.Vector3() },
      glow: { value: 0 },
      chosen: { value: 0 },
    },
    ...GLOWING,
  });

  const post = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), beam);
  const sprite = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), face);
  for (const mesh of [post, sprite]) {
    mesh.position.set(zone.x, 0, -zone.y);
    mesh.frustumCulled = false; // the shaders move it, so don't guess if it's visible
    scene.add(mesh);
  }
  post.renderOrder = 4;
  sprite.renderOrder = 5;
  return { beam, face, sprite, level: 0, target: 0, known: false };
}

// One line for every pair of stars: 28 lines for 8 stars.
function addGapLines(scene, stars) {
  const pairs = stars.flatMap((_, i) => stars.slice(i + 1).map((_, k) => ({ a: i, b: i + 1 + k, glow: 0, target: 0 })));

  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const from = new THREE.InstancedBufferAttribute(new Float32Array(pairs.length * 3), 3);
  const to = new THREE.InstancedBufferAttribute(new Float32Array(pairs.length * 3), 3);
  const glow = new THREE.InstancedBufferAttribute(new Float32Array(pairs.length), 1);
  geometry.setAttribute('from', from);
  geometry.setAttribute('to', to);
  geometry.setAttribute('glow', glow);

  const screen = new THREE.Vector2(1, 1);
  const lines = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      vertexShader: shaders.gapLine.vertex,
      fragmentShader: shaders.gapLine.fragment,
      uniforms: { screen: { value: screen }, color: { value: new THREE.Vector3(...hexToRgb(GAP_COLOR)) } },
      side: THREE.DoubleSide,
      ...GLOWING,
      // Where lines cross, keep the brighter one. Adding up 28 lines would
      // turn them white when you look from the side.
      blending: THREE.CustomBlending,
      blendEquation: THREE.MaxEquation,
    }),
  );
  lines.frustumCulled = false;
  lines.renderOrder = 3;
  scene.add(lines);

  return {
    screen,
    setPrices(prices) {
      for (const pair of pairs) pair.target = gapGlow(prices[pair.a], prices[pair.b]);
    },
    // Keep each line's ends on its two stars while they move.
    follow(step) {
      let moving = false;
      pairs.forEach((pair, i) => {
        const left = pair.target - pair.glow;
        if (left !== 0) moving = true;
        pair.glow = Math.abs(left) < 0.004 ? pair.target : pair.glow + left * step;
        from.setXYZ(i, ...stars[pair.a].sprite.position);
        to.setXYZ(i, ...stars[pair.b].sprite.position);
        glow.setX(i, pair.glow);
      });
      from.needsUpdate = to.needsUpdate = glow.needsUpdate = true;
      return moving;
    },
  };
}

function repeatableRandom(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
