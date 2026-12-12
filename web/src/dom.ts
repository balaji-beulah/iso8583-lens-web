// Small DOM helpers. Everything on the page is built with createElement and textContent, never innerHTML,
// so text from a pasted message, a field value or the address bar can never become markup.

export type Child = Node | string | number | null | undefined | false;
export type AttrValue = string | number | boolean | null | undefined | ((ev: Event) => void);
export type Attrs = Record<string, AttrValue>;

export function append(parent: Node, children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    parent.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
}

function apply(el: Element, attrs: Attrs): void {
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (typeof v === 'function') el.addEventListener(k.replace(/^on/, ''), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
}

/** h('button', { class: 'btn', onclick: fn }, 'Label') */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  apply(el, attrs);
  append(el, children);
  return el;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
export function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  apply(el, attrs);
  append(el, children);
  return el;
}

export function clear(node: Node): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

let live: HTMLElement | null = null;
/** Says something to screen readers without moving focus. */
export function announce(message: string): void {
  live ??= document.getElementById('live');
  if (!live) return;
  live.textContent = '';
  // A short delay makes a repeated message be read again.
  window.setTimeout(() => live && (live.textContent = message), 40);
}

let counter = 0;
export const uid = (prefix: string): string => `${prefix}-${++counter}`;

export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number): ((...a: A) => void) & { cancel(): void } {
  let t: number | undefined;
  const wrapped = (...a: A): void => {
    window.clearTimeout(t);
    t = window.setTimeout(() => fn(...a), ms);
  };
  wrapped.cancel = (): void => window.clearTimeout(t);
  return wrapped;
}

export const reducedMotion = (): boolean => !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
