// The clouds of the storybook miniature: plump and white with soft blue shade, like in an animated
// film. High, thin clouds are a few swift brush strokes.

import * as THREE from 'three';
import { seededRandom } from '../../js/random.js';
import { FINISH } from '../finish.js';
import { LIGHTS } from '../lights.js';
import { PRECISE } from '../pass.js';
import { CAST, NOTHING, PLACES } from '../shadows.js';
import { sculpt } from './sculpt.js';

const SHAPES = 8;
const rest = () => new Promise((done) => setTimeout(done));

const CLOUD = /* glsl */ `
  in vec3 position, normal;
  in float open;
  in vec4 spot;  // where it is and how wide
  in vec4 build; // which way it's turned (its cosine and sine), how tall it is, and how much rain it carries
  vec3 turnedBy(vec3 p, vec2 way) { return vec3(p.x * way.x - p.z * way.y, p.y, p.x * way.y + p.z * way.x); }
  vec3 placed() { return turnedBy(position * vec3(1.0, build.z, 1.0), build.xy) * spot.w + spot.xyz; }
`;
const VERTEX = /* glsl */ `
  ${CLOUD}
  uniform mat4 viewMatrix, projectionMatrix;
  ${LIGHTS}
  out vec3 world, facing;
  out vec3 more; // how open the spot is, how high up the cloud, and how much rain it carries
  flat out float shade; // 1 in full light, and less when other clouds stand in it
  void main() {
    world = placed();
    facing = turnedBy(normalize(normal / vec3(1.0, build.z, 1.0)), build.xy);
    more = vec3(open, clamp(position.y / 0.42, 0.0, 1.0), build.w);
    // One amount for the whole cloud. The edge of another cloud's shadow would smear across its steep sides.
    shade = 0.0;
    for (int i = 0; i < 6; i++) {
      float turn = float(i) * 1.0472 + 0.4;
      shade += lightAt(spot.xyz + vec3(cos(turn) * 0.32, 0.3 * build.z, sin(turn) * 0.2) * spot.w + toLight * spot.w * 0.75, 12.0, 0.02) / 6.0;
    }
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }`;
const FRAGMENT = /* glsl */ `
  in vec3 world, facing;
  in vec3 more;
  flat in float shade;
  out vec4 shown;
  uniform vec3 cameraPosition;
  ${LIGHTS}
  ${FINISH}
  void main() {
    vec3 normal = normalize(facing);
    vec3 look = normalize(world - cameraPosition);
    float open = more.x, high = more.y, wet = more.z;
    float turned = dot(normal, toLight);
    // Light sinks into a cloud and comes out again a little farther on, so its shade begins late. Under a
    // high sun that leaves white clouds with blue undersides.
    float late = 0.34 * smoothstep(0.45, 0.95, toLight.y);
    float lit = smoothstep(-0.3 - late, 0.34 - late, turned) * mix(0.45, 1.0, shade) * mix(0.35, 1.0, open);
    vec3 white = mix(vec3(1.0, 0.985, 0.96), vec3(0.56, 0.62, 0.76), wet * 0.7);
    vec3 shadow = skyHere(world) * mix(0.72, 1.2, high) * mix(0.6, 1.08, open);
    vec3 light = lightHere(world) * lit * 1.08 + shadow * mix(1.0, 0.2, lit);
    // The sun behind a cloud lines its edge with light
    float edge = pow(1.0 - abs(dot(normal, look)), 3.0) * smoothstep(-0.3, 0.9, dot(look, toLight));
    light += lightHere(world) * edge * 0.75 * shade;
    shown = vec4(grained(finish(white * light)), 1.0);
  }`;
const CLOUD_CAST = /* glsl */ `
  ${CLOUD}
  ${PLACES}
  ${CAST}
  void main() { gl_Position = inShadowMap(placed()); }`;

const STROKES_FRAGMENT = /* glsl */ `
  in vec3 world, facing;
  in vec3 more;
  out vec4 shown;
  ${LIGHTS}
  ${FINISH}
  void main() {
    vec3 light = lightHere(world) * 0.62 + skyHere(world) * 0.55;
    float cover = 0.8;
    shown = vec4(finish(light) * cover, cover);
  }`;

