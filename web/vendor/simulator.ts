/**
 * Mock issuer and scripted ISO 8583 scenarios for ISO 8583 Lens.
 *
 * Pure TypeScript (no 'vscode' import). Output is deterministic: the same scenario and
 * parameters always produce identical wire text. Nothing here reads the clock.
 *
 * Lab simplifications (documented so learners are not surprised):
 * - Issuer rules run in order and every rule is recorded in `trace`. The LAST rule that
 *   returned a non-'00' code decides (`decisive`). Two gates stop evaluation early because
 *   later rules cannot be judged without them: a malformed message (R-FORMAT) and a reversal
 *   whose field 90 does not identify an original (R-REVERSAL-ORIGINAL).
 * - ISO 8583 dates have no year. Every scenario is fixed at 2026-12-07 14:30:05, so the
 *   year 2026 is assumed when checking expiry.
 * - An unsupported MTI still gets a well-formed reply (third digit + 1) with code 12, so the
 *   learner sees the message shape instead of an exception.
 */
import { RESPONSE_CODES } from './fields';
import { encodeMessage, luhnValid, maskPan } from './codec';
import type {
  Actor,
  IssuerConfig,
  Iso8583Message,
  ProcessResult,
  RuleTrace,
  Scenario,
  ScenarioParam,
  ScenarioRun,
  ScenarioStep,
} from './types';

export const DEFAULT_ISSUER_CONFIG: IssuerConfig = {
  creditLimitMinor: 50000,
  knownPans: ['4111111111111111', '5500000000000004', '340000000000009', '4012888888881881'],
  validPinBlock: '1234567890ABCDEF',
};

type Fields = Partial<Record<number, string>>;
type Check = () => RuleTrace;
type Values = Record<string, string>;

const REFERENCE_YEAR = 2026;
const ECHO_FIELDS = [2, 3, 4, 7, 11, 12, 13, 41, 42, 49, 70];
/** Rules whose failure makes later rules meaningless, so evaluation stops after them. */
const GATE_RULES = new Set(['R-FORMAT', 'R-REVERSAL-ORIGINAL']);
const NET_MGMT_NAMES: Record<string, string> = { '001': 'sign-on', '002': 'sign-off', '301': 'echo test' };

const MTI_NAMES: Record<string, string> = {
  '0100': 'Authorization Request',
  '0110': 'Authorization Response',
  '0200': 'Financial Request',
  '0210': 'Financial Response',
  '0400': 'Reversal Request',
  '0410': 'Reversal Response',
  '0800': 'Network Management Request',
  '0810': 'Network Management Response',
};

// Fixed transaction data (Dec 07 2026, 14:30:05) so every run is byte-identical.
const TX_TIME = '1207143005'; // field 7  MMDDhhmmss
const TX_LOCAL_TIME = '143005'; // field 12 hhmmss
const TX_LOCAL_DATE = '1207'; // field 13 MMDD
const TX_RRN = '143005000123'; // field 37, chosen by the acquirer (12 chars)
const TX_STAN = '000123'; // field 11
const TERMINAL_ID = 'TERM0001'; // field 41 (8 chars)
const MERCHANT_ID = '123456789012345'; // field 42 (15 chars)
const MERCHANT_NAME = 'ACME COFFEE NEW YORK NY US'.padEnd(40, ' '); // field 43 (40 chars)
const MERCHANT_CATEGORY = '5411'; // field 18 (grocery stores)
const POS_ENTRY_CHIP = '051'; // field 22 (05 = chip read, PIN capable)
const POS_CONDITION = '00'; // field 25
const CURRENCY_USD = '840'; // field 49
const ACQUIRER_ID = '00000000001'; // 11 digits, used inside field 90
const FORWARDER_ID = '00000000002'; // 11 digits, used inside field 90
const REVERSAL_TIME = '1207143035'; // field 7 of the reversal (30 s after the original)
const REVERSAL_LOCAL_TIME = '143035';
const REVERSAL_STAN = '000124';

const TEST_PAN = '4111111111111111';
const UNKNOWN_PAN = '4000000000000002'; // Luhn-valid, but not in knownPans
const CORRECT_PIN = '1234567890ABCDEF';
const DEFAULT_EXPIRY = '2812'; // Dec 2028

/* ------------------------------------------------------------------ teaching text */

