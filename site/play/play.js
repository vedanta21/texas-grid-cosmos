// The Play tab. It has a small menu of its own, and the address picks the page:
// #/play/trade opens Make a Market. Each page is a section like any other, with its own
// mount(root) and unmount().

const PAGES = {
  desk: { name: 'The Desk', load: () => import('../desk/desk.js') },
  trade: { name: 'Make a Market', load: () => import('../trade/trade.js') },
};

const FIRST = 'desk'; // links to games that are gone open this one too

let running = null; // the page on screen

export function unmount() {
  running?.unmount();
  running = null;
}

export async function mount(root, page = FIRST) {
  if (!Object.hasOwn(PAGES, page)) {
    window.location.replace(`#/play/${FIRST}`); // the address changes, so this section opens again
    return;
  }
  const { name, load } = PAGES[page];
  document.title = `${name} | Texas Grid Cosmos`;
  const box = document.createElement('div');
  root.className = 'play';
  root.append(menuFor(page), box);

  try {
    const section = await load();
    if (!root.isConnected) return; // you left while it was loading
    running = section;
    await section.mount(box);
  } catch (error) {
    // Say it under the menu, so you can still open the other pages.
    if (!root.isConnected) return;
    console.error(error);
    unmount();
    box.className = 'problem';
    box.textContent = `This page didn't open. ${error.message}`;
  }
}

function menuFor(page) {
  const menu = document.createElement('nav');
  menu.className = 'choices';
  menu.ariaLabel = 'Play';
  for (const other of Object.keys(PAGES)) {
    const link = document.createElement('a');
    link.href = `#/play/${other}`;
    link.textContent = PAGES[other].name;
    link.setAttribute('aria-current', other === page ? 'page' : 'false');
    menu.append(link);
  }
  return menu;
}
