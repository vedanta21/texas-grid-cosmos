// The Play tab. It has a small menu of its own, and the address picks the page:
// #/play/lab opens the Lab. Each page is a section like any other, with its own
// mount(root, page) and unmount(). A page inside another one shows on the right of the menu,
// while you're in there.

const PAGES = {
  desk: { name: 'The Desk', load: () => import('../desk/desk.js') },
  trade: { name: 'Make a Market', load: () => import('../trade/trade.js') },
  lab: { name: 'Lab', load: () => import('../lab/lab.js') },
  predict: { name: 'Predict', load: () => import('../predict/predict.js') },
  daily: { name: 'Daily', inside: 'trade', load: () => import('../trade/trade.js') },
  spread: { name: 'Spread', inside: 'trade', load: () => import('../trade/trade.js') },
  paper: { name: 'Paper Trader', inside: 'lab', load: () => import('../paper/paper.js') },
};

const FIRST = 'desk';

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
  const { name, inside, load } = PAGES[page];
  document.title = `${name} | Texas Grid Cosmos`;
  const box = document.createElement('div');
  root.className = 'play';
  root.append(menuFor(page, inside), box);

  try {
    const section = await load();
    if (!root.isConnected) return; // you left while it was loading
    running = section;
    await section.mount(box, page);
  } catch (error) {
    // Say it under the menu, so you can still open the other pages.
    if (!root.isConnected) return;
    console.error(error);
    unmount();
    box.className = 'problem';
    box.textContent = `This page didn't open. ${error.message}`;
  }
}

function menuFor(page, inside) {
  const menu = document.createElement('nav');
  menu.className = 'choices';
  menu.ariaLabel = 'Play';
  const add = (other) => {
    const link = document.createElement('a');
    link.href = `#/play/${other}`;
    link.textContent = PAGES[other].name;
    link.setAttribute('aria-current', other === page ? 'page' : other === inside ? 'true' : 'false');
    menu.append(link);
    return link;
  };
  const named = Object.keys(PAGES);
  named.filter((other) => !PAGES[other].inside).forEach(add);
  const within = named.filter((other) => PAGES[other].inside === (inside ?? page)).map(add);
  within[0]?.classList.add('within');
  for (const link of within) link.classList.add('small');
  return menu;
}