const ACQUIRER_AUTH_TEXT =
  "The acquirer (the merchant's payment processor) turns the card read into an Authorization Request, 0100. " +
  "Key fields: 2 PAN (card number); 3 processing code (00 = purchase, 30 = balance inquiry); 4 amount in minor units " +
  "(000000002500 = 25.00); 7 transmission time; 11 STAN (system trace audit number, the acquirer's message counter, " +
  "used to match the reply); 14 expiry (YYMM); 18 merchant category (5411 = grocery); 22 POS entry mode (051 = chip read); " +
  "37 RRN (retrieval reference number, the reference shown to the customer); 41 terminal ID; 42 merchant ID; " +
  "43 merchant name and place. The terminal-to-acquirer hop is internal to the merchant, so it is not shown as ISO 8583.";

const PIN_NOTE =
  "Field 52 (PIN block) is present because this is a PIN-verified debit; a chip-and-signature sale would leave it out. " +
  "Real PIN blocks are encrypted, so here they are shown only as hex.";

const NETWORK_ROUTE_TEXT =
  "The card scheme network reads the BIN (the first six digits of field 2) to find which issuer owns the card range, " +
  "then forwards the request. This lab forwards messages unchanged. Fields 11 and 37 travel with the message so the reply " +
  "can be matched to it later.";

const NETWORK_RETURN_TEXT =
  "The network relays the issuer's reply to the acquirer. The acquirer matches it to its request using field 11 (STAN) " +
  "and field 41 (terminal), then answers the terminal. The network does not change the decision.";

const ECHO_TEACH =
  "Echoed from the request (when present): 2, 3, 4, 7, 11, 12, 13, 37, 41, 42 and 49. Why: 7 and 11 pair this reply with " +
  "its request; 37 (RRN) is the reference printed on receipts and used in disputes; 41 tells the acquirer which terminal " +
  "to answer. Fields 14, 35, 52 and 55 are never repeated: the reply does not need them, and the PIN block (52) must never " +
  "be echoed back.";

const FINANCIAL_TEXT =
  "A Financial Request (0200) asks the issuer to record a completed sale, not just reserve funds. Its fields match the " +
  "0100 (PAN, amount, STAN, RRN, terminal, merchant). The 0210 reply is the record that clearing and settlement use later, " +
  "when the money actually moves between banks.";

const BALANCE_TEXT =
  "Processing code 30 (first two digits) means balance inquiry. Field 4 must still be present, so it is sent as zero and " +
  "the issuer ignores it. Otherwise this is a normal 0200 with the same card fields.";

const BALANCE_EXTRA =
  "A real balance reply also returns the available balance in field 54 (additional amounts). This mock does not model " +
  "field 54, so you see only the approval.";

const NET_SIGNON_TEXT =
  "A Network Management Request (0800) talks to the network itself, not to a card issuer. Field 70 = 001 means sign-on: " +
  "the acquirer tells the network it is open for transactions. Field 7 (transmission time) and field 11 (STAN) identify " +
  "this message; field 41 names the terminal or acquirer endpoint.";

const NET_ECHO_TEXT =
  "Echo test (0800, field 70 = 301): a 'still there?' check. Acquirers send one when no transactions have flowed for a " +
  "while, so both sides know the link is alive rather than silently dead. Every request gets a new STAN, so this one is " +
  "the next number.";

const REVERSAL_ACQUIRER_TEXT =
  "The acquirer sends a normal Authorization Request (0100), like the one in the approved scenario, and starts a timer " +
  "(commonly 30 seconds). Nothing has been decided yet.";

const REVERSAL_ISSUER_TEXT =
  "The issuer receives and processes the 0100, and if it approves, it places a hold on the customer's funds. Its 0110 " +
  "reply is delayed or lost in transit, so it never reaches the acquirer, whose timer expires first. The hold now exists " +
  "at the issuer while the merchant does not know the outcome.";

const REVERSAL_REQUEST_TEXT =
  "The acquirer does not know whether the issuer approved, and retrying the purchase could create a second hold or a double " +
  "charge. So it sends a Reversal Request (0400) to undo the original. Field 90 (original data elements, 42 digits) is " +
  "original MTI 0100 + original STAN 000123 + original transmission time 1207143005 + acquirer ID + forwarder ID. That is how " +
  "the issuer finds the right transaction. The reversal gets its own STAN (11) and transmission time (7), but keeps the " +
  "original RRN (37) so both messages can be traced together.";

const REVERSAL_CLOSE_TEXT =
  "The network returns 0410 to the acquirer. The timed-out sale is now closed: the hold is gone, and the terminal can show " +
  "the sale as not completed so the customer can pay again safely.";

