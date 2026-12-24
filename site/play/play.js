// The Play tab. It has a small menu of its own, and the address picks the page:
// #/play/lab opens the Lab. Each page is a section like any other, with its own
// mount(root) and unmount().

const PAGES = {
  trade: { name: 'Trade', load: () => import('../trade/trade.js') },
  predict: { name: 'Predict', load: () => import('../predict/predict.js') },
};

const FIRST = 'trade';

let running = null; // the page on screen

export function unmount() {
  running?.unmount();
  running = null;
}

export async function mount(root, page = FIRST) {
  if (!(page in PAGES)) {
    window.location.replace(`#/play/${FIRST}`); // the address changes, so this section opens again
    return;
  }
  const { name, load } = PAGES[page];
  document.title = `${name} | Texas Grid Cosmos`;

  const menu = document.createElement('nav');
  menu.className = 'choices';
  menu.ariaLabel = 'Play';
  for (const [other, { name: label }] of Object.entries(PAGES)) {
    const link = document.createElement('a');
    link.href = `#/play/${other}`;
    link.textContent = label;
    link.setAttribute('aria-current', other === page ? 'page' : 'false');
    menu.append(link);
  }
  const box = document.createElement('div');
  root.append(menu, box);

  const section = await load();
  if (!root.isConnected) return; // you left while it was loading
  running = section;
  await section.mount(box, page);
}
