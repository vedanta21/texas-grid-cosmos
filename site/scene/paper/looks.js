// The colors of the paper miniature through a day. up is the height of the sun in degrees.
//
// The sky is made of sheets with round holes, one behind the other, around the sun or the moon. ring0
// is the color of the innermost sheet and ring5 of the outermost. deep is how strong their shadows are.
// The rest is as in storybook/looks.js.

const NIGHT = { ring0: '#6f86d6', ring1: '#4d63b4', ring2: '#374a96', ring3: '#27377b', ring4: '#1b2961', ring5: '#121c49', disc: '#ff8a4a', glowColor: '#8ea6ff', lightColor: '#a3b8f2', skyLight: '#4059bd', deep: 0.6, glowOnLand: 0, cool: 0.3, stars: 1 };
const DAY = { ring0: '#fffbe8', ring1: '#d2f4f8', ring2: '#a0e0f6', ring3: '#6cc7f0', ring4: '#40a9e4', ring5: '#218bd4', disc: '#ffc53a', glowColor: '#fff0c8', lightColor: '#fff3da', skyLight: '#a3bff0', deep: 0.5, glowOnLand: 0, cool: 0, stars: 0 };

export const LOOKS = {
  morning: [
    { up: -16, ...NIGHT },
    { up: -7, ring0: '#f7a3a0', ring1: '#c97fb0', ring2: '#8f6cb8', ring3: '#6059ad', ring4: '#3f4694', ring5: '#2a357c', disc: '#ff9a6a', glowColor: '#ffb9a2', lightColor: '#5c68ac', skyLight: '#7f86cf', deep: 0.5, glowOnLand: 0.2, cool: 0.15, stars: 0.4 },
    { up: -0.8, ring0: '#ffe6bc', ring1: '#ffc49a', ring2: '#fb9fa4', ring3: '#d88dc0', ring4: '#9a8cd0', ring5: '#6f7fcb', disc: '#ff6a4a', glowColor: '#ffc09a', lightColor: '#f8a584', skyLight: '#9c90d6', deep: 0.5, glowOnLand: 0.8, cool: 0, stars: 0 },
    { up: 6, ring0: '#fff3d2', ring1: '#ffd9ac', ring2: '#ffb8a6', ring3: '#f0a4c2', ring4: '#b79bdc', ring5: '#7b97e0', disc: '#ff7a4c', glowColor: '#ffd2a0', lightColor: '#ffcfa4', skyLight: '#a2abe4', deep: 0.5, glowOnLand: 0.6, cool: 0, stars: 0 },
    { up: 18, ring0: '#fdf6dc', ring1: '#dcf0ea', ring2: '#b2e0ee', ring3: '#88cbea', ring4: '#60b1e2', ring5: '#4097d6', disc: '#ffc558', glowColor: '#ffeac0', lightColor: '#ffedcc', skyLight: '#a0bbee', deep: 0.5, glowOnLand: 0.15, cool: 0, stars: 0 },
    { up: 40, ...DAY },
  ],
  evening: [
    { up: -16, ...NIGHT },
    { up: -9, ring0: '#c070b0', ring1: '#8a5bb0', ring2: '#5e4ea4', ring3: '#40418f', ring4: '#2a3278', ring5: '#1c2661', disc: '#ff6a3a', glowColor: '#c58ad0', lightColor: '#5a72c4', skyLight: '#5f70c6', deep: 0.5, glowOnLand: 0.1, cool: 0.2, stars: 0.6 },
    { up: -5, ring0: '#ff9a72', ring1: '#ef6f7e', ring2: '#b8549a', ring3: '#7c4a9f', ring4: '#4e4193', ring5: '#33377f', disc: '#ff6a3a', glowColor: '#ff9c8c', lightColor: '#76589c', skyLight: '#7d76c8', deep: 0.5, glowOnLand: 0.45, cool: 0.1, stars: 0.2 },
    { up: -0.8, ring0: '#ffd27a', ring1: '#ffa95e', ring2: '#fb7d5d', ring3: '#d9567a', ring4: '#93468f', ring5: '#563d8e', disc: '#f4442e', glowColor: '#ff9a55', lightColor: '#ff935c', skyLight: '#8d70c6', deep: 0.55, glowOnLand: 0.9, cool: 0, stars: 0 },
    { up: 6, ring0: '#ffe49a', ring1: '#ffc474', ring2: '#ff9d68', ring3: '#ee7579', ring4: '#b8629c', ring5: '#7a5fae', disc: '#ff5b35', glowColor: '#ffb76a', lightColor: '#ffb77e', skyLight: '#9b8bd8', deep: 0.55, glowOnLand: 0.8, cool: 0, stars: 0 },
    { up: 18, ring0: '#fff4d0', ring1: '#fbe6c2', ring2: '#d9e0dc', ring3: '#a3cde6', ring4: '#70afe0', ring5: '#4a93d4', disc: '#ffce5c', glowColor: '#ffe0a8', lightColor: '#ffe4b6', skyLight: '#a0b4ea', deep: 0.5, glowOnLand: 0.25, cool: 0, stars: 0 },
    { up: 40, ...DAY },
  ],
};
