// Builder: pick an MTI, add data elements, and get the wire text with the bitmap worked out.
import { announce, clear, h, uid } from '../dom';
import { FIELD_SPECS } from '../../vendor/fields';
import { buildBitmaps, encodeMessage, formatText, validateMessage } from '../../vendor/codec';
import type { Diagnostic, Iso8583Message } from '../../vendor/types';
import { diagnosticsList, formatHint } from '../render';
import { SAMPLES } from '../data';
import { copyText, downloadText } from '../download';
import { shared } from '../shared';
import type { ViewFn } from './types';

const MTI_CHOICES = ['0100', '0110', '0200', '0210', '0400', '0410', '0420', '0430', '0800', '0810'];

export const builderView: ViewFn = host => {
  const start = shared.buildFrom ?? SAMPLES[0].message;
  shared.buildFrom = undefined;
  let mti = start.mti;
  const fields: Record<number, string> = { ...start.fields };
  let diags: Diagnostic[] = [];
  let wire: string | undefined;
  let bitmapHex: string | undefined;

  // --- MTI
  const mtiId = uid('mti');
  const mtiSel = h('select', { id: mtiId, class: 'field-input narrow' }, ...MTI_CHOICES.map(m => h('option', { value: m }, m)), h('option', { value: 'custom' }, 'Custom…'));
  const customId = uid('mti-custom');
  const mtiCustom = h('input', { type: 'text', id: customId, class: 'field-input narrow mono', maxlength: '4', inputmode: 'numeric', spellcheck: 'false', autocomplete: 'off' });
  const customWrap = h('div', { class: 'field' }, h('label', { for: customId, class: 'field-label' }, 'Custom MTI (4 digits)'), mtiCustom);
  function setMti(value: string): void {
    if (MTI_CHOICES.includes(value)) {
      mtiSel.value = value;
      customWrap.hidden = true;
    } else {
      mtiSel.value = 'custom';
      mtiCustom.value = value;
      customWrap.hidden = false;
    }
  }
  const currentMti = (): string => (mtiSel.value === 'custom' ? mtiCustom.value.trim() : mtiSel.value);
  mtiSel.addEventListener('change', () => {
    customWrap.hidden = mtiSel.value !== 'custom';
    reset();
    if (!customWrap.hidden) mtiCustom.focus();
  });
  mtiCustom.addEventListener('input', reset);
  setMti(mti);

  // --- add a field
  const addId = uid('add');
  const addSel = h('select', { id: addId, class: 'field-input' });
  const fillAdd = (): void => {
    clear(addSel);
    for (const sp of Object.values(FIELD_SPECS).filter(x => x.id >= 2 && x.id !== 65).sort((a, b) => a.id - b.id)) {
      if (fields[sp.id] === undefined) addSel.appendChild(h('option', { value: String(sp.id) }, `${sp.id} ${sp.name} (${formatHint(sp)})`));
    }
  };
  const addBtn = h('button', { type: 'button', class: 'btn' }, 'Add field');
  addBtn.addEventListener('click', () => {
    const id = Number(addSel.value);
    if (!Number.isInteger(id) || !FIELD_SPECS[id] || fields[id] !== undefined) return;
    fields[id] = '';
    reset();
    drawFields(id);
    announce(`Added field ${id}, ${FIELD_SPECS[id].name}.`);
  });

  // --- the fields table
  const fieldsHost = h('div', { class: 'fields' });
  function drawFields(focusId?: number): void {
    clear(fieldsHost);
    fillAdd();
    const ids = Object.keys(fields).map(Number).sort((a, b) => a - b);
    if (ids.length === 0) {
      fieldsHost.appendChild(h('p', { class: 'muted' }, 'No fields yet. Pick one above and press Add field.'));
      return;
    }
    const rows = ids.map(id => {
      const sp = FIELD_SPECS[id];
      const inId = uid('f');
      const input = h('input', { type: 'text', id: inId, class: 'field-input mono', value: fields[id], spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', 'data-field': String(id) });
      input.addEventListener('input', () => {
        fields[id] = input.value;
        reset();
      });
      const errs = diags.filter(d => d.field === id);
      const errId = `${inId}-err`;
      if (errs.length) input.setAttribute('aria-describedby', errId);
      const rm = h('button', { type: 'button', class: 'btn btn-secondary', 'aria-label': `Remove field ${id}, ${sp?.name ?? ''}` }, 'Remove');
      rm.addEventListener('click', () => {
        delete fields[id];
        reset();
        drawFields();
        announce(`Removed field ${id}.`);
        (host.querySelector('#' + addId) as HTMLElement | null)?.focus();
      });
      return h(
        'tr',
        {},
        h('td', {}, String(id)),
        h('th', { scope: 'row' }, h('label', { for: inId }, sp?.name ?? `Field ${id}`), h('div', { class: 'muted small' }, formatHint(sp))),
        h('td', {}, input),
        h('td', { id: errId }, ...errs.map(e => h('div', { class: `sev sev-${e.severity}` }, h('span', { class: 'sev-ic', 'aria-hidden': 'true' }, e.severity === 'error' ? '✕' : '!'), h('span', { class: 'sr-only' }, e.severity === 'error' ? 'Error: ' : 'Warning: '), e.message))),
        h('td', {}, rm)
      );
    });
    fieldsHost.appendChild(
      h('div', { class: 'tablewrap', tabindex: '0', role: 'region', 'aria-label': 'Data elements (scrolls sideways on a small screen)' }, h('table', {}, h('thead', {}, h('tr', {}, ...['Field', 'Name and format', 'Value', 'Validation', ''].map((t, i) => h('th', { scope: 'col' }, i === 4 ? h('span', { class: 'sr-only' }, 'Remove') : t)))), h('tbody', {}, ...rows)))
    );
    if (focusId !== undefined) (fieldsHost.querySelector(`[data-field="${focusId}"]`) as HTMLElement | null)?.focus();
  }

  // --- output
  const outHost = h('div', { class: 'out', 'aria-live': 'polite' });
  function message(): Iso8583Message {
    return { mti: currentMti(), fields: { ...fields } };
  }
  function reset(): void {
    diags = [];
    wire = undefined;
    bitmapHex = undefined;
    clear(outHost);
  }
  function encode(announceResult = true): boolean {
    const msg = message();
    diags = validateMessage(msg);
    wire = undefined;
    bitmapHex = undefined;
    try {
      wire = encodeMessage(msg);
      const bm = buildBitmaps(Object.keys(msg.fields).map(Number));
      bitmapHex = bm.primary + (bm.secondary ?? '');
    } catch (err) {
      if (!diags.some(d => d.severity === 'error')) diags.push({ severity: 'error', message: err instanceof Error ? err.message : String(err) });
    }
    drawFields();
    clear(outHost);
    outHost.append(h('h2', {}, 'Validation'), diagnosticsList(diags));
    if (wire !== undefined) {
      outHost.append(
        h('h2', {}, `Wire text (${wire.length} chars)`),
        h('pre', { class: 'wire', tabindex: '0', 'aria-label': 'Encoded wire text' }, h('code', {}, wire)),
        h('p', { class: 'small' }, 'Bitmap hex: ', h('code', {}, bitmapHex ?? ''))
      );
    }
    const errorCount = diags.filter(d => d.severity === 'error').length;
    if (announceResult) announce(wire !== undefined ? `Encoded. ${wire.length} characters.` : `Could not encode. ${errorCount} problem${errorCount === 1 ? '' : 's'}.`);
    return wire !== undefined;
  }

  const encodeBtn = h('button', { type: 'button', class: 'btn' }, 'Encode');
  encodeBtn.addEventListener('click', () => void encode());
  const copyBtn = h('button', { type: 'button', class: 'btn btn-secondary' }, 'Copy raw');
  copyBtn.addEventListener('click', async () => {
    if (!encode(false) || wire === undefined) return void announce('Fix the problems first, then copy.');
    const ok = await copyText(wire);
    copyBtn.textContent = ok ? 'Copied' : 'Copy failed';
    announce(ok ? 'Copied' : 'Copy failed');
    window.setTimeout(() => (copyBtn.textContent = 'Copy raw'), 1800);
  });
  const dlBtn = h('button', { type: 'button', class: 'btn btn-secondary' }, 'Download .iso8583');
  dlBtn.addEventListener('click', () => {
    downloadText(`message-${currentMti() || 'iso8583'}.iso8583`, formatText(message()));
    announce('Downloaded the message as a readable text file.');
  });
  const decodeBtn = h('button', { type: 'button', class: 'btn btn-secondary' }, 'Decode this');
  decodeBtn.addEventListener('click', () => {
    if (!encode(false) || wire === undefined) return void announce('Fix the problems first, then decode.');
    shared.decodeThis = wire;
    location.hash = '#/decoder';
  });
  const sampleBtns = SAMPLES.map(sm => {
    const b = h('button', { type: 'button', class: 'btn btn-secondary' }, `Load: ${sm.label}`);
    b.addEventListener('click', () => {
      for (const k of Object.keys(fields)) delete fields[Number(k)];
      Object.assign(fields, sm.message.fields);
      setMti(sm.message.mti);
      reset();
      drawFields();
      announce(`Loaded ${sm.label}.`);
    });
    return b;
  });

  host.append(
    h('h1', { tabindex: '-1' }, 'Builder'),
    h('p', { class: 'lead' }, 'Build a message field by field. The builder adds the bitmap and the length prefixes for you, and checks each value against the field’s format.'),
    h('div', { class: 'notice' }, h('strong', {}, 'Test data only. '), 'Use test card numbers such as 4111111111111111.'),
    h(
      'div',
      { class: 'panel' },
      h('div', { class: 'row' }, h('div', { class: 'field' }, h('label', { for: mtiId, class: 'field-label' }, 'Message type (MTI)'), mtiSel), customWrap),
      h('div', { class: 'row' }, h('div', { class: 'field grow' }, h('label', { for: addId, class: 'field-label' }, 'Add a data element'), addSel), h('div', { class: 'field' }, h('span', { class: 'field-label', 'aria-hidden': 'true' }, '\u00a0'), addBtn)),
      h('div', { class: 'actions' }, ...sampleBtns)
    ),
    fieldsHost,
    h('div', { class: 'actions' }, encodeBtn, copyBtn, dlBtn, decodeBtn),
    outHost
  );
  drawFields();
};
