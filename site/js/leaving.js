// Cleaning up when you leave a section.
//
// Every section has a "signal" that goes off once, when you leave. A listener
// added with { signal } removes itself then. Anything else that needs stopping
// goes through these helpers.

export function whenLeaving(signal, stop) {
  signal.addEventListener('abort', stop, { once: true });
}

// Call onChange whenever an element changes size, until you leave.
export function watchSize(element, onChange, signal) {
  const observer = new ResizeObserver(onChange);
  observer.observe(element);
  whenLeaving(signal, () => observer.disconnect());
}