// Four or five long strokes next to each other, pointed at both ends and slightly bent
function strokes(seed) {
  const random = seededRandom(seed);
  const [positions, index] = [[], []];
  const count = 4 + (seed % 2);
  const STEPS = 22;
  for (let i = 0; i < count; i++) {
    const [middle, half] = [(random() - 0.5) * 0.45, 0.2 + random() * 0.3];
    const [side, wide, bend] = [(i - (count - 1) / 2) * 0.062, 0.016 + random() * 0.014, 0.05 + random() * 0.05];
    for (let j = 0; j <= STEPS; j++) {
      const along = (j / STEPS) * 2 - 1;
      const width = wide * (1 - along * along) ** 0.8 * (1.25 + along * 0.5);
      const [x, z] = [middle + along * half, side + bend * along * along * Math.sign(side || 1) + 0.03 * Math.sin(along * 3 + i)];
      const first = positions.length / 3;
      positions.push(x, 0, z - width, x, 0, z + width);
      if (j) index.push(first - 2, first - 1, first, first, first - 1, first + 1);
    }
  }
  const points = positions.length / 3;
  return { positions: new Float32Array(positions), normals: Float32Array.from({ length: points * 3 }, (_, i) => (i % 3 === 1 ? 1 : 0)), open: new Float32Array(points).fill(1), index: new Uint32Array(index) };
}

export async function createClouds(field, lights, { small, signal }) {
  const groups = [];
  const uniforms = lights.uniforms;
  const material = (vertex, fragment, options) => new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: PRECISE + vertex, fragmentShader: PRECISE + fragment, uniforms, ...options });
  const looks = {
    body: material(VERTEX, FRAGMENT),
    cast: material(CLOUD_CAST, NOTHING, { side: THREE.DoubleSide, colorWrite: false }),
    strokes: material(VERTEX, STROKES_FRAGMENT, { side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }),
  };

  function group(shape, members, isHigh) {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(shape.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(shape.normals, 3));
    geometry.setAttribute('open', new THREE.BufferAttribute(shape.open, 1));
    geometry.setIndex(new THREE.BufferAttribute(shape.index, 1));
    for (const name of ['spot', 'build']) {
      const attribute = new THREE.InstancedBufferAttribute(new Float32Array(members.length * 4), 4);
      attribute.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, attribute);
    }
    geometry.instanceCount = 0;
    groups.push({ geometry, members, isHigh });
  }
  for (let i = 0; i < SHAPES; i++) {
    const shape = sculpt(1836 + i * 7, small ? 0.034 : 0.021);
    group(shape, field.clouds.filter((cloud) => cloud.kind !== 'high' && cloud.variant === i), false);
    group(strokes(90 + i), field.clouds.filter((cloud) => cloud.kind === 'high' && cloud.variant === i), true);
    await rest(); // so the page never stands still for long
    signal?.throwIfAborted();
  }

  const meshes = [];
  const add = (scene, geometry, look, order) => {
    const mesh = new THREE.Mesh(geometry, look);
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    meshes.push(mesh);
    scene.add(mesh);
  };
  return {
    addTo: (scene) => groups.forEach(({ geometry, isHigh }) => add(scene, geometry, isHigh ? looks.strokes : looks.body, isHigh ? 3 : 2)),
    addShadowsTo: (scene) => groups.filter(({ isHigh }) => !isHigh).forEach(({ geometry }) => add(scene, geometry, looks.cast, 0)),
    // arrived goes from 0 to 1 while the weather comes in
    update(arrived) {
      for (const { geometry, members, isHigh } of groups) {
        const [spot, build] = [geometry.attributes.spot, geometry.attributes.build];
        let count = 0;
        for (const cloud of members) {
          const size = cloud.size * arrived;
          if (size < 0.02) continue;
          const turn = isHigh ? -0.35 + (cloud.turn - 0.5) * 0.5 : (cloud.turn - 0.5) * 1.5;
          const tall = isHigh ? 1 : cloud.kind === 'mid' ? 0.5 : 0.92 + 0.3 * cloud.own + 0.55 * cloud.wet;
          spot.setXYZW(count, cloud.x, cloud.y, cloud.z, size);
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
