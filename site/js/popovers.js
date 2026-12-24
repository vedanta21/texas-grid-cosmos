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
  document.addEventListener('click', ({ target }) => {
    const wanted = target.closest('[popovertarget]')?.getAttribute('popovertarget');
    for (const box of document.querySelectorAll('[popover]')) {
      if (box.id === wanted) box.classList.toggle('open');
      else if (!box.contains(target)) box.classList.remove('open'); // you pressed somewhere else
    }
  });
}
