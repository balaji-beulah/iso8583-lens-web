// Simulator: walk a card transaction through Terminal, Acquirer, Network and a mock Issuer,
// with an animated sequence diagram, the issuer's rule trace and a plain-English explanation of every step.
import { announce, clear, h, reducedMotion, s, uid } from '../dom';
import { DEFAULT_ISSUER_CONFIG, SCENARIOS, runScenario } from '../../vendor/simulator';
import { decodeMessage } from '../../vendor/codec';
import { RESPONSE_CODES } from '../../vendor/fields';
import type { Actor, IssuerConfig, RuleTrace, Scenario, ScenarioRun, ScenarioStep } from '../../vendor/types';
import { fieldTable, maskRawWire } from '../render';
import { copyText } from '../download';
import type { ViewFn } from './types';

const ACTORS: Actor[] = ['Terminal', 'Acquirer', 'Network', 'Issuer'];

/** A step the simulator shows but that is not an ISO 8583 message: the card is read at the merchant's terminal. */
const CARD_TAP_STEP = {
  kind: 'tap' as const,
  label: 'Card read at the terminal',
  from: 'Terminal' as Actor,
  to: 'Acquirer' as Actor,
  explanation:
    'The card is read at the till or card reader and the amount is entered there. This hop is the merchant side and is not ISO 8583: the terminal passes the sale to its acquirer in a format of the acquirer’s choosing. The ISO 8583 messages start from the acquirer, on the next step.'
};
type DisplayStep = typeof CARD_TAP_STEP | (ScenarioStep & { kind?: 'iso' });
const ACTOR_NOTE: Record<Actor, string> = {
  Terminal: 'The card reader or till',
  Acquirer: "The merchant's bank",
  Network: 'The card network',
  Issuer: "The cardholder's bank"
};
const W = 760;
const LANE = 170;
const X0 = 95;
const TOP = 74;
const GAP = 52;
const actorX = (a: Actor): number => X0 + ACTORS.indexOf(a) * LANE;

/** What the transaction looks like after each message, in words a beginner can follow. */
function statusAfter(steps: DisplayStep[], i: number): { label: string; tone: 'progress' | 'good' | 'bad' | 'warn' } {
  const st = steps[i];
  if (st.kind === 'tap') return { label: 'Card read', tone: 'progress' };
  const code = st.message.fields[39];
  const mti = st.message.mti;
  const isResponse = mti[2] === '1' || mti[2] === '3';
  if (!isResponse) {
    if (mti.startsWith('04')) return { label: 'Reversal requested', tone: 'warn' };
    if (mti.startsWith('08')) return { label: 'Network message sent', tone: 'progress' };
    return { label: st.to === 'Issuer' ? 'Request reached the issuer' : 'Request on its way', tone: 'progress' };
  }
  if (st.from === 'Issuer' && st.to === 'Network') return code === '00' ? { label: 'Issuer approved', tone: 'good' } : { label: `Issuer declined (${code})`, tone: 'bad' };
  return code === '00' ? { label: 'Approved', tone: 'good' } : { label: `Declined (${code ?? '?'})`, tone: 'bad' };
}

function ruleTrace(step: ScenarioStep): HTMLElement | null {
  const trace: RuleTrace[] = step.trace ?? [];
  if (trace.length === 0) return null;
  const code = step.message.fields[39];
  let decisive = -1;
  trace.forEach((t, i) => {
    if (t.responseCode === code) decisive = i;
  });
  return h(
    'div',
    {},
    h('h3', {}, 'Issuer rule trace'),
    h('p', { class: 'muted small' }, 'Rules run in order. The last rule that fires decides field 39.'),
    h(
      'ol',
      { class: 'trace' },
      ...trace.map((t, i) =>
        h(
          'li',
          { class: i === decisive ? 'decisive' : null },
          h('strong', {}, t.ruleId),
          ' → ',
          h('code', {}, t.responseCode),
          i === decisive ? h('span', { class: 'pill pill-ok' }, 'decisive') : null,
          h('div', {}, t.description)
        )
      )
    )
  );
}

