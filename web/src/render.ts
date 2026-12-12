// Building blocks for showing a decoded message. All DOM nodes; no HTML strings.
import { h } from './dom';
import { getFieldSpec } from '../vendor/fields';
import { maskPan } from '../vendor/codec';
import type { DecodedField, DecodeResult, Diagnostic, FieldSpec, MtiInfo } from '../vendor/types';

export const fieldName = (id: number): string => getFieldSpec(id)?.name ?? `Field ${id}`;

/** e.g. "n..19 LLVAR", "n12 fixed" */
export function formatHint(spec?: FieldSpec): string {
  if (!spec) return '';
  const fixed = spec.format === 'fixed';
  return `${spec.type}${fixed ? spec.maxLength : '..' + spec.maxLength} ${fixed ? 'fixed' : spec.format === 'llvar' ? 'LLVAR' : 'LLLVAR'}`;
}

/** The value as the visitor may see it: the card number (field 2) is masked unless they ask for it. */
export const shownValue = (id: number, value: string, showPan: boolean): string => (id === 2 && !showPan ? maskPan(value) : value);

/** Masks the card number inside a raw wire string. Same length, so every offset still lines up. */
export function maskRawWire(raw: string, fields: DecodedField[], showPan: boolean): string {
  if (showPan) return raw;
  let out = raw;
  for (const f of fields) {
    if (f.id !== 2) continue;
    const masked = maskPan(f.value);
    if (masked.length !== f.value.length) continue;
    const start = f.offset + (f.lengthPrefix?.length ?? 0);
    if (start + f.value.length > out.length) continue;
    out = out.slice(0, start) + masked + out.slice(start + f.value.length);
  }
  return out;
}

/** The wire text with colour bands: MTI, bitmap(s), then each data element in alternating shades. */
export function wireView(d: DecodeResult, showPan: boolean): HTMLElement {
  const shown = maskRawWire(d.raw, d.fields, showPan);
  const len = shown.length;
  const clamp = (n: number): number => Math.max(0, Math.min(len, n));
  const spans: Array<{ start: number; end: number; cls: string; title?: string }> = [
    { start: 0, end: 4, cls: 'w-mti', title: 'Message type indicator' },
    { start: 4, end: 4 + d.primaryBitmap.length + (d.secondaryBitmap?.length ?? 0), cls: 'w-bmp', title: 'Bitmap' }
  ];
  d.fields.forEach((f, i) => spans.push({ start: f.offset, end: f.offset + f.length, cls: i % 2 === 0 ? 'w-s0' : 'w-s1', title: `Field ${f.id}: ${f.name}` }));
  spans.sort((a, b) => a.start - b.start);
  const code = h('code', {});
  let cursor = 0;
  for (const sp of spans) {
    const start = clamp(Math.max(sp.start, cursor));
    const end = clamp(sp.end);
    if (end <= start) continue;
    if (start > cursor) code.appendChild(document.createTextNode(shown.slice(cursor, start)));
    code.appendChild(h('span', { class: sp.cls, title: sp.title }, shown.slice(start, end)));
    cursor = end;
  }
  if (cursor < len) code.appendChild(document.createTextNode(shown.slice(cursor)));
  return h('pre', { class: 'wire', tabindex: '0', 'aria-label': 'Raw wire text, coloured by part' }, code);
}

export function diagnosticsList(diags: Diagnostic[]): HTMLElement {
  if (diags.length === 0) return h('p', { class: 'sev sev-ok' }, h('span', { class: 'sev-ic', 'aria-hidden': 'true' }, '✓'), h('span', {}, 'No problems found.'));
  const ic: Record<string, string> = { error: '✕', warning: '!', info: 'i' };
  const word: Record<string, string> = { error: 'Error', warning: 'Warning', info: 'Note' };
  return h(
    'ul',
    { class: 'diags' },
    ...diags.map(d =>
      h(
        'li',
        { class: `sev sev-${d.severity}` },
        h('span', { class: 'sev-ic', 'aria-hidden': 'true' }, ic[d.severity] ?? '?'),
        h('span', { class: 'sr-only' }, `${word[d.severity] ?? d.severity}: `),
        h('span', {}, d.field !== undefined ? h('strong', {}, `Field ${d.field}: `) : null, d.message)
      )
    )
  );
}

