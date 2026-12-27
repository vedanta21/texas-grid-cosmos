// The colors of the storybook miniature through a day. up is the height of the sun in degrees.
//
// top, middle and low are the sky from the top of the starting view to its bottom. glow is the light
// around the sun, and glowing how strong it is. disc is the sun itself. lightColor and skyLight fall
// on the land and the clouds, see lights.js. cool turns the ground's own colors toward blue, because
// yellow land under blue moonlight would look gray. stars and bloom go from 0 to 1.

const NIGHT = { top: '#0a1346', middle: '#24428e', low: '#121c5a', glow: '#3a4a9c', disc: '#ff8a4a', glowColor: '#8ea6ff', lightColor: '#a3b8f2', skyLight: '#3f59c0', glowing: 0, glowOnLand: 0, cool: 0.3, stars: 1, bloom: 0 };
const DAY = { top: '#1f7fdc', middle: '#86cff8', low: '#48a5e8', glow: '#e9f8ff', disc: '#fffbe6', glowColor: '#fff0c8', lightColor: '#fff1d2', skyLight: '#93b9f0', glowing: 0.45, glowOnLand: 0, cool: 0, stars: 0, bloom: 0.2 };

export const LOOKS = {
  morning: [
    { up: -16, ...NIGHT },
    { up: -7, top: '#22327e', middle: '#7468b6', low: '#333f92', glow: '#f08d9c', disc: '#ff9a6a', glowColor: '#ffb9a2', lightColor: '#5561a6', skyLight: '#7f86cf', glowing: 0.65, glowOnLand: 0.25, cool: 0.3, stars: 0.4, bloom: 0 },
    { up: -0.8, top: '#5674c8', middle: '#dfa3c0', low: '#8478c4', glow: '#ffb58a', disc: '#fff3c9', glowColor: '#ffc09a', lightColor: '#fbab88', skyLight: '#8c82d0', glowing: 1, glowOnLand: 0.9, cool: 0.05, stars: 0, bloom: 0.7 },
    { up: 6, top: '#5a94e0', middle: '#f3c3c4', low: '#9a9bdc', glow: '#ffc894', disc: '#fff8dc', glowColor: '#ffd2a0', lightColor: '#ffd2a6', skyLight: '#8b97de', glowing: 1, glowOnLand: 0.75, cool: 0, stars: 0, bloom: 0.7 },
    { up: 18, top: '#358ee2', middle: '#a9daf6', low: '#62b0ea', glow: '#fff0cc', disc: '#fffbe6', glowColor: '#ffeac0', lightColor: '#ffebc8', skyLight: '#93b6ec', glowing: 0.6, glowOnLand: 0.2, cool: 0, stars: 0, bloom: 0.35 },
    { up: 40, ...DAY },
  ],
  evening: [
    { up: -16, ...NIGHT },
    { up: -9, top: '#121e60', middle: '#4550ac', low: '#1f2c78', glow: '#a45c9f', disc: '#ff6a3a', glowColor: '#c58ad0', lightColor: '#5a72c4', skyLight: '#5a6cc4', glowing: 0.5, glowOnLand: 0.15, cool: 0.35, stars: 0.6, bloom: 0 },
    { up: -5, top: '#232d80', middle: '#7f58b2', low: '#383990', glow: '#ff7466', disc: '#ff6a3a', glowColor: '#ff9c8c', lightColor: '#6a5296', skyLight: '#7d76c8', glowing: 0.85, glowOnLand: 0.5, cool: 0.2, stars: 0.2, bloom: 0.2 },
    { up: -0.8, top: '#3f49a8', middle: '#d8608f', low: '#7a489e', glow: '#ff8a3d', disc: '#fff0a8', glowColor: '#ff9a55', lightColor: '#ff965c', skyLight: '#8264bd', glowing: 1, glowOnLand: 1, cool: 0, stars: 0, bloom: 0.9 },
    { up: 6, top: '#4a74cc', middle: '#f58f86', low: '#9a68b4', glow: '#ffac4e', disc: '#fff6c4', glowColor: '#ffb76a', lightColor: '#ffbb7c', skyLight: '#8478cc', glowing: 1, glowOnLand: 0.9, cool: 0, stars: 0, bloom: 0.8 },
    { up: 18, top: '#3787da', middle: '#b9d4ee', low: '#6aa8e2', glow: '#ffe3a6', disc: '#fffbe0', glowColor: '#ffe0a8', lightColor: '#ffe2b0', skyLight: '#96b0e8', glowing: 0.7, glowOnLand: 0.3, cool: 0, stars: 0, bloom: 0.4 },
    { up: 40, ...DAY },
  ],
};
