// A small headless-browser driver for the ISO 8583 Lens website tests.
// It starts Edge or Chrome with remote debugging and talks to it over the DevTools protocol using Node's
// built-in WebSocket (Node 22 or later). No packages needed.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CANDIDATES = [
  process.env.BROWSER_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
];
const findBrowser = () => CANDIDATES.filter(Boolean).find(p => fs.existsSync(p));
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Opens a page. options: width, height, scale, dark (true/false), reduce (reduced motion). */
async function open(url, options = {}) {
  const { width = 1200, height = 900, scale = 1, dark, reduce } = options;
  const exe = findBrowser();
  if (!exe) throw new Error('No Edge or Chrome found. Set BROWSER_PATH.');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'i8583-'));
  const port = 9700 + Math.floor(Math.random() * 500);
  const child = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, `--window-size=${width},${height}`, 'about:blank'], { stdio: 'ignore' });

  let target;
  for (let i = 0; i < 80 && !target; i++) {
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page'); } catch { /* starting up */ }
    if (!target) await sleep(250);
  }
  if (!target) { child.kill(); throw new Error('The browser did not start.'); }

  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(r => socket.addEventListener('open', r));
  let nextId = 0;
  const waiting = new Map();
  const problems = [];
  const requested = [];
  socket.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); return; }
    const p = m.params || {};
    if (m.method === 'Runtime.exceptionThrown') problems.push('EXCEPTION ' + (p.exceptionDetails.exception?.description || p.exceptionDetails.text));
    else if (m.method === 'Runtime.consoleAPICalled' && (p.type === 'error' || p.type === 'warning')) problems.push(p.type.toUpperCase() + ' ' + p.args.map(a => a.value ?? a.description).join(' '));
    else if (m.method === 'Log.entryAdded' && (p.entry.level === 'error' || p.entry.level === 'warning')) problems.push('LOG ' + p.entry.level + ' ' + p.entry.text + ' ' + (p.entry.url || ''));
    else if (m.method === 'Network.requestWillBeSent') requested.push(p.request.url);
  });
  const call = (method, params = {}) => new Promise(resolve => { const id = ++nextId; waiting.set(id, resolve); socket.send(JSON.stringify({ id, method, params })); });
  for (const d of ['Page', 'Runtime', 'Log', 'Network', 'DOM']) await call(d + '.enable');
  try { await call('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'], origin: new URL(url).origin }); } catch { /* not needed everywhere */ }
  await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: width < 600 });
  const media = [];
  if (dark !== undefined) media.push({ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' });
  if (reduce) media.push({ name: 'prefers-reduced-motion', value: 'reduce' });
  if (media.length) await call('Emulation.setEmulatedMedia', { features: media });

  const page = {
    problems, requested,
    sleep,
    async goto(u, settle = 600) { await call('Page.navigate', { url: u }); await sleep(settle); },
    async reload(settle = 600) { await call('Page.reload'); await sleep(settle); },
    async run(expression) {
      const r = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.result.exceptionDetails) throw new Error((r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text) + '\n  in: ' + expression.slice(0, 140));
      return r.result.result.value;
    },
    async until(expression, timeout = 8000) {
      const end = Date.now() + timeout;
      while (Date.now() < end) { try { if (await page.run(`!!(${expression})`)) return true; } catch { /* page still loading */ } await sleep(60); }
      throw new Error('timed out waiting for: ' + expression);
    },
    click: sel => page.run(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw new Error('no element ' + ${JSON.stringify(sel)}); e.click(); })()`),
    type: (sel, text) => page.run(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw new Error('no element ' + ${JSON.stringify(sel)}); e.value = ${JSON.stringify(text)}; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`),
    async key(key, code, keyCode) { for (const type of ['keyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode }); },
    async screenshot(file) {
      const r = await call('Page.captureScreenshot', { format: 'png' });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(r.result.data, 'base64'));
    },
    async close() {
      try { socket.close(); } catch { /* already closed */ }
      child.kill();
      await sleep(300);
      try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* still held */ }
    }
  };
  await page.goto(url);
  return page;
}

module.exports = { open, findBrowser };
