// The clouds of the paper miniature: four sheets with scalloped edges, one above the other with a
// little air between them. High, thin clouds are long strips with round ends.

import * as THREE from 'three';
import { seededRandom } from '../../js/random.js';
import { FINISH } from '../finish.js';
import { LIGHTS } from '../lights.js';
import { PRECISE } from '../pass.js';
import { CAST, NOTHING, PLACES } from '../shadows.js';
import { DEFINES, PAPER } from './land.js';

const SHAPES = 8;
const THICK = 0.04; // of a sheet, for a cloud that's 1 wide
const APART = 0.088; // from one sheet to the next
const rest = () => new Promise((done) => setTimeout(done));

const CLOUD = /* glsl */ `
  in vec3 position;
  in vec2 way; // which way a cut edge looks. On the flat top it's 0, 0
  in float share; // 0 on the lowest sheet and 1 on the highest
  in vec4 spot;  // where it is and how wide
  in vec4 build; // which way it's turned (its cosine and sine), how tall it is, and how much rain it carries
  vec3 turnedBy(vec3 p, vec2 way) { return vec3(p.x * way.x - p.z * way.y, p.y, p.x * way.y + p.z * way.x); }
  vec3 placed() { return turnedBy(position * vec3(1.0, build.z, 1.0), build.xy) * spot.w + spot.xyz; }
`;
const VERTEX = /* glsl */ `
  ${CLOUD}
  uniform mat4 viewMatrix, projectionMatrix;
  out vec3 world;
  out vec2 facing, own;
  out vec2 more; // how high up its sheet is, and how much rain the cloud carries
  void main() {
    world = placed();
    facing = turnedBy(vec3(way.x, 0.0, way.y), build.xy).xz;
    own = position.xz;
    more = vec2(share, build.w);
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }`;
const FRAGMENT = /* glsl */ `
  in vec3 world;
  in vec2 facing, own, more;
  out vec4 shown;
  ${LIGHTS}
  ${PAPER}
  ${FINISH}
  void main() {
    // From tinted paper at the bottom to white at the top. A rain cloud is cut from gray blue paper.
    vec3 white = mix(vec3(0.8, 0.86, 0.97), vec3(1.0, 0.985, 0.95), more.x);
    white = mix(white, mix(vec3(0.4, 0.47, 0.68), vec3(0.76, 0.81, 0.92), more.x), more.y * 0.8);
    bool cut = dot(facing, facing) > 0.1;
    vec3 light = cut ? onEdge(white * 0.96, world, facing) : onTop(white * fibers(own * 1.4), world, 9.0);
    light = mix(light, white * (lightHere(world) * 0.8 + skyHere(world) * 0.5), 0.34); // light shines through a cloud, so its shade is never dark
    shown = vec4(grained(finish(light)), 1.0);
  }`;
const CLOUD_CAST = /* glsl */ `
  ${CLOUD}
  ${PLACES}
  ${CAST}
  void main() { gl_Position = inShadowMap(placed()); }`;

// Joins several sheets into one shape. Each piece is [sheet, share]
function joined(pieces) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pieces.flatMap(([{ position }]) => position), 3));
  geometry.setAttribute('way', new THREE.Float32BufferAttribute(pieces.flatMap(([{ way }]) => way), 2));
  geometry.setAttribute('share', new THREE.Float32BufferAttribute(pieces.flatMap(([{ way }, share]) => new Array(way.length / 2).fill(share)), 1));
  return geometry;
}

// One sheet with a cut edge. outline goes around it once: [x, z, and which way the edge looks there].
// The middle has to see every point of the outline.
function sheetOf([middleX, middleZ], outline, high, thick) {
  const [position, way] = [[], []];
  const put = (x, y, z, wayX = 0, wayZ = 0) => {
    position.push(x, y, z);
    way.push(wayX, wayZ);
  };
  const top = high + thick;
  outline.forEach(([x, z, wayX, wayZ], i) => {
    const [x2, z2, wayX2, wayZ2] = outline[(i + 1) % outline.length];
    put(middleX, top, middleZ);
    put(x, top, z);
    put(x2, top, z2);
    for (const [first, y] of [[1, top], [0, top], [0, high], [1, top], [0, high], [1, high]]) first ? put(x, y, z, wayX, wayZ) : put(x2, y, z2, wayX2, wayZ2);
  });
  return { position, way };
}

// The outside of a few overlapping circles, as seen from a spot within them
function around([middleX, middleZ], circles, count) {
  return Array.from({ length: count }, (_, i) => {
    const angle = (i / count) * 2 * Math.PI;
    const [east, south] = [Math.cos(angle), Math.sin(angle)];
    let farthest = [0, null];
    for (const circle of circles) {
      const [offX, offZ] = [circle[0] - middleX, circle[1] - middleZ];
      const along = offX * east + offZ * south;
      const rest = circle[2] ** 2 - offX ** 2 - offZ ** 2 + along ** 2;
      if (rest >= 0 && along + Math.sqrt(rest) > farthest[0]) farthest = [along + Math.sqrt(rest), circle];
    }
    const [far, [x, z, r]] = farthest;
    const spot = [middleX + east * far, middleZ + south * far];
    return [...spot, (spot[0] - x) / r, (spot[1] - z) / r];
  });
}

