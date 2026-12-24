// Pop-ups: the phone's menu, and the two boxes on the map. Browsers open and close them by
// themselves, except for ones from before 2024, like the last one for the iPhone X. There,
// this gives a box the class "open" when you press its button, and style.css does the rest.

const BUILT_IN = 'popover' in HTMLElement.prototype;

export const openPopover = (root) => root.querySelector(BUILT_IN ? ':popover-open' : '[popover].open');

export function closePopover(box) {
  if (!BUILT_IN) box.classList.remove('open');
  else if (box.matches(':popover-open')) box.hidePopover();
}

if (!BUILT_IN) {
  document.documentElement.classList.add('no-popovers');
  const boxOf = (target) => document.getElementById(target.closest('[popovertarget]')?.getAttribute('popovertarget'));

  // Pressing anywhere outside a box closes it.
  function closeOthers({ target }) {
    for (const box of document.querySelectorAll('[popover].open')) {
      if (box !== boxOf(target) && !box.contains(target)) closePopover(box);
    }
  }
  document.addEventListener('pointerup', closeOthers); // an iPhone sends no click for a tap on plain text

  document.addEventListener('click', (event) => {
    closeOthers(event); // a button pressed with the keyboard sends only a click
    boxOf(event.target)?.classList.toggle('open');
  });

  // Escape closes the open box. The map's own Escape, on the document, looks for one first,
  // so this waits on the window, which hears about it after.
  window.addEventListener('keydown', ({ key }) => {
    const box = key === 'Escape' && openPopover(document);
    if (!box) return;
    if (box.contains(document.activeElement)) document.querySelector(`[popovertarget="${box.id}"]`).focus();
    closePopover(box);
  });
}
