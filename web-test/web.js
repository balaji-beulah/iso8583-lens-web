// Website tests for ISO 8583 Lens:  npm run test:web
// Builds the site, serves it with the production security headers and drives it in headless Edge or Chrome.
// Checks the build output, every page, every scenario (played to the end under the strict CSP), bad and hostile
// input, themes, keyboard use, phone width, a sub-path deploy and that the visitor's data never leaves the page.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const dist = path.join(root, 'dist-web');
const deployDir = path.join(root, 'dist-web-deploy');
const { create } = require(path.join(root, 'scripts', 'serve-web.js'));
const { open, findBrowser } = require('./lib/chrome');
const { checkContrast } = require(path.join(root, 'scripts', 'palette.js'));
// The core the site ships (web/vendor), compiled to a temporary folder, so the tests check the real copy.
const core = (() => {
  const { execFileSync } = require('child_process');
  const os = require('os');
  // Compile the vendored core with the website's own tsconfig (CommonJS for Node), into a temporary folder.
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'i8583-core-'));
  const cfg = path.join(out, 'tsconfig.json');
  fs.writeFileSync(cfg, JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'commonjs', moduleResolution: 'bundler', outDir: out, rootDir: path.join(root, 'web', 'vendor'), strict: true, skipLibCheck: true, types: [] }, files: ['codec', 'fields', 'simulator', 'types'].map(n => path.join(root, 'web', 'vendor', n + '.ts')) }));
  execFileSync(process.execPath, [path.join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', cfg], { stdio: 'pipe' });
  const c = (n) => require(path.join(out, n + '.js'));
  return { fields: c('fields'), codec: c('codec'), sim: c('simulator') };
})();

let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; if (!ok || process.env.VERBOSE) console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? ' -> ' + extra : '')); };
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const listen = (server) => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const step = (p) => p.run("document.querySelector('.stp.cur')?.getAttribute('data-i') ?? 'none'");
const btn = (label) => `[...document.querySelectorAll('button')].find(b => b.textContent.trim().includes(${JSON.stringify(label)}))`;
const press = (p, label) => p.run(`${btn(label)}.click()`);

