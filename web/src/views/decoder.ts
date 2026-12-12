// Decoder: paste a raw ISO 8583 message and see what every part means.
import { announce, clear, debounce, h, uid } from '../dom';
import { decodeMessage, encodeMessage, toMessage } from '../../vendor/codec';
import { bitmapView, diagnosticsList, fieldTable, mtiCard, wireView } from '../render';
import { MAX_CHARS, SAMPLES, stripEdgeNewlines } from '../data';
import { copyText } from '../download';
import { shared } from '../shared';
import type { ViewFn } from './types';

export const decoderView: ViewFn = (host, params) => {
  const inId = uid('raw');
  const input = h('textarea', { id: inId, class: 'field-input mono', rows: '5', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', 'aria-describedby': `${inId}-help`, placeholder: 'MTI (4 digits), then the 16-character hex bitmap, then the data elements' });
  const showPanId = uid('pan');
  const showPan = h('input', { type: 'checkbox', id: showPanId });
  const out = h('div', { class: 'decoded', 'aria-live': 'polite' });
  const status = h('p', { class: 'field-help', role: 'status' });

  function render(): void {
    clear(out);
    const raw = stripEdgeNewlines(input.value);
    if (raw.trim() === '') {
      status.textContent = '';
      out.appendChild(h('p', { class: 'muted' }, 'Paste a raw ISO 8583 message above, or load a sample.'));
      return;
    }
    if (raw.length > MAX_CHARS) {
      status.textContent = '';
      out.appendChild(h('p', { class: 'field-error', role: 'alert' }, `That text is too long to decode here (over ${MAX_CHARS.toLocaleString('en')} characters). ISO 8583 messages are usually a few hundred.`));
      return;
    }
    const d = decodeMessage(raw);
    const pan = showPan.checked;
    status.textContent = d.ok ? `Decoded: ${d.fields.length} data elements.` : `Decoded with ${d.diagnostics.filter(x => x.severity === 'error').length} problem(s).`;
    const section = (title: string, body: HTMLElement, extra?: HTMLElement | null): HTMLElement => h('section', { class: 'card' }, h('h2', {}, title, extra ?? null), body);
    out.append(
      section('Message type indicator', mtiCard(d.mtiInfo), h('span', { class: `pill ${d.ok ? 'pill-ok' : 'pill-bad'}` }, d.ok ? 'decoded OK' : 'problems found')),
      section('Bitmap', h('div', {}, h('p', { class: 'muted small' }, 'Each cell is one bit. A filled cell means that data element is present. Hover or focus a cell to see the field name.'), bitmapView(d))),
      section('Raw wire text', h('div', {}, wireView(d, pan), h('p', { class: 'muted small' }, 'Coloured: MTI, bitmap(s), then each data element in alternating shades.'))),
      section('Data elements', fieldTable(d.fields, pan)),
      section('Diagnostics', diagnosticsList(d.diagnostics))
    );
    const toBuilder = h('button', { type: 'button', class: 'btn btn-secondary' }, 'Edit in the builder');
    toBuilder.addEventListener('click', () => {
      shared.buildFrom = toMessage(d);
      location.hash = '#/builder';
    });
    out.appendChild(h('div', { class: 'actions' }, toBuilder));
  }
  const renderSoon = debounce(render, 300);
  input.addEventListener('input', renderSoon);
  showPan.addEventListener('change', render);

  const sampleBtns = SAMPLES.map(s => {
    const b = h('button', { type: 'button', class: 'btn btn-secondary' }, `Load sample: ${s.label}`);
    b.addEventListener('click', () => {
      input.value = encodeMessage(s.message);
      render();
      announce(`Loaded ${s.label}.`);
    });
    return b;
  });
  const copyBtn = h('button', { type: 'button', class: 'btn btn-secondary' }, 'Copy raw');
  copyBtn.addEventListener('click', async () => {
    const ok = await copyText(stripEdgeNewlines(input.value));
    copyBtn.textContent = ok ? 'Copied' : 'Copy failed';
    announce(ok ? 'Copied' : 'Copy failed');
    window.setTimeout(() => (copyBtn.textContent = 'Copy raw'), 1800);
  });
  const clearBtn = h('button', { type: 'button', class: 'btn btn-secondary' }, 'Clear');
  clearBtn.addEventListener('click', () => {
    input.value = '';
    render();
    input.focus();
  });

  host.append(
    h('h1', { tabindex: '-1' }, 'Decoder'),
    h('p', { class: 'lead' }, 'Paste a raw ISO 8583 message (ASCII, 1987 layout: MTI, bitmap, then data elements). The decoder explains the message type, shows which of the 128 bits are set, splits out every data element and checks the lengths, the bitmap and the card number.'),
    h('div', { class: 'notice' }, h('strong', {}, 'Test data only. '), 'Do not paste real card numbers. Nothing you paste leaves your browser, and the card number is masked until you choose to show it.'),
    h(
      'div',
      { class: 'panel' },
      h('label', { for: inId, class: 'field-label' }, 'Raw message'),
      input,
      h('p', { id: `${inId}-help`, class: 'field-help' }, 'The result updates as you type.'),
      status,
      h('div', { class: 'actions' }, ...sampleBtns, copyBtn, clearBtn),
      h('div', { class: 'check' }, showPan, h('label', { for: showPanId }, 'Show the full card number (field 2)'))
    ),
    out
  );

  if (shared.decodeThis !== undefined) {
    input.value = shared.decodeThis;
    shared.decodeThis = undefined;
  } else if (params.get('sample')) {
    const s = SAMPLES.find(x => x.id === params.get('sample'));
    if (s) input.value = encodeMessage(s.message);
  }
  render();
  return { dispose: () => renderSoon.cancel() };
};
