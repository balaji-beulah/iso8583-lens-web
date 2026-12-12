// Page shell: hash router, theme toggle, focus and title management.
import { announce, clear, h } from './dom';
import { VERSION } from './data';
import { homeView } from './views/home';
import { simulatorView } from './views/simulator';
import { decoderView } from './views/decoder';
import { builderView } from './views/builder';
import { referenceView } from './views/reference';
import type { ViewFn, ViewHandle } from './views/types';

interface Route {
  path: string;
  label: string;
  title: string;
  view: ViewFn;
}

const ROUTES: Route[] = [
  { path: '/', label: 'Home', title: 'ISO 8583 Lens', view: homeView },
  { path: '/simulator', label: 'Simulator', title: 'Simulator', view: simulatorView },
  { path: '/decoder', label: 'Decoder', title: 'Decoder', view: decoderView },
  { path: '/builder', label: 'Builder', title: 'Builder', view: builderView },
  { path: '/reference', label: 'Reference', title: 'Field reference', view: referenceView }
];

const main = document.getElementById('main') as HTMLElement;
const nav = document.getElementById('nav') as HTMLElement;
let handle: ViewHandle | void;
let first = true;

function parse(): { route: Route; params: URLSearchParams } {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, ...rest] = raw.split('?');
  return { route: ROUTES.find(r => r.path === path) ?? ROUTES[0], params: new URLSearchParams(rest.join('?')) };
}

function drawNav(active: Route): void {
  clear(nav);
  for (const r of ROUTES) nav.appendChild(h('a', { href: `#${r.path}`, class: 'nav-link', 'aria-current': r === active ? 'page' : null }, r.label));
}

function render(): void {
  const { route, params } = parse();
  handle?.dispose?.();
  clear(main);
  drawNav(route);
  try {
    handle = route.view(main, params);
  } catch (e) {
    handle = undefined;
    clear(main);
    main.append(h('h1', { tabindex: '-1' }, 'Something went wrong'), h('p', { class: 'field-error', role: 'alert' }, e instanceof Error ? e.message : String(e)), h('p', {}, h('a', { href: '#/' }, 'Back to the home page')));
  }
  document.title = route.path === '/' ? 'ISO 8583 Lens: learn card messages' : `${route.title} · ISO 8583 Lens`;
  if (!first) {
    // Moving to a page by link should read like a page load: start at the top and read the new heading.
    window.scrollTo(0, 0);
    (main.querySelector('h1') as HTMLElement | null)?.focus({ preventScroll: true });
    announce(`${route.title} page`);
  }
  first = false;
}

// ---- theme
const THEME_KEY = 'iso8583-theme';
const themeBtn = document.getElementById('theme') as HTMLButtonElement;
const systemDark = (): boolean => !!window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
function storedTheme(): string | null {
  try {
    return localStorage.getItem(THEME_KEY);
  } catch {
    return null;
  }
}
const isDark = (): boolean => (document.documentElement.getAttribute('data-theme') ? document.documentElement.getAttribute('data-theme') === 'dark' : systemDark());
function applyTheme(t: string | null): void {
  if (t === 'dark' || t === 'light') document.documentElement.setAttribute('data-theme', t);
  else document.documentElement.removeAttribute('data-theme');
  themeBtn.textContent = isDark() ? 'Light theme' : 'Dark theme';
  themeBtn.setAttribute('aria-label', isDark() ? 'Switch to the light theme' : 'Switch to the dark theme');
}
themeBtn.addEventListener('click', () => {
  const next = isDark() ? 'light' : 'dark';
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    /* storage can be blocked; the choice then lasts for this visit only */
  }
  applyTheme(next);
});
applyTheme(storedTheme());

const versionEl = document.getElementById('version');
if (versionEl) versionEl.textContent = `v${VERSION}`;

window.addEventListener('hashchange', render);
render();