/** Plain-English meaning of each rule, used in explanations of issuer replies. */
const RULE_TEACH: Record<string, string> = {
  'R-FORMAT':
    "The issuer refuses before any checks: a mandatory field is missing, so the message is malformed (30).",
  'R-LUHN':
    "The Luhn check digit is wrong, so the card number was probably mistyped. A real issuer would not look up the account (14).",
  'R-KNOWN':
    "The card number is well-formed (it passes Luhn), but this issuer has no account for it, so it declines (14).",
  'R-EXPIRY':
    "The expiry date in field 14 (YYMM) is before the transaction month, so the card is expired (54).",
  'R-PIN':
    "The PIN block in field 52 does not match the issuer record (55). In real systems the PIN block is encrypted and verified " +
    "with issuer keys; the PIN itself is never sent in clear text.",
  'R-LIMIT':
    "The amount is above this issuer's credit limit, so the issuer declines (51). The limit is the last rule in the chain, so it decides when it declines.",
  'R-APPROVE': 'Every check passed, so the request is approved.',
  'R-REVERSAL-ORIGINAL':
    "Field 90 (original data elements) tells the issuer which earlier transaction to reverse. Without it the issuer cannot " +
    "find the original, so it refuses with 30.",
  'R-REVERSAL-ACCEPT':
    "The original is found and the issuer releases any hold placed by the original authorization, then approves the reversal.",
  'R-NETMGMT':
    "Network management messages (0800) are not payments. Code 001 signs on, 002 signs off, and 301 is an echo test that " +
    "proves the link is alive. Any other code is refused with 12.",
  'R-UNSUPPORTED':
    "This mock issuer does not implement this MTI. It still returns a well-formed reply with 12 (invalid transaction) so you " +
    "can see the message shape.",
};

/* ------------------------------------------------------------------ small helpers */

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** Minor units (cents) to a display amount, e.g. 60000 -> "600.00". */
function formatMinor(minor: number): string {
  return `${Math.floor(minor / 100)}.${pad2(minor % 100)}`;
}

/** Checked-rule trace entry. The description always ends with the code it produced. */
function t(ruleId: string, responseCode: string, description: string): RuleTrace {
  return { ruleId, responseCode, description: `${description} -> ${responseCode}` };
}

function resolveConfig(cfg?: Partial<IssuerConfig>): IssuerConfig {
  return {
    creditLimitMinor: cfg?.creditLimitMinor ?? DEFAULT_ISSUER_CONFIG.creditLimitMinor,
    knownPans: cfg?.knownPans ?? [...DEFAULT_ISSUER_CONFIG.knownPans],
    validPinBlock: cfg?.validPinBlock ?? DEFAULT_ISSUER_CONFIG.validPinBlock,
  };
}

/** Response MTI: the third digit goes up by one (0100 -> 0110, 0800 -> 0810, 0420 -> 0430). */
function responseMti(mti: string): string {
  return mti.slice(0, 2) + String((Number(mti[2]) + 1) % 10) + mti.slice(3);
}

/** Deterministic 12-char RRN for requests that did not carry one: hhmmss from field 7 + STAN from field 11. */
function generateRrn(f: Fields): string {
  const f7 = (f[7] ?? '').padEnd(10, '0');
  const f11 = (f[11] ?? '').padEnd(6, '0');
  return (f7 + f11).slice(4, 16);
}

/** Deterministic 6-digit authorization code derived from the STAN. */
function authCodeFor(stan: string | undefined): string {
  const n = Number.parseInt(stan ?? '0', 10) || 0;
  return String(100000 + ((n * 7919) % 900000));
}

/* ------------------------------------------------------------------ issuer rules */

function expiryCheck(f: Fields): RuleTrace {
  const exp = f[14];
  if (exp === undefined || exp === '') {
    return t('R-EXPIRY', '00', 'Field 14 (expiry) not sent, so expiry is not checked');
  }
  if (!/^\d{4}$/.test(exp) || Number(exp.slice(2)) < 1 || Number(exp.slice(2)) > 12) {
    return t('R-EXPIRY', '30', `Field 14 "${exp}" is not a valid YYMM date`);
  }
  const yy = Number(exp.slice(0, 2));
  const mm = Number(exp.slice(2, 4));
  const cardText = `${pad2(mm)}/${pad2(yy)}`;
  const txnDate = f[13] ?? '';
  const txnMonth = Number(txnDate.slice(0, 2));
  if (!/^\d{4}$/.test(txnDate) || txnMonth < 1 || txnMonth > 12) {
    return t('R-EXPIRY', '00', 'Field 13 (local date) missing or invalid, so expiry cannot be compared');
  }
  const txnText = `${pad2(txnMonth)}/${pad2(REFERENCE_YEAR % 100)}`;
  const cardKey = yy * 100 + mm;
  const txnKey = (REFERENCE_YEAR % 100) * 100 + txnMonth;
  return cardKey < txnKey
    ? t('R-EXPIRY', '54', `Card expired ${cardText}, before the transaction month ${txnText}`)
    : t('R-EXPIRY', '00', `Card valid through ${cardText}, not before the transaction month ${txnText}`);
}

