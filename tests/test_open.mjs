// Opens every tab in a real browser. The other tests never draw a page, so they can't see that one doesn't open.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const SITE = path.join(import.meta.dirname, '..', 'site');
const CHROME = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome'].find((file) => existsSync(file));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };
const SIZES = { laptop: { width: 1440, height: 900, mobile: false }, phone: { width: 390, height: 844, mobile: true } };
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function serve() {
  const server = createServer((request, response) => {
    const name = decodeURIComponent(new URL(request.url, 'http://site').pathname);
    const file = path.join(SITE, name.endsWith('/') ? `${name}index.html` : name);
    if (!existsSync(file)) { response.writeHead(name === '/favicon.ico' ? 204 : 404).end(); return; }
    response.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)));
}

// Start Chrome with nothing saved in it, and return a way to give it orders and hear what happens.
async function openChrome(profile, hear) {
  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--enable-unsafe-swiftshader', 'about:blank']);
  const address = await new Promise((done, fail) => {
    let text = '';
    chrome.on('error', fail);
    chrome.stderr.on('data', (part) => { text += part; const found = /DevTools listening on (ws:\S+)/.exec(text); if (found) done(found[1]); });
    setTimeout(() => fail(new Error(`Chrome didn't start: ${text}`)), 30000).unref();
  });
  const pages = await (await fetch(`http://${new URL(address).host}/json`)).json();
  const socket = new WebSocket(pages.find(({ type }) => type === 'page').webSocketDebuggerUrl);
  await new Promise((done) => socket.addEventListener('open', done));
  const answers = new Map();
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) answers.get(message.id)(message.result); else hear(message);
  });
  const order = (method, params = {}) => new Promise((done) => { answers.set(answers.size + 1, done); socket.send(JSON.stringify({ id: answers.size, method, params })); });
  return { order, close: () => new Promise((done) => { chrome.on('exit', done); socket.close(); chrome.kill(); }) };
}

test('every tab opens without an error, on a laptop and on a phone', { skip: !CHROME && !process.env.CI && 'needs Google Chrome', timeout: 300000 }, async () => {
  const problems = [];
  const loading = new Set();
  let where = '';
  let last = 0; // when something was last asked for or came in
  const hear = ({ method, params }) => {
    if (method.startsWith('Network.')) last = Date.now();
    if (method === 'Network.requestWillBeSent') loading.add(params.requestId);
    if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') loading.delete(params.requestId);
    if (method === 'Runtime.exceptionThrown') problems.push(`${where}: ${params.exceptionDetails.exception?.description ?? params.exceptionDetails.text}`);
    if (method === 'Runtime.consoleAPICalled' && params.type === 'error') problems.push(`${where}: ${params.args.map((one) => one.value ?? one.description).join(' ')}`);
    if (method === 'Log.entryAdded' && params.entry.level === 'error') problems.push(`${where}: ${params.entry.text} ${params.entry.url ?? ''}`);
  };
  const tabs = [...new Set([...readFileSync(path.join(SITE, 'index.html'), 'utf8').matchAll(/href="#\/([a-z]+)"/g)].map(([, tab]) => tab))];
  assert.ok(tabs.length >= 6, `Only found these tabs: ${tabs}`);

  const server = await serve();
  const profile = mkdtempSync(path.join(tmpdir(), 'clean-chrome-'));
  const { order, close } = await openChrome(profile, hear);
  try {
    for (const domain of ['Page', 'Runtime', 'Log', 'Network']) await order(`${domain}.enable`);
    for (const [device, size] of Object.entries(SIZES)) {
      await order('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1 });
      for (const tab of tabs) {
        where = `${tab} on a ${device}`;
        loading.clear();
        await order('Page.navigate', { url: 'about:blank' });
        last = Date.now();
        await order('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/#/${tab}` });
        // A slow computer can take a while to draw the 3D map, so wait for the page's text too.
        let [title, text, sideways] = ['', '', 0];
        for (const start = Date.now(); Date.now() - start < 40000 && (loading.size || Date.now() - last < 700 || text.length <= 300);) {
          await sleep(100);
          const { result } = await order('Runtime.evaluate', { expression: '[document.title, document.body.innerText, document.documentElement.scrollWidth - innerWidth]', returnByValue: true });
          [title, text, sideways] = result.value;
        }
        assert.ok(title.includes('Texas Grid Cosmos') && text.length > 300, `${where} looks empty: "${title}", "${text}", problems: ${problems}`);
        assert.ok(sideways <= 0, `${where} scrolls sideways by ${sideways} pixels`);
      }
    }
  } finally {
    await close();
    server.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  assert.deepEqual(problems, []);
});
