// Reference: searchable tables of data elements and code lists.
import { announce, clear, debounce, h, uid } from '../dom';
import { ACCOUNT_TYPES, CURRENCY_CODES, FIELD_SPECS, PIN_CAPABILITY, POS_CONDITION_CODES, POS_ENTRY_MODES, PROCESSING_CODES, RESPONSE_CODES } from '../../vendor/fields';
import { formatHint } from '../render';
import type { ViewFn } from './types';

interface Table {
  id: string;
  label: string;
  intro: string;
  heads: string[];
  rows: () => Array<{ cells: Array<string | Node>; search: string }>;
}

const codeRows = (m: Record<string, string>) =>
  Object.entries(m)
    .sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
    .map(([k, v]) => ({ cells: [h('code', {}, k), v], search: `${k} ${v}`.toLowerCase() }));

const TABLES: Table[] = [
  {
    id: 'fields',
    label: 'Data elements',
    intro: 'Fields 2 to 128. A format like n..19 LLVAR means numeric, up to 19 characters, with a 2-digit length prefix.',
    heads: ['#', 'Name', 'Format', 'Description'],
    rows: () =>
      Object.values(FIELD_SPECS)
        .sort((a, b) => a.id - b.id)
        .map(sp => ({
          cells: [String(sp.id), sp.name, h('code', {}, formatHint(sp)), h('div', {}, sp.description, sp.notes ? h('div', { class: 'muted small' }, `Tip: ${sp.notes}`) : null)],
          search: `${sp.id} ${sp.name} ${formatHint(sp)} ${sp.description} ${sp.notes ?? ''}`.toLowerCase()
        }))
  },
  { id: 'resp', label: 'Response codes (39)', intro: 'The issuer answers with one of these in field 39. 00 means approved.', heads: ['Code', 'Meaning'], rows: () => codeRows(RESPONSE_CODES) },
  { id: 'proc', label: 'Processing codes (3)', intro: 'The first two digits of field 3 say what kind of transaction this is.', heads: ['Code', 'Transaction type'], rows: () => codeRows(PROCESSING_CODES) },
  { id: 'acct', label: 'Account types (3)', intro: 'The 3rd/4th and 5th/6th digits of field 3 give the account types.', heads: ['Code', 'Account'], rows: () => codeRows(ACCOUNT_TYPES) },
  { id: 'pos', label: 'POS entry modes (22)', intro: 'The first two digits of field 22 say how the card data was captured.', heads: ['Mode', 'Meaning'], rows: () => codeRows(POS_ENTRY_MODES) },
  { id: 'pin', label: 'PIN capability (22)', intro: 'The third digit of field 22 tells the issuer whether a PIN was possible.', heads: ['Digit', 'Meaning'], rows: () => codeRows(PIN_CAPABILITY) },
  { id: 'cond', label: 'POS condition codes (25)', intro: 'Field 25 describes the conditions at the point of service.', heads: ['Code', 'Meaning'], rows: () => codeRows(POS_CONDITION_CODES) },
  { id: 'cur', label: 'Currencies (49)', intro: 'Numeric currency codes used in fields 49, 50 and 51.', heads: ['Numeric', 'Currency'], rows: () => codeRows(CURRENCY_CODES) }
];

export const referenceView: ViewFn = (host, params) => {
  const wanted = TABLES.find(t => t.id === params.get('t')) ?? TABLES[0];
  const tabId = uid('tab');
  const tabs = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Reference tables' });
  const panel = h('div', { class: 'tabpanel', role: 'tabpanel', tabindex: '-1' });
  const buttons: HTMLButtonElement[] = [];
  let query = '';
  let current = wanted;

  const filterId = uid('filter');
  const filter = h('input', { type: 'search', id: filterId, class: 'field-input', autocomplete: 'off', spellcheck: 'false', 'aria-controls': 'ref-results' });
  const count = h('p', { class: 'field-help', role: 'status' });
  const results = h('div', { id: 'ref-results' });

  function draw(): void {
    clear(results);
    const all = current.rows();
    const q = query.trim().toLowerCase();
    const rows = q ? all.filter(r => r.search.includes(q)) : all;
    count.textContent = `${rows.length} of ${all.length} shown`;
    if (rows.length === 0) {
      results.appendChild(h('p', { class: 'muted' }, 'Nothing matches that filter.'));
      return;
    }
    results.appendChild(
      h(
        'div',
        { class: 'tablewrap tall', tabindex: '0', role: 'region', 'aria-label': `${current.label} table` },
        h('table', {}, h('thead', {}, h('tr', {}, ...current.heads.map(t => h('th', { scope: 'col' }, t)))), h('tbody', {}, ...rows.map(r => h('tr', {}, ...r.cells.map((c, i) => h(i === 0 ? 'th' : 'td', i === 0 ? { scope: 'row' } : {}, c))))))
      )
    );
  }
  const drawSoon = debounce(draw, 150);
  filter.addEventListener('input', () => {
    query = filter.value;
    drawSoon();
  });

  function select(t: Table, move: boolean): void {
    current = t;
    buttons.forEach((b, i) => {
      const on = TABLES[i] === t;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    });
    panel.setAttribute('aria-labelledby', `${tabId}-${t.id}`);
    filter.setAttribute('placeholder', `Filter ${t.label.toLowerCase()}`);
    intro.textContent = t.intro;
    draw();
    history.replaceState(null, '', `#/reference?t=${t.id}`);
    if (move) announce(`${t.label}.`);
  }

  TABLES.forEach((t, i) => {
    const b = h('button', { type: 'button', role: 'tab', id: `${tabId}-${t.id}`, class: 'tab', 'aria-controls': `${tabId}-panel` }, t.label);
    b.addEventListener('click', () => select(t, true));
    b.addEventListener('keydown', ev => {
      const k = (ev as KeyboardEvent).key;
      const to = k === 'ArrowRight' ? (i + 1) % TABLES.length : k === 'ArrowLeft' ? (i + TABLES.length - 1) % TABLES.length : k === 'Home' ? 0 : k === 'End' ? TABLES.length - 1 : -1;
      if (to < 0) return;
      ev.preventDefault();
      buttons[to].focus();
      select(TABLES[to], true);
    });
    buttons.push(b);
    tabs.appendChild(b);
  });
  panel.id = `${tabId}-panel`;
  const intro = h('p', { class: 'muted' });
  panel.append(intro, h('div', { class: 'field' }, h('label', { for: filterId, class: 'field-label' }, 'Filter'), filter), count, results);

  host.append(h('h1', { tabindex: '-1' }, 'Field reference'), h('p', { class: 'lead' }, 'Every data element of the 1987 layout and the code lists the simulator uses. Type in the filter box to narrow a table.'), tabs, panel);
  select(wanted, false);
  return { dispose: () => drawSoon.cancel() };
};