function pinCheck(f: Fields, config: IssuerConfig): RuleTrace {
  const pin = f[52];
  if (!pin) return t('R-PIN', '00', 'Field 52 (PIN block) not sent, so PIN is not checked');
  return pin.toUpperCase() === config.validPinBlock.toUpperCase()
    ? t('R-PIN', '00', 'PIN block matches the issuer record')
    : t('R-PIN', '55', 'PIN block does not match the issuer record (incorrect PIN)');
}

function limitCheck(f: Fields, config: IssuerConfig): RuleTrace {
  if ((f[3] ?? '').slice(0, 2) === '30') {
    return t('R-LIMIT', '00', 'Balance inquiry (processing code 30): amount ignored, limit not applied');
  }
  if (!/^\d+$/.test(f[4] ?? '')) {
    return t('R-LIMIT', '30', `Field 4 "${f[4] ?? ''}" is not a numeric amount`);
  }
  const amount = Number(f[4]);
  return amount > config.creditLimitMinor
    ? t('R-LIMIT', '51', `Amount ${formatMinor(amount)} exceeds limit ${formatMinor(config.creditLimitMinor)}`)
    : t('R-LIMIT', '00', `Amount ${formatMinor(amount)} is within limit ${formatMinor(config.creditLimitMinor)}`);
}

function cardChecks(f: Fields, config: IssuerConfig): Check[] {
  return [
    () => {
      const missing = [2, 3, 4, 11, 41].filter((id) => !f[id]);
      return missing.length > 0
        ? t('R-FORMAT', '30', `Mandatory field(s) ${missing.join(', ')} missing, so the message is malformed`)
        : t('R-FORMAT', '00', 'Mandatory fields 2, 3, 4, 11 and 41 present');
    },
    () => {
      const pan = f[2] ?? '';
      return luhnValid(pan)
        ? t('R-LUHN', '00', `PAN ${maskPan(pan)} passes the Luhn check digit`)
        : t('R-LUHN', '14', `PAN ${maskPan(pan)} fails the Luhn check digit (probably mistyped)`);
    },
    () => {
      const pan = f[2] ?? '';
      return config.knownPans.includes(pan)
        ? t('R-KNOWN', '00', `PAN ${maskPan(pan)} is an account this issuer knows`)
        : t('R-KNOWN', '14', `PAN ${maskPan(pan)} is not an account this issuer knows`);
    },
    () => expiryCheck(f),
    () => pinCheck(f, config),
    () => limitCheck(f, config),
  ];
}

function reversalChecks(f: Fields): Check[] {
  return [
    () => {
      const f90 = f[90];
      if (!f90) {
        return t('R-REVERSAL-ORIGINAL', '30', 'Field 90 (original data elements) missing, so the original cannot be identified');
      }
      if (f90.length !== 42) {
        return t('R-REVERSAL-ORIGINAL', '30', `Field 90 is ${f90.length} characters, expected 42`);
      }
      return t('R-REVERSAL-ORIGINAL', '00', `Field 90 identifies original MTI ${f90.slice(0, 4)}, STAN ${f90.slice(4, 10)}`);
    },
    () => t('R-REVERSAL-ACCEPT', '00', 'Reversal accepted, any hold on the original is released'),
  ];
}

function networkChecks(f: Fields): Check[] {
  return [
    () => {
      const code = f[70] ?? '';
      const name = NET_MGMT_NAMES[code];
      return name
        ? t('R-NETMGMT', '00', `Network management code ${code} (${name}) accepted`)
        : t('R-NETMGMT', '12', `Network management code ${code || 'absent'} is not supported`);
    },
  ];
}

function checksFor(mti: string, f: Fields, config: IssuerConfig): Check[] {
  if (mti === '0100' || mti === '0200') return cardChecks(f, config);
  if (mti === '0400' || mti === '0420') return reversalChecks(f);
  if (mti === '0800') return networkChecks(f);
  return [() => t('R-UNSUPPORTED', '12', `MTI ${mti} is not implemented by this mock issuer`)];
}

/* ------------------------------------------------------------------ processRequest */

/**
 * Mock issuer. Runs every rule for the request's MTI (see the header note on gates), then builds
 * the response: the response MTI, echoed fields, field 39, and field 38 on approved 0100/0200.
 * Throws only when the MTI is not four digits, because no response can be formed for it.
 */
