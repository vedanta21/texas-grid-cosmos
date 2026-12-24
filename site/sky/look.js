// Reads the visual settings from tokens.css, so the look can be tuned there
// without touching any drawing code.

const styles = getComputedStyle(document.documentElement);
const read = (name) => styles.getPropertyValue(name).trim();

export const number = (name) => Number.parseFloat(read(name));
export const numbers = (name) => read(name).split(/\s+/).map(Number);

// A color like #3be3a4 as three numbers from 0 to 1.
export function color(name) {
  const hex = read(name);
  return [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255);
}
