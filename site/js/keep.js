// Keep a game in progress through a reload. The browser holds on to it until this
// tab closes. Phones also reload pages by themselves when they run low on memory.
//
// Some browsers refuse to store anything, and then even looking throws an error.
// The games work without this, so those errors are ignored.

// What was kept under this name, or null.
export function recall(name) {
  try {
    return JSON.parse(sessionStorage.getItem(name));
  } catch {
    return null;
  }
}

// Whether a kept thing has every part a fresh one has. A game kept by an older version of
// this page may not, and then it can't go on.
export const isWhole = (kept, fresh) => Object.keys(fresh).every((part) => kept?.[part] !== undefined);

// Keep whatever getValue returns, each time the page is hidden, reloaded or closed.
export function keepWhenHidden(name, getValue) {
  const keep = () => {
    try {
      sessionStorage.setItem(name, JSON.stringify(getValue()));
    } catch {
      // It can't be kept, so a reload starts a new game.
    }
  };
  window.addEventListener('pagehide', keep);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && keep());
}