export function processRequest(req: Iso8583Message, cfg?: Partial<IssuerConfig>): ProcessResult {
  const mti = req.mti;
  if (!/^\d{4}$/.test(mti)) {
    throw new Error(`Cannot process MTI "${mti}": an MTI must be exactly four digits.`);
  }
  const f: Fields = req.fields;
  const config = resolveConfig(cfg);
  const authCode = authCodeFor(f[11]);
  const isCard = mti === '0100' || mti === '0200';

  const trace: RuleTrace[] = [];
  for (const check of checksFor(mti, f, config)) {
    const result = check();
    trace.push(result);
    if (result.responseCode !== '00' && GATE_RULES.has(result.ruleId)) break;
  }
  const declines = trace.filter((r) => r.responseCode !== '00');
  if (declines.length === 0) {
    const how = isCard
      ? `All checks passed, approved with authorization code ${authCode}`
      : 'All checks passed, request approved';
    trace.push(t('R-APPROVE', '00', how));
  }
  const decisive = declines.length > 0 ? declines[declines.length - 1] : trace[trace.length - 1];
  const code = decisive.responseCode;

  const fields: Record<number, string> = {};
  for (const id of ECHO_FIELDS) {
    const value = f[id];
    if (value !== undefined) fields[id] = value;
  }
  fields[37] = f[37] ?? generateRrn(f);
  fields[39] = code;
  if (code === '00' && isCard) fields[38] = authCode;

  return { response: { mti: responseMti(mti), fields }, trace, decisive };
}

/* ------------------------------------------------------------------ scenario building */

interface Hop {
  from: Actor;
  to: Actor;
  message: Iso8583Message;
  explanation: string;
  highlightFields: number[];
  trace?: RuleTrace[];
}

/** Keeps only the ids that are actually present in the message. */
function present(msg: Iso8583Message, ids: number[]): number[] {
  return ids.filter((id) => msg.fields[id] !== undefined);
}

function amountField(minor: string): string {
  return minor.padStart(12, '0');
}

function cardRequest(
  mti: string,
  pan: string,
  expiry: string,
  amount12: string,
  processingCode: string,
  pinBlock?: string,
): Iso8583Message {
  const fields: Record<number, string> = {
    2: pan,
    3: processingCode,
    4: amount12,
    7: TX_TIME,
    11: TX_STAN,
    12: TX_LOCAL_TIME,
    13: TX_LOCAL_DATE,
    14: expiry,
    18: MERCHANT_CATEGORY,
    22: POS_ENTRY_CHIP,
    25: POS_CONDITION,
    37: TX_RRN,
    41: TERMINAL_ID,
    42: MERCHANT_ID,
    43: MERCHANT_NAME,
    49: CURRENCY_USD,
  };
  if (pinBlock) fields[52] = pinBlock.toUpperCase();
  return { mti, fields };
}

function issuerNote(result: ProcessResult, extra?: string): string {
  const { response, decisive } = result;
  const code = decisive.responseCode;
  const parts = [
    `Deciding rule ${decisive.ruleId}: ${decisive.description}.`,
    RULE_TEACH[decisive.ruleId] ?? '',
    `Field 39 = ${code} means "${RESPONSE_CODES[code] ?? 'unknown'}".`,
  ].filter((p) => p !== '');
  if (response.fields[38] !== undefined) {
    parts.push("Field 38 holds the 6-digit authorization code: the issuer's record that the funds are reserved.");
  } else if (code !== '00') {
    parts.push('There is no field 38, because nothing was approved.');
  }
  parts.push(ECHO_TEACH);
  if (extra) parts.push(extra);
  return parts.join(' ');
}

/** Explanation for a 0810 reply: the network-management rule that ran, then what field 39 means. */
function networkReplyNote(result: ProcessResult): string {
  const code = result.decisive.responseCode;
  const netRule = result.trace.find((r) => r.ruleId === 'R-NETMGMT');
  return (
    `${netRule?.description ?? result.decisive.description}. Field 39 = ${code} means "${RESPONSE_CODES[code] ?? 'unknown'}". ` +
    'The reply echoes 7, 11, 12, 13, 41 and 70 so the acquirer can match it to its request, and it has no ' +
    'authorization code because nothing was authorized.'
  );
}