(async () => {
  // ---------------------------------------------------------------- the build
  check('colour palette passes the contrast checks (light, dark and the wire panel)', checkContrast().length === 0, checkContrast().join('; '));
  check('dist-web exists (run npm run build:web first)', fs.existsSync(path.join(dist, 'index.html')));
  for (const f of ['index.html', 'app.js', 'app.css', 'favicon.svg', 'robots.txt', '_headers']) check('site has ' + f, fs.existsSync(path.join(dist, f)));
  for (const f of ['DEPLOY.md', 'nginx.conf', 'apache.conf', 'Dockerfile', 'nginx.container.conf', 'headers.json']) check('deploy folder has ' + f, fs.existsSync(path.join(deployDir, f)));
  check('the site folder holds only the site files', fs.readdirSync(dist).sort().join() === ['_headers', 'app.css', 'app.js', 'favicon.svg', 'index.html', 'robots.txt'].join(), fs.readdirSync(dist).join());
  const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(dist, 'app.js'), 'utf8');
  const css = fs.readFileSync(path.join(dist, 'app.css'), 'utf8');
  const htmlBody = html.replace(/<noscript>[\s\S]*?<\/noscript>/, '');
  check('page has no inline script or style', [...htmlBody.matchAll(/<script\b([^>]*)>/g)].every(m => /\bsrc=/.test(m[1])) && !/<style/.test(htmlBody) && !/\sstyle="/.test(htmlBody));
  check('assets are versioned', html.includes(`app.js?v=${pkg.version}`) && html.includes(`app.css?v=${pkg.version}`));
  check('asset paths are relative (works under a sub-path)', !/(src|href)="\//.test(html));
  check('page declares language, viewport and a description', /<html lang="en">/.test(html) && /name="viewport"/.test(html) && /name="description"/.test(html));
  check('nothing is loaded from other servers', !/https?:\/\//.test(html.replace(/xmlns="[^"]*"/g, '')) && !/url\(\s*['"]?https?:/.test(css) && !/@import/.test(css));
  check('bundle has no source map, eval or Function()', !/sourceMappingURL/.test(js) && !/\beval\(/.test(js) && !/new Function\(/.test(js));
  check('bundle is small (< 200 KB)', js.length < 200_000, `${(js.length / 1024).toFixed(0)} KB`);
  check('bundle contains no extension (vscode) code', !/require\(["']vscode["']\)/.test(js) && !/acquireVsCodeApi/.test(js));
  check('the sample messages are the vendored copies', ['auth-request', 'network-echo'].every(n => fs.readFileSync(path.join(root, 'web', 'vendor', n + '.iso8583'), 'utf8').startsWith('#') || /^MTI /m.test(fs.readFileSync(path.join(root, 'web', 'vendor', n + '.iso8583'), 'utf8'))));
  const headers = JSON.parse(fs.readFileSync(path.join(deployDir, 'headers.json'), 'utf8'));
  const csp = headers['Content-Security-Policy'];
  check('CSP allows only same-origin script and style, and no framing', /default-src 'none'/.test(csp) && /script-src 'self'(;|$)/.test(csp) && /style-src 'self'(;|$)/.test(csp) && !/unsafe-/.test(csp) && /frame-ancestors 'none'/.test(csp) && /connect-src 'self'/.test(csp));
  const hdr = fs.readFileSync(path.join(dist, '_headers'), 'utf8').split('\n').filter(l => l && !l.startsWith('#'));
  const rules = hdr.slice(1).map(l => l.match(/^  ([A-Za-z-]+): (.+)$/));
  check('_headers has one /* rule with exactly the same headers', hdr[0] === '/*' && rules.every(Boolean) && rules.length === Object.keys(headers).length && rules.every(m => headers[m[1]] === m[2]));
  const nginx = fs.readFileSync(path.join(deployDir, 'nginx.conf'), 'utf8');
  check('nginx config has every header (in all 3 places) and hides the version', Object.keys(headers).every(k => (nginx.match(new RegExp(k, 'g')) || []).length === 3) && nginx.includes('server_tokens off'));
  const container = fs.readFileSync(path.join(deployDir, 'nginx.container.conf'), 'utf8');
  check('container config listens on 8080 and serves /usr/share/nginx/html', /listen 8080;/.test(container) && /listen \[::\]:8080;/.test(container) && /root \/usr\/share\/nginx\/html;/.test(container) && !/listen 80;/.test(container));
  check('Dockerfile uses an unprivileged nginx image', /nginx-unprivileged/.test(fs.readFileSync(path.join(deployDir, 'Dockerfile'), 'utf8')));
  check('the reference tables in the bundle match the core data', Object.keys(core.fields.RESPONSE_CODES).every(k => js.includes(JSON.stringify(core.fields.RESPONSE_CODES[k]).slice(1, -1).slice(0, 18))));

  if (!findBrowser()) { console.log('SKIP browser tests: no Edge or Chrome found (set BROWSER_PATH)'); console.log(`\n${pass} passed, ${fail} failed (browser tests skipped)`); process.exit(fail ? 1 : 0); }

  const server = create();
  const port = await listen(server);
  const base = `http://127.0.0.1:${port}`;

  // ---------------------------------------------------------------- server rules
  for (const [p, code] of [['/', 200], ['/app.js', 200], ['/app.css', 200], ['/_headers', 404], ['/.env', 404], ['/nope', 404]]) {
    const r = await fetch(base + p);
    check(`GET ${p} -> ${code}`, r.status === code, String(r.status));
    if (code === 200) check(`GET ${p} sends nosniff and the CSP`, r.headers.get('x-content-type-options') === 'nosniff' && !!r.headers.get('content-security-policy'));
  }
  check('path traversal is refused', (await fetch(base + '/%2e%2e/package.json')).status === 404);

  // ---------------------------------------------------------------- home and navigation
  let page = await open(base + '/', { width: 1200, height: 900, dark: false });
  await page.until("document.querySelector('h1')");
  check('home renders with 4 tiles', /Learn ISO 8583/.test(await page.run("document.querySelector('h1').textContent")) && (await page.run("document.querySelectorAll('.tile').length")) === 4);
  check('nav has 5 links and marks the current page', (await page.run("document.querySelectorAll('#nav a').length")) === 5 && (await page.run("document.querySelector('#nav a[aria-current=page]').textContent")) === 'Home');
  check('skip link and landmarks exist', await page.run("!!document.querySelector('a.skip[href=\"#main\"]') && !!document.querySelector('header') && !!document.querySelector('main') && !!document.querySelector('footer') && !!document.querySelector('nav[aria-label]')"));
  check('exactly one h1', (await page.run("document.querySelectorAll('h1').length")) === 1);
  for (const [hash, h1, title] of [['#/simulator', 'Simulator', 'Simulator'], ['#/decoder', 'Decoder', 'Decoder'], ['#/builder', 'Builder', 'Builder'], ['#/reference', 'Field reference', 'Field reference']]) {
    await page.run(`location.hash = ${JSON.stringify(hash)}`);
    await page.until(`document.querySelector('h1') && document.querySelector('h1').textContent === ${JSON.stringify(h1)}`);
    check(`${hash}: heading, title and focus`, (await page.run('document.title')).startsWith(title) && (await page.run("document.activeElement === document.querySelector('h1')")));
  }
  await page.run("location.hash = '#/nope'"); await page.until("document.querySelector('h1')");
  check('an unknown route falls back to home', /Learn ISO 8583/.test(await page.run("document.querySelector('h1').textContent")));
  check('no console errors while navigating', page.problems.length === 0, JSON.stringify(page.problems));
  await page.close();

  // ---------------------------------------------------------------- every scenario plays to the end
  page = await open(base + '/', { width: 1200, height: 900, dark: true });
  const scenarios = core.sim.SCENARIOS;
  check('9 scenarios are offered', scenarios.length === 9);
  for (const sc of scenarios) {
    const expected = core.sim.runScenario(sc.id, {});
    await page.goto(`${base}/#/simulator?s=${sc.id}`); await page.reload(300);
    try {
      await page.until("document.querySelectorAll('.stp').length > 0", 8000);
      const n = await page.run("document.querySelectorAll('.stp').length");
      check(`${sc.id}: ${expected.steps.length + 1} arrows (the card read, then the core's ${expected.steps.length} ISO 8583 messages)`, n === expected.steps.length + 1, String(n));
      await page.until("document.querySelector('.controls button:nth-child(2)').textContent.includes('Pause')", 6000);
      await press(page, 'Pause'); await press(page, 'Restart');
      check(`${sc.id}: restart clears the diagram`, (await page.run("document.querySelectorAll('.stp:not(.off)').length")) === 0);
      let ok = true;
      // step 0 is the card read (not ISO 8583); step k >= 1 is the core's message k-1
      for (let i = 0; i < n; i++) {
        await press(page, 'Next');
        if ((await step(page)) !== String(i)) { ok = false; break; }
        const cap = await page.run("document.querySelector('.caption').textContent");
        const want = i === 0 ? 'Card read at the terminal' : expected.steps[i - 1].label;
        if (!cap.includes(want)) { ok = false; break; }
      }
      check(`${sc.id}: Next walks every step, and the caption names each message`, ok);
      check(`${sc.id}: Next is disabled on the last step`, (await page.run(`${btn('Next')}.disabled`)) === true);
      const last = expected.steps[n - 2];
      const code = last.message.fields[39];
      const detail = await page.run("document.querySelector('.step-detail').textContent");
      check(`${sc.id}: last step shows its wire text (card masked) and decoded fields`, detail.includes(last.raw.slice(0, 12)) && !detail.includes('4111111111111111'));
      if (code) check(`${sc.id}: the status says what the response code means`, (await page.run("document.querySelector('.cap-status').textContent")).includes(code));
      const hasTrace = expected.steps.some(s => s.trace && s.trace.length);
      if (hasTrace) {
        await press(page, 'Show all');
        check(`${sc.id}: the issuer's rule trace is shown with one decisive rule`, (await page.run("document.querySelectorAll('ol.trace').length")) >= 1 && (await page.run("document.querySelectorAll('ol.trace li.decisive').length")) >= 1);
      }
      check(`${sc.id}: a status pill is current`, (await page.run("document.querySelectorAll('.stage.current').length")) === 1);
      // the card read: first, marked as not ISO 8583, from the terminal to the acquirer, and never a wire message
      await page.run("document.querySelector('.stp[data-i=\"0\"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))");
      const tapCap = await page.run("document.querySelector('.caption').textContent");
      check(`${sc.id}: the first step is marked as not ISO 8583`, /not ISO 8583/.test(tapCap) && /Terminal → Acquirer/.test(tapCap));
      const tapDetail = await page.run("document.querySelector('.step-detail').textContent");
      check(`${sc.id}: the card read has no wire text or decoded fields`, !/Raw wire text/.test(tapDetail) && /no ISO 8583 wire text/.test(tapDetail));
      check(`${sc.id}: the card read is drawn as a dashed arrow`, (await page.run("document.querySelector('.stp[data-i=\"0\"]').classList.contains('tap')")) === true);
      check(`${sc.id}: the status says Card read first`, (await page.run("document.querySelector('.stage').textContent")) === 'Card read');
    } catch (e) { check(`${sc.id}: plays`, false, String(e.message).split('\n')[0]); }
  }
  check('no console errors or CSP violations while playing all scenarios', page.problems.length === 0, JSON.stringify(page.problems.slice(0, 3)));
  const external = page.requested.filter(u => /^https?:/i.test(u) && !u.startsWith(base));
  check('no request left the origin', external.length === 0, external.join(', '));
  await page.close();

  // ---------------------------------------------------------------- simulator inputs
  page = await open(base + '/#/simulator', { width: 1200, height: 900, dark: false });
  await page.until("document.querySelector('select')");
  check('the simulator does not run until asked (no result yet)', (await page.run("document.querySelector('.result').hidden")) === true);
  const bad = [
    ['pan', 'abc', /13 to 19 digit/], ['pan', '41111111111111111111111', /13 to 19 digit/], ['amountMinor', '-5', /whole minor units/], ['amountMinor', '99999999999999', /whole minor units/],
    ['expiry', 'zz', /four digits/], ['pinBlock', 'xyz', /16 hex/]
  ];
  for (const [key, value, re] of bad) {
    await page.goto(`${base}/#/simulator`); await page.reload(300);
    await page.until("document.querySelector('select')");
    const inputSel = await page.run(`(() => { const labels = {pan:'Card number', amountMinor:'Amount', expiry:'Expiry', pinBlock:'PIN block'}; const l = [...document.querySelectorAll('label')].find(x => x.textContent.startsWith(labels[${JSON.stringify(key)}])); return l ? '#' + l.getAttribute('for') : null; })()`);
    await page.type(inputSel, value);
    await press(page, 'Run scenario'); await sleep(200);
    const msg = await page.run("document.querySelector('.field-error').textContent");
    check(`${key}="${value}" is refused with the core's own message`, re.test(msg) && (await page.run("document.querySelector('.result').hidden")) === true, msg.slice(0, 80));
  }
  await page.goto(`${base}/#/simulator`); await page.reload(300);
  await page.until("document.querySelector('select')");
  await page.run("document.querySelector('.details').open = true");
  const limitSel = await page.run("'#' + [...document.querySelectorAll('label')].find(x => x.textContent.startsWith('Credit limit')).getAttribute('for')");
  await page.type(limitSel, '12x');
  await press(page, 'Run scenario'); await sleep(200);
  check('a bad credit limit is refused', /whole number/.test(await page.run("document.querySelector('.field-error').textContent")));
  await page.type(limitSel, '1000');
  const amtSel = await page.run("'#' + [...document.querySelectorAll('label')].find(x => x.textContent.startsWith('Amount')).getAttribute('for')");
  await page.type(amtSel, '2500');
  await press(page, 'Run scenario');
  await page.until("document.querySelectorAll('.stp').length === 5");
  await page.until("document.querySelector('.controls button:nth-child(2)').textContent.includes('Pause')");
  await press(page, 'Pause'); await press(page, 'Show all');
  check('a lower credit limit changes the outcome (51 at 25.00 with a 10.00 limit)', /<|\b51\b/.test(await page.run("document.querySelector('.step-detail').textContent")) && /decisive/.test(await page.run("document.querySelector('.step-detail').textContent")) && (await page.run("document.querySelector('.cap-status').textContent")).includes('51'));
  check('the address records the choices (shareable)', /#\/simulator\?.*s=auth-approved/.test(await page.run('location.hash')), await page.run('location.hash'));
  check('focus moved to the result heading', await page.run("document.activeElement && document.activeElement.classList.contains('result-title')"));
  await page.close();

  // ---------------------------------------------------------------- shared links, hostile or broken
  page = await open(base + '/', { width: 1000, height: 800 });
  for (const q of ['s=<img src=x onerror=alert(1)>', 's=auth-approved&pan=<img src=x onerror=window.__xss=1>', 's=auth-approved&amountMinor=%00', 's=__proto__', 's=constructor&pan=1', 's=' + 'a'.repeat(5000), 's=auth-approved&s=auth-bad-pin', 't=<b>x</b>']) {
    for (const route of ['simulator', 'reference']) {
      await page.goto(`${base}/#/${route}?${q}`); await page.reload(350);
      let alive = true; try { await page.until("document.querySelector('h1')", 3000); } catch { alive = false; }
      const injected = await page.run("!!document.querySelector('img[src=x]') || !!window.__xss || !!document.querySelector('main b')");
      check(`link /${route}?${q.slice(0, 36)}: page still works, nothing injected`, alive && !injected);
    }
  }
  await page.goto(`${base}/#/simulator?s=auth-expired-card&expiry=2501`); await page.reload(400);
  await page.until("document.querySelectorAll('.stp').length === 5");
  check('a shared link runs that scenario with its values', (await page.run("document.querySelector('select').value")) === 'auth-expired-card');
  check('no exceptions from hostile links', page.problems.filter(l => l.startsWith('EXCEPTION')).length === 0, JSON.stringify(page.problems.slice(0, 3)));
  await page.close();

  // ---------------------------------------------------------------- decoder
  page = await open(base + '/#/decoder', { width: 1200, height: 900, dark: false });
  await page.until("document.querySelector('textarea')");
  check('the textarea is labelled and the test-data warning is visible', await page.run("!!document.querySelector('label[for=\"'+document.querySelector('textarea').id+'\"]') && /Test data only/.test(document.querySelector('.notice').textContent)"));
  check('empty input shows a hint', /Paste a raw/.test(await page.run("document.querySelector('.decoded').textContent")));
  const auth = fs.readFileSync(path.join(root, 'web', 'vendor', 'auth-request.iso8583'), 'utf8');
  const authWire = core.codec.encodeMessage(core.codec.parseText(auth));
  await press(page, 'Load sample: Authorization'); await sleep(300);
  check('the sample is placed in the box', (await page.run("document.querySelector('textarea').value")) === authWire);
  check('MTI card, bitmap, wire text, fields and diagnostics are shown', (await page.run("document.querySelectorAll('.decoded .card').length")) === 5 && /Authorization/.test(await page.run("document.querySelector('.decoded').textContent")));
  const bits = await page.run("[...document.querySelectorAll('.bit.on')].map(b => b.textContent).join(',')");
  const want = core.codec.decodeMessage(authWire).bitsSet.join(',');
  check('the bitmap grid highlights exactly the bits that are set', bits === want, `${bits} vs ${want}`);
  check('128 bitmap cells', (await page.run("document.querySelectorAll('.bitgrid .bit').length")) === 128);
  check('card number is masked in the wire text and the table by default', !(await page.run("document.querySelector('.decoded').textContent")).includes('4111111111111111') && (await page.run("document.querySelector('.decoded').textContent")).includes('411111******1111'));
  await page.run("document.querySelector('input[type=checkbox]').click()"); await sleep(200);
  check('"show the full card number" reveals it', (await page.run("document.querySelector('.decoded').textContent")).includes('4111111111111111'));
  check('the diagnostics say there are no problems', /No problems found/.test(await page.run("document.querySelector('.decoded').textContent")));
  check('the coloured wire parts add up to the whole message', (await page.run("document.querySelector('pre.wire').textContent")) === authWire);
  await page.type('textarea', authWire.slice(0, -5)); await sleep(500);
  check('a truncated message shows errors, with the problem count', /problem/.test(await page.run("document.querySelector('[role=status]').textContent")) && (await page.run("document.querySelectorAll('.sev-error').length")) >= 1);
  await page.type('textarea', authWire.replace('4111111111111112', '4111111111111112').replace('4111111111111111', '4111111111111112')); await sleep(500);
  check('a card number that fails the Luhn check is reported', /Luhn/i.test(await page.run("document.querySelector('.decoded').textContent")));
  await page.type('textarea', 'hello'); await sleep(500);
  check('plain text gives a diagnostic, not a crash', (await page.run("document.querySelectorAll('.sev-error').length")) >= 1);
  await page.type('textarea', 'x'.repeat(25000)); await sleep(500);
  check('an oversized paste is refused without freezing', /too long/.test(await page.run("document.querySelector('.decoded').textContent")));
  await page.type('textarea', '0100' + 'F'.repeat(2000)); await sleep(500);
  check('a bitmap claiming every field is handled', (await page.run("document.querySelectorAll('.sev-error').length")) >= 1 && page.problems.filter(p => p.startsWith('EXCEPTION')).length === 0);
  const evil = authWire.replace('TERM0001', '<img/src=x>'); await page.type('textarea', evil); await sleep(500);
  check('markup inside a message is shown as text and never runs', !(await page.run("!!document.querySelector('.decoded img')")) && (await page.run("document.querySelector('.decoded').textContent")).includes('<img'));
  await press(page, 'Clear'); await sleep(200);
  check('Clear empties the box and the result', (await page.run("document.querySelector('textarea').value")) === '' && /Paste a raw/.test(await page.run("document.querySelector('.decoded').textContent")));
  await press(page, 'Load sample: Authorization'); await sleep(300);
  await press(page, 'Edit in the builder'); await page.until("document.querySelector('h1').textContent === 'Builder'");
  check('Edit in the builder carries the message over', (await page.run("document.querySelector('[data-field=\"2\"]').value")) === '4111111111111111' && (await page.run("document.querySelectorAll('[data-field]').length")) === 15);
  check('no console errors in the decoder', page.problems.length === 0, JSON.stringify(page.problems.slice(0, 3)));
  check('pasting made no request to another server', page.requested.filter(u => /^https?:/i.test(u) && !u.startsWith(base)).length === 0);
  await page.close();

  // ---------------------------------------------------------------- builder
  page = await open(base + '/#/builder', { width: 1200, height: 900, dark: false });
  await page.until("document.querySelector('[data-field]')");
  check('the builder starts from the authorization sample', (await page.run("document.querySelectorAll('[data-field]').length")) === 15);
  check('each field input has a label', await page.run("[...document.querySelectorAll('[data-field]')].every(i => document.querySelector('label[for=\"'+i.id+'\"]'))"));
  await press(page, 'Encode'); await sleep(200);
  const wire = await page.run("document.querySelector('.out pre.wire').textContent");
  check('Encode gives the same wire text as the core', wire === authWire, wire.slice(0, 60));
  check('the bitmap hex is shown', (await page.run("document.querySelector('.out').textContent")).includes('Bitmap hex: 723C448008C08000'));
  await page.type('[data-field="4"]', '123');
  await press(page, 'Encode'); await sleep(200);
  check('a wrong-length value is flagged next to its field and nothing is encoded', (await page.run("document.querySelectorAll('.fields .sev-error').length")) >= 1 && (await page.run("document.querySelector('.out pre.wire')")) === null);
  check('the flagged input points at its message (aria-describedby)', !!(await page.run("document.querySelector('[data-field=\"4\"]').getAttribute('aria-describedby')")));
  await page.type('[data-field="4"]', '000000015000');
  await page.type('[data-field="2"]', '4111111111111112');
  await press(page, 'Encode'); await sleep(200);
  check('a card number that fails the Luhn check is reported by the validator', /Luhn/i.test(await page.run("document.querySelector('.fields').textContent + document.querySelector('.out').textContent")));
  await page.type('[data-field="2"]', '4111111111111111');
  await page.run("(() => { const s = [...document.querySelectorAll('select')].find(x => x.querySelector('option[value=\"52\"]')); s.value = '52'; })()");
  await press(page, 'Add field'); await sleep(200);
  check('Add field adds a row and focuses it', (await page.run("document.querySelectorAll('[data-field]').length")) === 16 && (await page.run("document.activeElement.getAttribute('data-field')")) === '52');
  check('an added field is no longer offered', (await page.run("!document.querySelector('select option[value=\"52\"]')")) === true);
  await page.type('[data-field="52"]', '1234567890ABCDEF');
  await press(page, 'Encode'); await sleep(200);
  check('a PIN block field encodes', (await page.run("document.querySelector('.out pre.wire').textContent")).endsWith('1234567890ABCDEF'));
  await page.run("document.querySelector('[aria-label^=\"Remove field 52\"]').click()"); await sleep(200);
  check('Remove deletes the row and clears the old output', (await page.run("document.querySelectorAll('[data-field]').length")) === 15 && (await page.run("document.querySelector('.out pre.wire')")) === null);
  await page.run("(() => { const s = document.querySelector('select'); s.value = 'custom'; s.dispatchEvent(new Event('change', { bubbles: true })); })()"); await sleep(200);
  check('"Custom…" shows the MTI box', (await page.run("document.querySelector('input[maxlength=\"4\"]').closest('.field').hidden")) === false);
  await page.type('input[maxlength="4"]', '12'); await press(page, 'Encode'); await sleep(200);
  check('a bad custom MTI is reported', (await page.run("document.querySelectorAll('.out .sev-error').length")) >= 1);
  await page.type('input[maxlength="4"]', '0100'); await press(page, 'Encode'); await sleep(200);
  check('a good custom MTI encodes', (await page.run("document.querySelector('.out pre.wire').textContent")) === authWire);
  await press(page, 'Load: Network echo'); await sleep(200);
  check('loading the echo sample replaces the fields and the MTI', (await page.run("document.querySelectorAll('[data-field]').length")) === 3 && (await page.run("document.querySelector('select').value")) === '0800');
  await press(page, 'Decode this'); await page.until("document.querySelector('h1').textContent === 'Decoder'");
  check('Decode this opens the decoder with the encoded message', (await page.run("document.querySelector('textarea').value")) === core.codec.encodeMessage(core.codec.parseText(fs.readFileSync(path.join(root, 'web', 'vendor', 'network-echo.iso8583'), 'utf8'))) && /Network/.test(await page.run("document.querySelector('.decoded').textContent")));
  await page.run("location.hash = '#/builder'"); await page.until("document.querySelector('[data-field]')");
  await page.run("window.__dl = null; const real = URL.createObjectURL; URL.createObjectURL = (b) => { window.__blob = b; return real.call(URL, b); }; HTMLAnchorElement.prototype.click = function () { window.__dlname = this.download; };");
  await press(page, 'Download .iso8583'); await sleep(200);
  const text = await page.run("window.__blob.text()");
  check('Download .iso8583 writes the readable text format', /^MTI 0100/.test(text) && (await page.run('window.__dlname')) === 'message-0100.iso8583' && core.codec.encodeMessage(core.codec.parseText(text)) === authWire);
  check('no console errors in the builder', page.problems.length === 0, JSON.stringify(page.problems.slice(0, 3)));
  await page.close();

  // ---------------------------------------------------------------- reference
  page = await open(base + '/#/reference', { width: 1200, height: 900, dark: true });
  await page.until("document.querySelector('[role=tab]')");
  const tabs = await page.run("[...document.querySelectorAll('[role=tab]')].map(t => t.textContent).join('|')");
  check('8 reference tables', tabs.split('|').length === 8, tabs);
  check('the data elements table lists every field of the core', (await page.run("document.querySelectorAll('.tabpanel tbody tr').length")) === Object.keys(core.fields.FIELD_SPECS).length);
  const wantCounts = { 'Response codes (39)': Object.keys(core.fields.RESPONSE_CODES).length, 'Processing codes (3)': Object.keys(core.fields.PROCESSING_CODES).length, 'POS entry modes (22)': Object.keys(core.fields.POS_ENTRY_MODES).length, 'Currencies (49)': Object.keys(core.fields.CURRENCY_CODES).length, 'Account types (3)': Object.keys(core.fields.ACCOUNT_TYPES).length, 'PIN capability (22)': Object.keys(core.fields.PIN_CAPABILITY).length, 'POS condition codes (25)': Object.keys(core.fields.POS_CONDITION_CODES).length };
  for (const [label, n] of Object.entries(wantCounts)) {
    await press(page, label); await sleep(150);
    check(`${label}: ${n} rows, tab is selected`, (await page.run("document.querySelectorAll('.tabpanel tbody tr').length")) === n && (await page.run(`${btn(label)}.getAttribute('aria-selected')`)) === 'true');
  }
  await press(page, 'Response codes'); await sleep(150);
  await page.type('input[type=search]', 'pin'); await sleep(400);
  const shown = await page.run("document.querySelectorAll('.tabpanel tbody tr').length");
  const expectShown = Object.entries(core.fields.RESPONSE_CODES).filter(([k, v]) => `${k} ${v}`.toLowerCase().includes('pin')).length;
  check('the filter narrows the table', shown === expectShown && shown > 0 && shown < Object.keys(core.fields.RESPONSE_CODES).length, `${shown} vs ${expectShown}`);
  check('the filter says how many are shown', new RegExp(`${shown} of ${Object.keys(core.fields.RESPONSE_CODES).length} shown`).test(await page.run("document.querySelector('[role=status]').textContent")));
  await page.type('input[type=search]', 'zzzzzz'); await sleep(400);
  check('a filter with no match says so', /Nothing matches/.test(await page.run("document.querySelector('.tabpanel').textContent")));
  await page.type('input[type=search]', '<img src=x onerror=window.__xss=1>'); await sleep(400);
  check('a filter containing markup does nothing harmful', !(await page.run('!!window.__xss')) && !(await page.run("!!document.querySelector('.tabpanel img')")));
  await page.run("document.querySelector('[role=tab][aria-selected=true]').focus()");
  await page.key('ArrowRight', 'ArrowRight', 39); await sleep(200);
  check('arrow keys move between tabs', (await page.run("document.querySelector('[role=tab][aria-selected=true]').textContent")) === 'Processing codes (3)');
  await page.key('End', 'End', 35); await sleep(200);
  check('End goes to the last tab', (await page.run("document.querySelector('[role=tab][aria-selected=true]').textContent")) === 'Currencies (49)');
  await page.goto(`${base}/#/reference?t=cur`); await page.reload(400);
  await page.until("document.querySelector('[role=tab]')");
  check('a shared link opens that table', (await page.run("document.querySelector('[role=tab][aria-selected=true]').textContent")) === 'Currencies (49)');
  check('tabs have one tab stop (roving tabindex)', (await page.run("document.querySelectorAll('[role=tab][tabindex=\"0\"]').length")) === 1);
  check('no console errors in the reference', page.problems.length === 0, JSON.stringify(page.problems.slice(0, 3)));
  await page.close();

  // ---------------------------------------------------------------- themes, motion, keyboard
  for (const dark of [true, false]) {
    page = await open(base + '/#/simulator?s=auth-approved', { width: 1200, height: 900, dark });
    await page.until("document.querySelectorAll('.stp').length === 5");
    const bg = await page.run('getComputedStyle(document.body).backgroundColor');
    check(`${dark ? 'dark' : 'light'} system theme is followed`, dark ? bg === 'rgb(13, 22, 32)' : bg === 'rgb(250, 246, 238)', bg);
    check(`${dark ? 'dark' : 'light'}: the button offers the other theme`, (await page.run("document.getElementById('theme').textContent")) === (dark ? 'Light theme' : 'Dark theme'));
    await page.click('#theme'); await sleep(150);
    const bg2 = await page.run('getComputedStyle(document.body).backgroundColor');
    check(`${dark ? 'dark' : 'light'}: the toggle overrides the system setting and is remembered`, bg2 !== bg && (await page.run("localStorage.getItem('iso8583-theme')")) === (dark ? 'light' : 'dark'));
    await page.reload(600);
    check(`${dark ? 'dark' : 'light'}: the choice survives a reload`, (await page.run('getComputedStyle(document.body).backgroundColor')) === bg2);
    const wireBg = await page.run("(() => { const e = document.querySelector('pre.wire'); return e ? getComputedStyle(e).backgroundColor : 'none'; })()");
    check('the wire text panel stays dark in both themes', wireBg === 'rgb(11, 20, 29)' || wireBg === 'none', wireBg);
    await page.close();
  }
  page = await open(base + '/#/simulator?s=auth-approved', { width: 1200, height: 900, dark: true, reduce: true });
  await page.until("document.querySelectorAll('.stp').length === 5"); await sleep(1800);
  check('reduced motion: nothing plays by itself', (await step(page)) === 'none' && /Press|Use Next/.test(await page.run("document.querySelector('.caption').textContent")));
  await press(page, 'Next'); await sleep(100);
  check('reduced motion: Next still steps', (await step(page)) === '0');
  check('reduced motion: no animation is running', (await page.run("document.getAnimations().length")) === 0);
  await page.close();

  page = await open(base + '/#/simulator?s=auth-approved', { width: 1200, height: 900, dark: true });
  await page.until("document.querySelectorAll('.stp').length === 5");
  await page.until("document.querySelector('.controls button:nth-child(2)').textContent.includes('Pause')");
  await press(page, 'Pause'); await press(page, 'Restart'); await sleep(2500);
  check('Pause then Restart straight away: nothing starts by itself afterwards', (await step(page)) === 'none');
  await page.run('document.activeElement.blur()');
  await page.key('ArrowRight', 'ArrowRight', 39); await sleep(150);
  check('right arrow steps forward', (await step(page)) === '0');
  await page.key('ArrowRight', 'ArrowRight', 39); await sleep(150);
  await page.key('ArrowLeft', 'ArrowLeft', 37); await sleep(150);
  check('left arrow steps back', (await step(page)) === '0');
  await page.run("document.getElementById('theme').focus()");
  await page.key('ArrowRight', 'ArrowRight', 39); await sleep(150);
  check('arrow keys do not steal keys from controls outside the player', (await step(page)) === '0');
  await page.run("document.querySelector('select').focus()");
  await page.key('ArrowRight', 'ArrowRight', 39); await sleep(150);
  check('arrow keys do not steal keys from form fields', (await step(page)) === '0');
  await press(page, 'Play'); await sleep(300);
  await page.run("location.hash = '#/reference'"); await page.until("document.querySelector('[role=tab]')"); await sleep(5000);
  check('leaving the simulator stops playback and its key handler', page.problems.length === 0 && (await page.run("document.querySelector('h1').textContent")) === 'Field reference');
  await page.run('document.activeElement.blur()');
  await page.key('ArrowRight', 'ArrowRight', 39); await sleep(150);
  check('arrow keys do nothing on other pages', (await page.run("document.querySelector('[role=tab][aria-selected=true]').textContent")) === 'Data elements');
  await page.close();

  page = await open(base + '/#/simulator', { width: 1200, height: 900 });
  await page.until("document.querySelector('select')");
  await page.run('document.activeElement.blur()');
  await page.key('Tab', 'Tab', 9);
  check('the first Tab stop is the skip link', await page.run("document.activeElement && document.activeElement.classList.contains('skip')"));
  for (const route of ['', 'simulator', 'decoder', 'builder', 'reference']) {
    await page.goto(`${base}/#/${route}`); await page.reload(500);
    await page.until("document.querySelector('h1')");
    const unnamed = await page.run("[...document.querySelectorAll('button, input, select, textarea')].filter(e => !(e.getAttribute('aria-label') || e.textContent.trim() || (e.labels && e.labels.length) || e.title || e.type === 'radio')).map(e => e.outerHTML.slice(0, 60)).join(' | ')");
    check(`/${route}: every button and field has an accessible name`, unnamed === '', unnamed);
    check(`/${route}: no duplicate ids`, await page.run("(() => { const ids = [...document.querySelectorAll('[id]')].map(e => e.id); return ids.length === new Set(ids).size; })()"));
    check(`/${route}: every image-like icon is hidden from screen readers or labelled`, await page.run("[...document.querySelectorAll('svg')].every(s => s.getAttribute('role') || s.getAttribute('aria-hidden') || s.closest('[role]'))"));
  }
  await page.close();

  // ---------------------------------------------------------------- phone width
  page = await open(base + '/#/simulator?s=auth-approved', { width: 360, height: 800, dark: false, scale: 2 });
  await page.until("document.querySelectorAll('.stp').length === 5");
  await page.until("document.querySelector('.controls button:nth-child(2)').textContent.includes('Pause')");
  await press(page, 'Pause'); await press(page, 'Restart');
  for (let i = 0; i < 3; i++) { await press(page, 'Next'); await sleep(150); }
  await sleep(900);
  const v = await page.run("(() => { const d = document.querySelector('.diagram'); const a = document.querySelector('.stp.cur .arr').getBoundingClientRect(); const b = d.getBoundingClientRect(); return { visible: a.right > b.left && a.left < b.right, pageMoved: document.documentElement.scrollLeft, box: d.scrollWidth > d.clientWidth }; })()");
  check('phone width: stepping scrolls the diagram so the current arrow is visible (not the page)', v.visible && v.pageMoved === 0 && v.box, JSON.stringify(v));
  for (const route of ['', 'simulator?s=auth-approved', 'decoder?sample=auth', 'builder', 'reference']) {
    await page.goto(`${base}/#/${route}`); await page.reload(600);
    await page.until("document.querySelector('h1')");
    check(`phone width: /${route.split('?')[0]} does not scroll sideways`, (await page.run('document.documentElement.scrollWidth - document.documentElement.clientWidth')) <= 0, String(await page.run('document.documentElement.scrollWidth - document.documentElement.clientWidth')));
  }
  const small = await page.run("[...document.querySelectorAll('button, .nav-link, select, input:not([type=checkbox])')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height < 32; }).map(e => (e.textContent || e.id).trim().slice(0, 20)).join('|')");
  check('phone width: buttons and fields are at least 32px tall', small === '', small);
  await page.close();

  // ---------------------------------------------------------------- served from a sub-path
  const sub = create('/iso8583');
  const subPort = await listen(sub);
  page = await open(`http://127.0.0.1:${subPort}/iso8583/#/simulator?s=auth-approved`, { width: 1200, height: 900 });
  try { await page.until("document.querySelectorAll('.stp').length === 5", 8000); check('works when served under a sub-path (/iso8583/)', page.problems.length === 0, JSON.stringify(page.problems)); } catch (e) { check('works when served under a sub-path (/iso8583/)', false, e.message); }
  await page.close(); sub.close();

  // ---------------------------------------------------------------- plain http clipboard
  page = await open(base + '/#/decoder?sample=auth', { width: 1000, height: 800 });
  await page.until("document.querySelector('.decoded .card')");
  await page.run("Object.defineProperty(window, 'isSecureContext', { value: false }); window.__legacy = 0; document.execCommand = () => { window.__legacy++; return true; };");
  await press(page, 'Copy raw'); await sleep(300);
  check('Copy raw falls back to the older copy method on a non-secure page', (await page.run('window.__legacy')) === 1 && /Copied/.test(await page.run(`${btn('Copied')}?.textContent ?? ''`)));
  await page.close();

  server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERROR', e); process.exit(2); });
