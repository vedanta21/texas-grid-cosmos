// Keeps things in this browser for next time. Some browsers refuse to store anything, and then
// they're only remembered until the page closes.

const remembered = new Map();

// What was kept under this name, or null if nothing was. Something that can't be read comes
// back as undefined, because it's not the same as nothing.
export function read(name) {
  if (remembered.has(name)) return JSON.parse(remembered.get(name));
  let text = null;
  try {
    text = localStorage.getItem(name);
    return JSON.parse(text);
  } catch {
    return text === null ? null : undefined;
  }
}

export function write(name, value) {
  const text = JSON.stringify(value);
  try {
    localStorage.setItem(name, text);
    remembered.delete(name);
  } catch {
    remembered.set(name, text);
  }
}
