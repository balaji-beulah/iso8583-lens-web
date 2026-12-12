// The website's colours, in one place. build-web.js turns this into CSS; test/web.js checks the contrast.
// Look: warm paper and navy ink in light mode, deep navy in dark mode, teal accent. Wire text always sits on a dark "terminal" panel.

const LIGHT = {
  bg: '#faf6ee', surface: '#ffffff', surface2: '#f0eadd', text: '#1a2838', muted: '#52606e',
  border: '#cdc4b3', inputBorder: '#6f7b87', accent: '#0a6670', accentText: '#ffffff', accentSoft: '#d9eeee',
  link: '#0a5a8c', good: '#146b2e', bad: '#b3261e', warn: '#8f5400', info: '#1b5fb3',
  hover: '#ece5d6', focus: '#0b57d0', hl: '#fde9b8'
};
const DARK = {
  bg: '#0d1620', surface: '#15222f', surface2: '#1c2d3d', text: '#e4ecf4', muted: '#a2b2c2',
  border: '#2c4054', inputBorder: '#8aa1b6', accent: '#5fd0c8', accentText: '#06201f', accentSoft: '#173a3c',
  link: '#7cc0ff', good: '#5bd98a', bad: '#ff8f86', warn: '#f2b765', info: '#8ab8ff',
  hover: '#1f3144', focus: '#7cb4ff', hl: '#5a4513'
};
// Same in both themes: the dark panel that holds wire text and XML-like output.
const TERM = {
  termBg: '#0b141d', termText: '#d9e6f2', termMuted: '#93a6b8',
  termMti: '#ffc46b', termMtiBg: '#4a3410',
  termBmp: '#7fe6dc', termBmpBg: '#0f3f3d',
  termSeg0Bg: '#1b3347', termSeg1Bg: '#274660',
  termHeadBg: '#17283a'
};

// [foreground key, background key, minimum ratio, what it is]
const TEXT_PAIRS = [
  ['text', 'bg', 4.5], ['text', 'surface', 4.5], ['text', 'surface2', 4.5], ['text', 'hover', 4.5], ['text', 'accentSoft', 4.5], ['text', 'hl', 4.5],
  ['muted', 'bg', 4.5], ['muted', 'surface', 4.5], ['muted', 'surface2', 4.5], ['muted', 'hover', 4.5],
  ['accentText', 'accent', 4.5], ['link', 'bg', 4.5], ['link', 'surface', 4.5], ['link', 'surface2', 4.5],
  ['good', 'bg', 4.5], ['good', 'surface', 4.5], ['bad', 'bg', 4.5], ['bad', 'surface', 4.5],
  ['warn', 'bg', 4.5], ['warn', 'surface', 4.5], ['info', 'bg', 4.5], ['info', 'surface', 4.5]
];
const GRAPHIC_PAIRS = [['inputBorder', 'surface', 3], ['inputBorder', 'bg', 3], ['focus', 'bg', 3], ['focus', 'surface', 3], ['accent', 'bg', 3], ['accent', 'surface', 3], ['info', 'surface', 3], ['warn', 'surface', 3], ['good', 'surface', 3], ['bad', 'surface', 3]];
const TERM_PAIRS = [['termText', 'termBg', 4.5], ['termMuted', 'termBg', 4.5], ['termMti', 'termMtiBg', 4.5], ['termBmp', 'termBmpBg', 4.5], ['termText', 'termSeg0Bg', 4.5], ['termText', 'termSeg1Bg', 4.5], ['termText', 'termHeadBg', 4.5], ['termMti', 'termBg', 4.5], ['termBmp', 'termBg', 4.5]];

function lum(hex) {
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function ratio(a, b) {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
/** Returns a list of failures; empty when every pair passes. */
function checkContrast() {
  const out = [];
  for (const [name, p] of [['light', { ...LIGHT, ...TERM }], ['dark', { ...DARK, ...TERM }]]) {
    for (const [f, b, min] of [...TEXT_PAIRS, ...GRAPHIC_PAIRS, ...TERM_PAIRS]) {
      const r = ratio(p[f], p[b]);
      if (r < min) out.push(`${name}: ${f} ${p[f]} on ${b} ${p[b]} is ${r.toFixed(2)}:1 (needs ${min}:1)`);
    }
  }
  return out;
}

const kebab = k => k.replace(/[A-Z]/g, m => '-' + m.toLowerCase());
const block = (p) => Object.entries(p).map(([k, v]) => `  --${kebab(k)}: ${v};`).join('\n');
/** The palette as CSS: light by default, dark when the system asks for it, and the manual toggle on top. */
function themeCss() {
  return `:root {\n  color-scheme: light;\n${block(LIGHT)}\n${block(TERM)}\n}\n` +
    `@media (prefers-color-scheme: dark) {\n  :root:not([data-theme="light"]) {\n    color-scheme: dark;\n${block(DARK).replace(/^/gm, '  ')}\n  }\n}\n` +
    `:root[data-theme="dark"] {\n  color-scheme: dark;\n${block(DARK)}\n}\n`;
}

module.exports = { LIGHT, DARK, TERM, checkContrast, themeCss, ratio };