/** Card authorization or financial request: acquirer -> network -> issuer -> network -> acquirer. */
function cardHops(
  req: Iso8583Message,
  cfg: Partial<IssuerConfig> | undefined,
  acquirerText: string,
  issuerExtra?: string,
): Hop[] {
  const result = processRequest(req, cfg);
  const reply = result.response;
  return [
    {
      from: 'Acquirer',
      to: 'Network',
      message: req,
      explanation: acquirerText,
      highlightFields: present(req, [2, 3, 4, 7, 11, 14, 22, 37, 41, 52]),
    },
    {
      from: 'Network',
      to: 'Issuer',
      message: req,
      explanation: NETWORK_ROUTE_TEXT,
      highlightFields: present(req, [2, 11]),
    },
    {
      from: 'Issuer',
      to: 'Network',
      message: reply,
      explanation: issuerNote(result, issuerExtra),
      highlightFields: present(reply, [11, 37, 38, 39, 41]),
      trace: result.trace,
    },
    {
      from: 'Network',
      to: 'Acquirer',
      message: reply,
      explanation: NETWORK_RETURN_TEXT,
      highlightFields: present(reply, [11, 37, 39]),
    },
  ];
}

function authRequest(v: Values): Iso8583Message {
  return cardRequest('0100', v.pan, v.expiry, amountField(v.amountMinor), '000000', v.pinBlock);
}

function acquirerAuthText(hasPin: boolean): string {
  return hasPin ? `${ACQUIRER_AUTH_TEXT} ${PIN_NOTE}` : ACQUIRER_AUTH_TEXT;
}

function reversalHops(v: Values, cfg: Partial<IssuerConfig> | undefined): Hop[] {
  const amount = amountField(v.amountMinor);
  const original = cardRequest('0100', v.pan, DEFAULT_EXPIRY, amount, '000000');
  const reversal: Iso8583Message = {
    mti: '0400',
    fields: {
      2: v.pan,
      3: '000000',
      4: amount,
      7: REVERSAL_TIME,
      11: REVERSAL_STAN,
      12: REVERSAL_LOCAL_TIME,
      13: TX_LOCAL_DATE,
      37: TX_RRN,
      41: TERMINAL_ID,
      42: MERCHANT_ID,
      49: CURRENCY_USD,
      90: `0100${TX_STAN}${TX_TIME}${ACQUIRER_ID}${FORWARDER_ID}`,
    },
  };
  const result = processRequest(reversal, cfg);
  return [
    {
      from: 'Acquirer',
      to: 'Network',
      message: original,
      explanation: REVERSAL_ACQUIRER_TEXT,
      highlightFields: present(original, [2, 4, 7, 11, 37]),
    },
    {
      from: 'Network',
      to: 'Issuer',
      message: original,
      explanation: REVERSAL_ISSUER_TEXT,
      highlightFields: present(original, [2, 11]),
    },
    {
      from: 'Acquirer',
      to: 'Network',
      message: reversal,
      explanation: REVERSAL_REQUEST_TEXT,
      highlightFields: present(reversal, [4, 7, 11, 37, 90]),
    },
    {
      from: 'Network',
      to: 'Issuer',
      message: reversal,
      explanation: NETWORK_ROUTE_TEXT,
      highlightFields: present(reversal, [2, 11, 90]),
    },
    {
      from: 'Issuer',
      to: 'Network',
      message: result.response,
      explanation: issuerNote(result),
      highlightFields: present(result.response, [11, 37, 39]),
      trace: result.trace,
    },
    {
      from: 'Network',
      to: 'Acquirer',
      message: result.response,
      explanation: REVERSAL_CLOSE_TEXT,
      highlightFields: present(result.response, [11, 37, 39]),
    },
  ];
}

function networkHops(v: Values, cfg: Partial<IssuerConfig> | undefined): Hop[] {
  const signOn: Iso8583Message = {
    mti: '0800',
    fields: { 7: TX_TIME, 11: v.stan, 12: TX_LOCAL_TIME, 13: TX_LOCAL_DATE, 41: TERMINAL_ID, 70: '001' },
  };
  const echoStan = String((Number(v.stan) % 999999) + 1).padStart(6, '0');
  const echo: Iso8583Message = {
    mti: '0800',
    fields: { 7: TX_TIME, 11: echoStan, 12: TX_LOCAL_TIME, 13: TX_LOCAL_DATE, 41: TERMINAL_ID, 70: '301' },
  };
  const signOnReply = processRequest(signOn, cfg);
  const echoReply = processRequest(echo, cfg);
  return [
    {
      from: 'Acquirer',
      to: 'Network',
      message: signOn,
      explanation: NET_SIGNON_TEXT,
      highlightFields: present(signOn, [7, 11, 41, 70]),
    },
    {
      from: 'Network',
      to: 'Acquirer',
      message: signOnReply.response,
      explanation: networkReplyNote(signOnReply),
      highlightFields: present(signOnReply.response, [7, 11, 39, 70]),
      trace: signOnReply.trace,
    },
    {
      from: 'Acquirer',
      to: 'Network',
      message: echo,
      explanation: NET_ECHO_TEXT,
      highlightFields: present(echo, [7, 11, 70]),
    },
    {
      from: 'Network',
      to: 'Acquirer',
      message: echoReply.response,
      explanation: networkReplyNote(echoReply),
      highlightFields: present(echoReply.response, [7, 11, 39, 70]),
      trace: echoReply.trace,
    },
  ];
}

