// One press of a game's button is one step, even if it's a double-click, a double tap or a
// held key. A step can also put something else where the button was. So for half a second
// after it, the rest of the page ignores presses too.

const REST = 500; // milliseconds, as long as most computers wait for a second click

// Take a step at each press of the button. A step that returns false wasn't ready for one.
export function onPress(button, page, step, signal) {
  let resting = false;

  button.addEventListener('keydown', (event) => event.repeat && event.preventDefault(), { signal });
  button.addEventListener('click', ({ detail }) => {
    // A mouse counts its clicks in detail, and a key gives 0. A phone may say 1 for both
    // halves of a double tap, so the time matters too.
    if (detail > 1 || (detail === 1 && resting)) return;
    if (step() !== false) rest();
  }, { signal });

  function rest() {
    resting = true;
    page.style.pointerEvents = 'none';
    button.style.pointerEvents = 'auto'; // so it doesn't flicker under the mouse
    setTimeout(() => {
      resting = false;
      page.style.pointerEvents = '';
      button.style.pointerEvents = '';
    }, REST);
  }
}