export const simulatorView: ViewFn = (host, params) => {
  const reduce = reducedMotion();
  let run: ScenarioRun | undefined;
  /** The card-tap step followed by the run's ISO 8583 steps. Index 0 is always the card read. */
  let steps: DisplayStep[] = [];
  const isoIndex = (i: number): number => i - 1;
  let cur = -1; // -1 = nothing shown yet
  let playing = false;
  let timer: number | undefined;
  let speed = 1;
  let scenario: Scenario = SCENARIOS.find(x => x.id === params.get('s')) ?? SCENARIOS[0];

  // ---------------------------------------------------------------- controls
  const scId = uid('sc');
  const scSel = h('select', { id: scId, class: 'field-input' }, ...SCENARIOS.map(x => h('option', { value: x.id }, x.title)));
  scSel.value = scenario.id;
  const scDesc = h('p', { class: 'muted' });
  const paramsHost = h('div', { class: 'row' });
  const errBox = h('p', { class: 'field-error', role: 'alert' });
  const inputs = new Map<string, HTMLInputElement>();

  function drawParams(): void {
    clear(paramsHost);
    inputs.clear();
    scDesc.textContent = scenario.description;
    for (const p of scenario.params) {
      const id = uid('p');
      const preset = params.get(p.key);
      const input = h('input', { type: 'text', id, class: 'field-input mono', value: preset ?? p.default, spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', 'aria-describedby': p.help ? `${id}-help` : null });
      input.addEventListener('input', () => (errBox.textContent = ''));
      inputs.set(p.key, input);
      paramsHost.appendChild(h('div', { class: 'field' }, h('label', { for: id, class: 'field-label' }, p.label), input, p.help ? h('p', { id: `${id}-help`, class: 'field-help' }, p.help) : null));
    }
  }
  scSel.addEventListener('change', () => {
    scenario = SCENARIOS.find(x => x.id === scSel.value) ?? SCENARIOS[0];
    params.forEach((_v, k) => params.delete(k));
    drawParams();
  });

  const limitId = uid('limit');
  const limitIn = h('input', { type: 'text', id: limitId, class: 'field-input mono', value: String(DEFAULT_ISSUER_CONFIG.creditLimitMinor), inputmode: 'numeric', spellcheck: 'false', autocomplete: 'off' });
  const pinId = uid('pin');
  const pinIn = h('input', { type: 'text', id: pinId, class: 'field-input mono', value: DEFAULT_ISSUER_CONFIG.validPinBlock, spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off' });
  const issuer = h(
    'details',
    { class: 'details' },
    h('summary', {}, 'Issuer settings'),
    h('div', { class: 'row' }, h('div', { class: 'field' }, h('label', { for: limitId, class: 'field-label' }, 'Credit limit (minor units)'), limitIn), h('div', { class: 'field' }, h('label', { for: pinId, class: 'field-label' }, 'Valid PIN block (hex)'), pinIn)),
    h('p', { class: 'muted small' }, 'Amounts above the limit are declined with 51. A PIN block (field 52) other than this one is declined with 55.')
  );

  const runBtn = h('button', { type: 'button', class: 'btn' }, 'Run scenario');

  // ---------------------------------------------------------------- the player
  const result = h('section', { class: 'result', 'aria-label': 'Simulation result', hidden: true });
  const prevBtn = h('button', { type: 'button', class: 'btn btn-secondary', 'aria-label': 'Previous step' }, '◀ Back');
  const playBtn = h('button', { type: 'button', class: 'btn' }, '▶ Play');
  const nextBtn = h('button', { type: 'button', class: 'btn btn-secondary', 'aria-label': 'Next step' }, 'Next ▶');
  const restartBtn = h('button', { type: 'button', class: 'btn btn-secondary' }, '↺ Restart');
  const speedId = uid('speed');
  const speedSel = h('select', { id: speedId, class: 'field-input narrow', 'aria-label': 'Playback speed' }, h('option', { value: '0.5' }, '0.5×'), h('option', { value: '1', selected: true }, '1×'), h('option', { value: '2' }, '2×'));
  const allBtn = h('button', { type: 'button', class: 'btn btn-secondary', 'aria-pressed': 'false' }, 'Show all');
  const statusBar = h('ol', { class: 'status-bar', 'aria-label': 'Transaction status' });
  const caption = h('section', { class: 'caption', 'aria-live': 'polite' });
  const svgHost = h('div', { class: 'diagram', tabindex: '0', role: 'region', 'aria-label': 'Message sequence diagram. Scroll sideways if it does not fit.' });
  const detail = h('div', { class: 'step-detail' });
  let showAll = false;
  let svgEl: SVGSVGElement | undefined;
  let envelope: SVGGElement | undefined;

  function stopTimer(): void {
    playing = false;
    if (timer !== undefined) window.clearTimeout(timer);
    timer = undefined;
  }

  function drawStatusBar(): void {
    clear(statusBar);
    if (!run) return;
    const seen: Array<{ label: string; tone: string; at: number }> = [];
    steps.forEach((_x, i) => {
      const st = statusAfter(steps, i);
      if (!seen.length || seen[seen.length - 1].label !== st.label) seen.push({ ...st, at: i });
    });
    const activeIdx = showAll ? seen.length - 1 : seen.reduce((a, p, i) => (p.at <= cur ? i : a), -1);
    seen.forEach((p, i) => {
      const state = i === activeIdx ? 'current' : i < activeIdx ? 'done' : 'future';
      statusBar.appendChild(h('li', { class: `stage tone-${p.tone} ${state}`, 'aria-current': state === 'current' ? 'step' : null }, p.label));
    });
  }

  function drawDiagram(): void {
    clear(svgHost);
    if (!run) return;
    const r = run;
    const height = TOP + steps.length * GAP + 16;
    const svg = s('svg', { viewBox: `0 0 ${W} ${height}`, width: String(W), height: String(height), role: 'group', 'aria-label': 'Messages between the parties' });
    for (const a of ACTORS) {
      const x = actorX(a);
      svg.append(s('rect', { class: 'actor', x: x - 66, y: 8, width: 132, height: 44, rx: 6 }), s('text', { class: 'actor-name', x, y: 27, 'text-anchor': 'middle' }, a), s('text', { class: 'actor-note', x, y: 43, 'text-anchor': 'middle' }, ACTOR_NOTE[a]), s('line', { class: 'life', x1: x, y1: 52, x2: x, y2: height - 6 }));
    }
    steps.forEach((st, i) => {
      const y = TOP + i * GAP;
      const x1 = actorX(st.from);
      const x2 = actorX(st.to);
      const dir = x2 >= x1 ? 1 : -1;
      const visible = showAll || i <= cur;
      const label = st.kind === 'tap' ? 'Card read' : `${i + 1}. ${st.label}`;
      const g = s(
        'g',
        { class: `stp${visible ? '' : ' off'}${i === cur && !showAll ? ' cur' : ''}${st.kind !== 'tap' && st.message.fields[39] && st.message.fields[39] !== '00' ? ' bad' : ''}${st.kind === 'tap' ? ' tap' : ''}`, 'data-i': String(i), tabindex: visible ? '0' : '-1', role: 'button', 'aria-label': `Step ${i + 1}: ${st.label}, ${st.from} to ${st.to}` },
        s('rect', { class: 'hit', x: Math.min(x1, x2), y: y - 24, width: Math.abs(x2 - x1), height: 38 }),
        s('line', { class: 'arr', x1, y1: y, x2: x2 - dir * 9, y2: y }),
        s('polygon', { class: 'head', points: `${x2},${y} ${x2 - dir * 10},${y - 5} ${x2 - dir * 10},${y + 5}` }),
        s('text', { class: 'lbl', x: (x1 + x2) / 2, y: y - 8, 'text-anchor': 'middle' }, label)
      );
      g.addEventListener('click', () => go(i, false));
      g.addEventListener('keydown', ev => {
        const k = (ev as KeyboardEvent).key;
        if (k === 'Enter' || k === ' ') {
          ev.preventDefault();
          go(i, false);
        }
      });
      svg.appendChild(g);
    });
    envelope = s('g', { class: 'env', 'aria-hidden': 'true' }, s('rect', { x: -10, y: -7, width: 20, height: 14, rx: 2 }), s('path', { d: 'M -10 -7 L 0 1 L 10 -7' }));
    svg.appendChild(envelope);
    svgEl = svg;
    svgHost.appendChild(svg);
  }

  function drawCaption(): void {
    clear(caption);
    if (!run) return;
    if (cur < 0 && !showAll) {
      caption.append(h('p', { class: 'muted' }, reduce ? 'Use Next to step through the transaction, or choose Show all.' : 'Press Play to follow the transaction one message at a time, or choose Show all.'));
      return;
    }
    const i = showAll ? steps.length - 1 : cur;
    const st = steps[i];
    const status = statusAfter(steps, i);
    const code = st.kind === 'tap' ? undefined : st.message.fields[39];
    const badge = st.kind === 'tap' ? h('span', { class: 'badge-tap' }, 'not ISO 8583') : h('span', { class: 'badge-mti' }, st.message.mti);
    caption.append(
      h('div', { class: 'cap-head' }, badge, h('strong', {}, st.label), h('span', { class: 'muted' }, ` Step ${i + 1} of ${steps.length}`)),
      h('p', { class: 'muted small' }, `${st.from} → ${st.to}`),
      h('p', {}, st.explanation),
      h('p', { class: 'cap-status' }, `Status: ${status.label}.`, code ? ` Response code ${code}: ${RESPONSE_CODES[code] ?? 'see the reference'}.` : '')
    );
  }

  function drawDetail(): void {
    clear(detail);
    if (!run) return;
    const idxs = showAll ? steps.map((_x, i) => i) : cur >= 0 ? [cur] : [];
    for (const i of idxs) {
      const st = steps[i];
      if (st.kind === 'tap') {
        detail.appendChild(
          h(
            'section',
            { class: 'card', id: `step-${i}` },
            h('h2', {}, `Step ${i + 1}: ${st.label}`),
            h('p', { class: 'muted' }, `${st.from} → ${st.to}`),
            h('p', {}, st.explanation),
            h('p', { class: 'small muted' }, 'There is no ISO 8583 wire text for this step. The next step is the first ISO 8583 message.')
          )
        );
        continue;
      }
      const decoded = decodeMessage(st.raw);
      const raw = maskRawWire(st.raw, decoded.fields, false);
      const copy = h('button', { type: 'button', class: 'btn btn-secondary' }, 'Copy raw');
      copy.addEventListener('click', async () => {
        const ok = await copyText(raw);
        copy.textContent = ok ? 'Copied' : 'Copy failed';
        announce(ok ? 'Copied' : 'Copy failed');
        window.setTimeout(() => (copy.textContent = 'Copy raw'), 1800);
      });
      detail.appendChild(
        h(
          'section',
          { class: 'card', id: `step-${i}` },
          h('h2', {}, `Step ${i + 1}: ${st.label}`),
          h('p', { class: 'muted' }, `${st.from} → ${st.to}`),
          h('h3', {}, 'Raw wire text'),
          h('pre', { class: 'wire', tabindex: '0', 'aria-label': `Wire text of step ${i + 1}, card number masked` }, h('code', {}, raw)),
          h('div', { class: 'actions' }, copy),
          h('h3', {}, 'Decoded fields'),
          h('p', { class: 'muted small' }, 'Highlighted rows are the fields this step is about. The card number is masked.'),
          fieldTable(decoded.fields, false, st.highlightFields),
          ruleTrace(st)
        )
      );
    }
  }

  function drawControls(): void {
    const n = steps.length;
    prevBtn.disabled = cur <= -1 && !showAll;
    nextBtn.disabled = showAll || cur >= n - 1;
    playBtn.textContent = playing ? '⏸ Pause' : '▶ Play';
    playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    allBtn.setAttribute('aria-pressed', String(showAll));
  }

  function keepInView(): void {
    if (!run || cur < 0 || !svgEl) return;
    const box = svgHost;
    if (box.scrollWidth <= box.clientWidth + 1) return;
    const scale = svgEl.getBoundingClientRect().width / W || 1;
    const st = steps[cur];
    const from = Math.min(actorX(st.from), actorX(st.to)) * scale;
    const to = Math.max(actorX(st.from), actorX(st.to)) * scale;
    const pad = 28;
    let target = box.scrollLeft;
    if (to + pad > box.scrollLeft + box.clientWidth) target = to + pad - box.clientWidth;
    if (from - pad < target) target = Math.max(0, from - pad);
    if (Math.abs(target - box.scrollLeft) > 1) box.scrollTo({ left: target, behavior: reduce ? 'auto' : 'smooth' });
  }

  function travel(i: number): void {
    if (!run || !envelope || reduce || !envelope.animate) return;
    const st = steps[i];
    const y = TOP + i * GAP;
    const dur = 1000 / speed;
    envelope.animate([{ transform: `translate(${actorX(st.from)}px, ${y}px)`, opacity: 1 }, { transform: `translate(${actorX(st.to)}px, ${y}px)`, opacity: 1 }], { duration: dur, easing: 'ease-in-out' });
    const line = svgEl?.querySelector(`.stp[data-i="${i}"] .arr`) as SVGLineElement | null;
    if (line?.animate) {
      line.style.strokeDasharray = '1';
      line.setAttribute('pathLength', '1');
      line.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: dur, easing: 'ease-in-out', fill: 'backwards' });
    }
  }

  function go(i: number, animate: boolean): void {
    if (!run) return;
    cur = Math.max(-1, Math.min(steps.length - 1, i));
    showAll = false;
    drawAll();
    if (animate && cur >= 0) travel(cur);
    keepInView();
  }

  function drawAll(): void {
    drawStatusBar();
    drawDiagram();
    drawCaption();
    drawDetail();
    drawControls();
  }

  function tick(): void {
    if (!playing || !run) return;
    if (cur >= steps.length - 1) {
      stopTimer();
      drawControls();
      return;
    }
    go(cur + 1, true);
    announce(`Step ${cur + 1}: ${steps[cur].label}`);
    timer = window.setTimeout(tick, (reduce ? 2200 : 3600) / speed);
  }
  function play(): void {
    if (!run || playing) return;
    // The delayed autoplay may still be pending when the visitor presses Play first. Cancel it, or it
    // could fire later (after a Pause or Restart) and start the playback again by itself.
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timer = undefined;
    }
    if (showAll || cur >= steps.length - 1) {
      showAll = false;
      cur = -1;
    }
    playing = true;
    tick();
  }

  playBtn.addEventListener('click', () => {
    if (playing) {
      stopTimer();
      drawControls();
    } else play();
  });
  nextBtn.addEventListener('click', () => {
    stopTimer();
    go(cur + 1, true);
  });
  prevBtn.addEventListener('click', () => {
    stopTimer();
    go(cur - 1, false);
  });
  restartBtn.addEventListener('click', () => {
    stopTimer();
    showAll = false;
    go(-1, false);
  });
  allBtn.addEventListener('click', () => {
    stopTimer();
    showAll = !showAll;
    drawAll();
  });
  speedSel.addEventListener('change', () => (speed = parseFloat(speedSel.value) || 1));

  // arrow keys step through, but never while a form field or a control outside the player has focus
  function onKey(ev: KeyboardEvent): void {
    if (!run || ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    const t = ev.target as HTMLElement | null;
    if (t && (/^(SELECT|INPUT|TEXTAREA)$/.test(t.tagName) || t.isContentEditable)) return;
    if (t && t !== document.body && !result.contains(t)) return;
    if (ev.key === 'ArrowRight') {
      ev.preventDefault();
      stopTimer();
      go(cur + 1, true);
    } else if (ev.key === 'ArrowLeft') {
      ev.preventDefault();
      stopTimer();
      go(cur - 1, false);
    }
  }
  document.addEventListener('keydown', onKey);

  // ---------------------------------------------------------------- running
  function doRun(focus: boolean, auto: boolean): void {
    stopTimer();
    errBox.textContent = '';
    const values: Record<string, string> = {};
    for (const p of scenario.params) values[p.key] = (inputs.get(p.key)?.value ?? p.default).trim();
    const cfg: Partial<IssuerConfig> = {};
    const limitText = limitIn.value.trim();
    if (limitText !== '') {
      const n = Number(limitText);
      if (!/^\d{1,12}$/.test(limitText) || !Number.isFinite(n)) {
        errBox.textContent = 'The credit limit must be a whole number of minor units, for example 50000.';
        limitIn.focus();
        issuer.open = true;
        return;
      }
      cfg.creditLimitMinor = n;
    }
    const pin = pinIn.value.trim();
    if (pin !== '') {
      if (!/^[0-9A-Fa-f]{16}$/.test(pin)) {
        errBox.textContent = 'The valid PIN block must be 16 hex characters.';
        pinIn.focus();
        issuer.open = true;
        return;
      }
      cfg.validPinBlock = pin.toUpperCase();
    }
    try {
        run = runScenario(scenario.id, values, cfg);
      steps = [CARD_TAP_STEP, ...run.steps];
    } catch (e) {
      errBox.textContent = e instanceof Error ? e.message : String(e);
      return;
    }
    // keep the address in step with the choices, so the run can be shared
    const q = new URLSearchParams({ s: scenario.id });
    for (const p of scenario.params) if (values[p.key] !== p.default) q.set(p.key, values[p.key]);
    history.replaceState(null, '', `#/simulator?${q.toString()}`);

    result.hidden = false;
    showAll = false;
    cur = -1;
    drawAll();
    announce(`${scenario.title} is ready. ${run.steps.length} messages.`);
    if (focus) (result.querySelector('h2') as HTMLElement | null)?.focus();
    else if (auto) result.scrollIntoView({ block: 'start' });
    if (!reduce) timer = window.setTimeout(play, 700);
  }
  runBtn.addEventListener('click', () => doRun(true, false));

  host.append(
    h('h1', { tabindex: '-1' }, 'Simulator'),
    h('p', { class: 'lead' }, 'Follow a card payment from the till to the cardholder’s bank. The card read at the terminal is not an ISO 8583 message, so it is shown first and marked as such. Then the Acquirer, the Network and a mock Issuer exchange the ISO 8583 messages, one at a time. Each step shows the wire text, what changed, and for the issuer, the rules that decided the response code.'),
    h('div', { class: 'notice' }, h('strong', {}, 'Learning tool, not a payment switch. '), 'Use test data only. The date is fixed at 2026-12-07 so every run is repeatable.'),
    h('div', { class: 'panel' }, h('div', { class: 'field' }, h('label', { for: scId, class: 'field-label' }, 'Scenario'), scSel), scDesc, paramsHost, issuer, errBox, h('div', { class: 'actions' }, runBtn)),
    result
  );
  result.append(
    h('h2', { tabindex: '-1', class: 'result-title' }, 'Simulation result'),
    h('div', { class: 'controls', role: 'group', 'aria-label': 'Playback' }, prevBtn, playBtn, nextBtn, restartBtn, h('label', { for: speedId, class: 'small muted' }, 'Speed'), speedSel, allBtn),
    statusBar,
    caption,
    svgHost,
    h('p', { class: 'hint' }, 'Use Play, or Next and Back (also the left and right arrow keys). Click an arrow to jump to it.'),
    detail
  );
  drawParams();
  if (params.has('s')) doRun(false, true);
  return {
    dispose() {
      stopTimer();
      document.removeEventListener('keydown', onKey);
    }
  };
};