export function mtiCard(info: MtiInfo): HTMLElement {
  const digits = (info.mti + '????').slice(0, 4).split('');
  const captions = ['Version', 'Class', 'Function', 'Origin'];
  return h(
    'div',
    {},
    h('ol', { class: 'mti', 'aria-label': 'MTI digits' }, ...digits.map((c, i) => h('li', {}, h('span', { class: 'mti-d' }, c), h('span', { class: 'mti-c' }, captions[i])))),
    h(
      'dl',
      { class: 'kv' },
      h('dt', {}, 'Status'),
      h('dd', {}, h('span', { class: `pill ${info.valid ? 'pill-ok' : 'pill-bad'}` }, info.valid ? 'Valid' : 'Not recognised')),
      h('dt', {}, 'Standard'),
      h('dd', {}, info.version),
      h('dt', {}, 'Class'),
      h('dd', {}, info.messageClass),
      h('dt', {}, 'Function'),
      h('dd', {}, info.messageFunction),
      h('dt', {}, 'Origin'),
      h('dd', {}, info.origin)
    ),
    h('p', {}, info.summary)
  );
}

/** 128-cell bitmap grid. Set bits are filled; hover or focus a cell for its field name. */
export function bitmapView(d: DecodeResult): HTMLElement {
  const set = new Set(d.bitsSet);
  const grid = h('div', { class: 'bitgrid', role: 'list', 'aria-label': 'Bitmap, bits 1 to 128' });
  for (let n = 1; n <= 128; n++) {
    const on = set.has(n);
    const label = n === 1 ? 'Secondary bitmap present' : n === 65 ? 'Reserved (unused)' : fieldName(n);
    grid.appendChild(h('div', { class: `bit${on ? ' on' : ''}${n === 65 ? ' res' : ''}`, role: 'listitem', title: `${n}: ${label}${on ? ' (set)' : ''}`, 'aria-label': `Bit ${n}, ${label}, ${on ? 'set' : 'not set'}` }, String(n)));
  }
  const present = d.bitsSet.filter(n => n !== 1).join(', ');
  return h(
    'div',
    {},
    grid,
    h(
      'dl',
      { class: 'kv' },
      h('dt', {}, 'Primary'),
      h('dd', { class: 'mono' }, d.primaryBitmap || '(none)'),
      d.secondaryBitmap ? h('dt', {}, 'Secondary') : null,
      d.secondaryBitmap ? h('dd', { class: 'mono' }, d.secondaryBitmap) : null,
      h('dt', {}, 'Fields present'),
      h('dd', {}, present || 'none')
    )
  );
}

export function fieldTable(fields: DecodedField[], showPan: boolean, highlight: number[] = []): HTMLElement {
  if (fields.length === 0) return h('p', { class: 'muted' }, 'No data elements.');
  const hl = new Set(highlight);
  return h(
    'div',
    { class: 'tablewrap', tabindex: '0', role: 'region', 'aria-label': 'Data elements (scrolls sideways on a small screen)' },
    h(
      'table',
      {},
      h('thead', {}, h('tr', {}, ...['Field', 'Name', 'Wire length', 'Value', 'Meaning'].map(t => h('th', { scope: 'col' }, t)))),
      h(
        'tbody',
        {},
        ...fields.map(f =>
          h(
            'tr',
            { class: hl.has(f.id) ? 'hl' : null, title: `offset ${f.offset}, ${f.length} chars on the wire` },
            h('td', {}, String(f.id)),
            h('td', {}, f.name, hl.has(f.id) ? h('span', { class: 'sr-only' }, ' (this step is about this field)') : null),
            h('td', { class: 'mono' }, f.lengthPrefix ? `${f.lengthPrefix} (${f.value.length} chars)` : `fixed, ${f.value.length} chars`),
            h('td', { class: 'val' }, shownValue(f.id, f.value, showPan)),
            h('td', {}, f.meaning ?? '')
          )
        )
      )
    )
  );
}
