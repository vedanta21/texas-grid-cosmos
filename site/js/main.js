// The frame around every section. The address picks which one is on screen:
// #/about opens about/about.js.
//
// Each section is a file with two functions. mount(root) fills an empty box on
// the page and starts the section. unmount() stops everything mount started.
// Only one section runs at a time, and its files load when you first open it.

import { setPlace, startSky } from '../sky/sky.js';

// Without 3D graphics the sky stays plain black, and everything else still works.
try {
  startSky(document.querySelector('#sky'));
  setPlace('pages');
} catch (error) {
  console.error(error);
}

const main = document.querySelector('main');
const tabs = document.querySelector('nav');
const links = [...tabs.querySelectorAll('a')];

let running = null; // the section on screen

async function openSection() {
  const link = links.find((other) => other.hash === window.location.hash);
  if (!link) {
    window.location.replace(links[0].hash); // the address changes, so this runs again
    return;
  }

  running?.unmount();
  running = null;
  const root = document.createElement('div');
  main.replaceChildren(root);
  window.scrollTo(0, 0);
  if (tabs.matches(':popover-open')) tabs.hidePopover(); // the phone's menu
  document.title = `${link.textContent} | Texas Grid Cosmos`;
  for (const other of links) other.setAttribute('aria-current', other === link ? 'page' : 'false');

  const name = link.hash.slice(2);
  try {
    const section = await import(`../${name}/${name}.js`);
    if (!root.isConnected) return; // you left while it was loading
    running = section;
    await section.mount(root);
  } catch (error) {
    if (!root.isConnected) return;
    console.error(error);
    running?.unmount();
    running = null;
    const problem = document.createElement('p');
    problem.className = 'problem';
    problem.textContent = `This section didn't open. ${error.message}`;
    main.replaceChildren(problem);
  }
}

window.addEventListener('hashchange', openSection);
openSection();
