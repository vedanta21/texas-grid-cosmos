// One full-screen drawing: a fragment shader that fills a picture.

import * as THREE from 'three';

const camera = new THREE.Camera();
const triangle = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));

const VERTEX = /* glsl */ `
  in vec3 position;
  out vec2 at; // from 0 to 1 across the picture
  void main() {
    at = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }`;

export const PRECISE = /* glsl */ `
  precision highp float;
  precision highp sampler3D;
`;

export function createPass(fragment, uniforms, options = {}) {
  const scene = new THREE.Scene();
  const mesh = new THREE.Mesh(
    triangle,
    new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: PRECISE + VERTEX,
      fragmentShader: PRECISE + fragment,
      uniforms,
      depthTest: false,
      depthWrite: false,
      ...options,
    }),
  );
  mesh.frustumCulled = false;
  scene.add(mesh);
  scene.matrixAutoUpdate = scene.matrixWorldAutoUpdate = false;
  return {
    scene,
    camera,
    uniforms: mesh.material.uniforms,
    draw(renderer, target, layer) {
      renderer.setRenderTarget(target, layer);
      renderer.render(scene, camera);
    },
    dispose: () => mesh.material.dispose(),
  };
}

// A picture to draw into, with soft (half float) numbers so slow changes have no steps
export const picture = ([width, height], options = {}) => new THREE.WebGLRenderTarget(width, height, {
  type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, ...options,
});

// A small grid of numbers from JavaScript
export function grid(data, width, height, options = {}) {
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  Object.assign(texture, options);
  texture.needsUpdate = true;
  return texture;
}