/* ------------------------------------------------------------------ scenarios */

const PARAM_AMOUNT = (def: string): ScenarioParam => ({
  key: 'amountMinor',
  label: 'Amount (minor units)',
  default: def,
  help: '2500 = 25.00. This issuer declines amounts above 50000 (500.00).',
});
const PARAM_PAN = (def: string = TEST_PAN): ScenarioParam => ({
  key: 'pan',
  label: 'Card number (PAN)',
  default: def,
  help: 'Use a test PAN. It must pass Luhn, and it must be a known account to get past the 14 check.',
});
const PARAM_EXPIRY = (def: string = DEFAULT_EXPIRY): ScenarioParam => ({
  key: 'expiry',
  label: 'Expiry (YYMM)',
  default: def,
  help: 'Year and month. A card is valid through the end of its expiry month. The transaction month is 12/26.',
});
const PARAM_PIN = (def: string): ScenarioParam => ({
  key: 'pinBlock',
  label: 'PIN block (hex, field 52)',
  default: def,
  help: 'The mock issuer expects 1234567890ABCDEF. Leave empty to omit field 52.',
});
const PARAM_STAN = (def: string): ScenarioParam => ({
  key: 'stan',
  label: 'STAN (field 11)',
  default: def,
  help: 'Six-digit system trace number. The echo test uses the next number.',
});

const BUILDERS: Record<string, (v: Values, cfg?: Partial<IssuerConfig>) => Hop[]> = {
  'auth-approved': (v, cfg) => cardHops(authRequest(v), cfg, acquirerAuthText(Boolean(v.pinBlock))),
  'auth-declined-funds': (v, cfg) => cardHops(authRequest(v), cfg, acquirerAuthText(Boolean(v.pinBlock))),
  'auth-expired-card': (v, cfg) => cardHops(authRequest(v), cfg, acquirerAuthText(Boolean(v.pinBlock))),
  'auth-bad-pin': (v, cfg) => cardHops(authRequest(v), cfg, acquirerAuthText(Boolean(v.pinBlock))),
  'auth-unknown-card': (v, cfg) => cardHops(authRequest(v), cfg, acquirerAuthText(false)),
  'financial-purchase': (v, cfg) =>
    cardHops(
      cardRequest('0200', v.pan, v.expiry, amountField(v.amountMinor), '000000'),
      cfg,
      FINANCIAL_TEXT,
    ),
  'balance-inquiry': (v, cfg) =>
    cardHops(
      cardRequest('0200', v.pan, v.expiry, '000000000000', '300000'),
      cfg,
      BALANCE_TEXT,
      BALANCE_EXTRA,
    ),
  'reversal-after-timeout': (v, cfg) => reversalHops(v, cfg),
  'network-signon-echo': (v, cfg) => networkHops(v, cfg),
};