function pile(seed, count) {
  const random = seededRandom(seed);
  const between = (from, to) => from + (to - from) * random();
  const lean = between(-0.14, 0.14);
  const SHEETS = 4;
  return joined(Array.from({ length: SHEETS }, (_, i) => {
    const share = i / (SHEETS - 1);
    const long = 0.4 * (1 - share * 0.72); // how far from the middle its circles sit
    const large = 0.185 - 0.055 * share;
    const middle = lean * share;
    const scallops = [7, 6, 4, 3][i];
    const circles = [[middle, 0, large * 1.05]];
    for (let j = 0; j < scallops; j++) {
      const angle = ((j + between(-0.18, 0.18)) / scallops) * 2 * Math.PI + seed;
      circles.push([middle + Math.cos(angle) * long, Math.sin(angle) * long * 0.42, large * between(0.82, 1.12)]);
    }
    return [sheetOf([middle, 0], around([middle, 0], circles, count), i * APART, THICK), share];
  }));
}

function strips(seed) {
  const random = seededRandom(seed);
  return joined(Array.from({ length: 3 }, (_, i) => {
    const [middle, half, y] = [(random() - 0.5) * 0.4, 0.17 + random() * 0.16, (1 - i) * 0.075];
    const wide = 0.017 + 0.007 * random();
    const outline = Array.from({ length: 24 }, (_, j) => { // two round ends, with straight sides between them
      const angle = ((j + 0.5) / 24) * 2 * Math.PI;
      const [east, south] = [Math.cos(angle), Math.sin(angle)];
      return [middle + Math.sign(east) * half + east * wide, y + south * wide, east, south];
    });
    return [sheetOf([middle, y], outline, i * 0.02, 0.012), 0.75];
  }));
}

export async function createClouds(field, lights, { small, signal }) {
  const material = (vertex, fragment, options) => new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: PRECISE + vertex, fragmentShader: PRECISE + fragment, uniforms: lights.uniforms, defines: DEFINES, side: THREE.DoubleSide, ...options });
  const looks = { body: material(VERTEX, FRAGMENT), cast: material(CLOUD_CAST, NOTHING, { colorWrite: false }) };
  const groups = [];
  for (let i = 0; i < SHAPES; i++) {
    for (const isHigh of [false, true]) {
      const geometry = isHigh ? strips(90 + i) : pile(1836 + i * 7, small ? 72 : 144);
      const members = field.clouds.filter((cloud) => (cloud.kind === 'high') === isHigh && cloud.variant === i);
      for (const name of ['spot', 'build']) {
        const attribute = new THREE.InstancedBufferAttribute(new Float32Array(members.length * 4), 4);
        attribute.setUsage(THREE.DynamicDrawUsage);
        geometry.setAttribute(name, attribute);
      }
      geometry.instanceCount = 0;
      groups.push({ geometry, members, isHigh });
    }
    await rest(); // so the page never stands still for long
    signal?.throwIfAborted();
  }

  const meshes = [];
  const add = (scene, geometry, look) => {
    const mesh = new THREE.Mesh(geometry, look);
    mesh.frustumCulled = false;
    meshes.push(mesh);
    scene.add(mesh);
  };
  return {
    addTo: (scene) => groups.forEach(({ geometry }) => add(scene, geometry, looks.body)),
    addShadowsTo: (scene) => groups.filter(({ isHigh }) => !isHigh).forEach(({ geometry }) => add(scene, geometry, looks.cast)),
    // arrived goes from 0 to 1 while the weather comes in
    update(arrived) {
      for (const { geometry, members, isHigh } of groups) {
        const { spot, build } = geometry.attributes;
        let count = 0;
        for (const cloud of members) {
          const size = cloud.size * arrived;
          if (size < 0.02) continue;
          const turn = (cloud.turn - 0.5) * (isHigh ? 0.2 : 0.7);
          const tall = isHigh ? 1 : cloud.kind === 'mid' ? 0.55 : 0.9 + 0.55 * cloud.wet;
          spot.setXYZW(count, cloud.x, cloud.y + 0.1, cloud.z, size);
          build.setXYZW(count, Math.cos(turn), Math.sin(turn), tall, Math.min(1, cloud.wet * 1.5));
          count++;
        }
        geometry.instanceCount = count;
        for (const mesh of meshes) if (mesh.geometry === geometry) mesh.visible = count > 0;
        spot.needsUpdate = build.needsUpdate = true;
      }
    },
    dispose() {
      for (const { geometry } of groups) geometry.dispose();
      for (const look of Object.values(looks)) look.dispose();
    },
  };
}