export const SCENARIOS: Scenario[] = [
  {
    id: 'auth-approved',
    title: 'Authorization approved',
    description:
      'A PIN-verified purchase that the issuer approves. Shows the full 0100/0110 round trip through the network, and the authorization code in field 38.',
    params: [PARAM_AMOUNT('2500'), PARAM_PAN(), PARAM_EXPIRY(), PARAM_PIN(CORRECT_PIN)],
  },
  {
    id: 'auth-declined-funds',
    title: 'Declined: over the limit',
    description:
      'The amount is above the issuer limit, so the issuer declines with 51. Earlier checks pass first, and the limit rule decides.',
    params: [PARAM_AMOUNT('60000'), PARAM_PAN(), PARAM_EXPIRY(), PARAM_PIN(CORRECT_PIN)],
  },
  {
    id: 'auth-expired-card',
    title: 'Declined: expired card',
    description: 'The expiry in field 14 is in the past, so the issuer declines with 54 before it looks at the PIN.',
    params: [PARAM_AMOUNT('2500'), PARAM_PAN(), PARAM_EXPIRY('2501'), PARAM_PIN(CORRECT_PIN)],
  },
  {
    id: 'auth-bad-pin',
    title: 'Declined: incorrect PIN',
    description: 'The PIN block does not match the issuer record, so the issuer declines with 55 (incorrect PIN).',
    params: [PARAM_AMOUNT('2500'), PARAM_PAN(), PARAM_EXPIRY(), PARAM_PIN('0000000000000000')],
  },
  {
    id: 'auth-unknown-card',
    title: 'Declined: unknown card',
    description:
      'The card number passes the Luhn check but is not an account at this issuer, so the issuer declines with 14 (invalid card number).',
    params: [PARAM_AMOUNT('2500'), PARAM_PAN(UNKNOWN_PAN), PARAM_EXPIRY()],
  },
  {
    id: 'financial-purchase',
    title: 'Financial purchase (0200/0210)',
    description:
      'A completed sale sent as a financial message. Same shape as the authorization, but the reply records the sale for settlement.',
    params: [PARAM_AMOUNT('1999'), PARAM_PAN(), PARAM_EXPIRY()],
  },
  {
    id: 'balance-inquiry',
    title: 'Balance inquiry (processing code 30)',
    description:
      'A 0200 with processing code 30 asks only whether the card is usable. The amount is ignored, and the issuer approves.',
    params: [PARAM_PAN(), PARAM_EXPIRY()],
  },
  {
    id: 'reversal-after-timeout',
    title: 'Reversal after timeout (0400/0410)',
    description:
      'The acquirer never gets the authorization reply, so it cancels the original with a reversal that points back at it through field 90.',
    params: [PARAM_AMOUNT('2500'), PARAM_PAN()],
  },
  {
    id: 'network-signon-echo',
    title: 'Network sign-on and echo test (0800/0810)',
    description:
      'Network management traffic: sign on to the network (field 70 = 001), then an echo test (301) to prove the link is alive.',
    params: [PARAM_STAN('000001')],
  },
];

function buildRun(scenario: Scenario, hops: Hop[]): ScenarioRun {
  const steps: ScenarioStep[] = hops.map((h, i) => ({
    index: i + 1,
    from: h.from,
    to: h.to,
    label: `${h.message.mti} ${MTI_NAMES[h.message.mti] ?? 'Message'}`,
    message: h.message,
    raw: encodeMessage(h.message),
    explanation: h.explanation,
    highlightFields: h.highlightFields,
    trace: h.trace,
  }));
  return { scenario, steps };
}

/** Applies defaults, then the caller's overrides, and checks each value before any message is built. */
function normaliseParams(scenario: Scenario, supplied?: Record<string, string>): Values {
  const v: Values = {};
  for (const p of scenario.params) {
    v[p.key] = (supplied?.[p.key] ?? p.default).trim();
  }
  const bad = (key: string, expected: string): Error =>
    new Error(`Scenario "${scenario.id}": parameter "${key}" must be ${expected} (got "${v[key]}").`);
  if (v.amountMinor !== undefined && !/^\d{1,12}$/.test(v.amountMinor)) {
    throw bad('amountMinor', 'whole minor units, digits only (2500 = 25.00)');
  }
  if (v.pan !== undefined && !/^\d{13,19}$/.test(v.pan)) throw bad('pan', 'a 13 to 19 digit card number');
  if (v.expiry !== undefined && !/^\d{4}$/.test(v.expiry)) throw bad('expiry', 'four digits, YYMM');
  if (v.pinBlock !== undefined && v.pinBlock !== '' && !/^[0-9A-Fa-f]{16}$/.test(v.pinBlock)) {
    throw bad('pinBlock', '16 hex characters, or empty to omit field 52');
  }
  if (v.stan !== undefined) {
    if (!/^\d{1,6}$/.test(v.stan)) throw bad('stan', 'one to six digits');
    v.stan = v.stan.padStart(6, '0');
  }
  if (v.pinBlock) v.pinBlock = v.pinBlock.toUpperCase();
  return v;
}

/**
 * Builds the steps of one scenario. `params` override the scenario defaults; unknown keys are
 * ignored. `cfg` is the issuer configuration. The same inputs always give the same output.
 */
export function runScenario(
  id: string,
  params?: Record<string, string>,
  cfg?: Partial<IssuerConfig>,
): ScenarioRun {
  const scenario = SCENARIOS.find((s) => s.id === id);
  if (!scenario) {
    throw new Error(`Unknown scenario "${id}". Known scenarios: ${SCENARIOS.map((s) => s.id).join(', ')}.`);
  }
  const values = normaliseParams(scenario, params);
  return buildRun(scenario, BUILDERS[id](values, cfg));
}
