/**
 * Shared contract for ISO 8583 Lens. Pure TypeScript: NO imports from 'vscode' anywhere in src/core.
 *
 * Wire format (v0.1, ISO 8583:1987, ASCII encoding only):
 *   MTI            4 ASCII digits
 *   Primary bitmap 16 ASCII hex chars (64 bits, bit 1 = MSB of first byte)
 *   Secondary bmp  16 ASCII hex chars, present only if bit 1 of primary is set (fields 65-128)
 *   Data elements  in ascending field order, only for bits that are set.
 *                  fixed  -> exactly maxLength chars
 *                  llvar  -> 2 ASCII digits = length in chars, then value
 *                  lllvar -> 3 ASCII digits = length in chars, then value
 *   Binary ('b') fields: value is held as UPPERCASE HEX text; maxLength is in BYTES,
 *                  so on the wire it is 2 * maxLength hex chars (fixed only in the 1987 spec).
 *   Bit 1 is managed by the codec (never listed in fields). Bit 65 is unused/reserved.
 */

export type FieldFormat = 'fixed' | 'llvar' | 'lllvar';

/** n=numeric, a=alpha, an=alphanumeric, ans=alphanumeric+special, s=special, b=binary(hex), z=track data, x+n = 'C'/'D' sign + numeric */
export type FieldType = 'n' | 'a' | 'an' | 'ans' | 's' | 'b' | 'z' | 'x+n';

export interface FieldSpec {
  id: number; // 2..128 (1 is the secondary-bitmap indicator and is described but not carried as a value)
  name: string; // short name, e.g. "Primary Account Number (PAN)"
  description: string; // 1-2 sentence plain-English learning explanation
  type: FieldType;
  format: FieldFormat;
  maxLength: number; // chars (bytes for type 'b')
  notes?: string; // optional extra learning tip
}

export interface MtiInfo {
  mti: string;
  valid: boolean;
  version: string; // e.g. "ISO 8583:1987"
  messageClass: string; // e.g. "Authorization"
  messageFunction: string; // e.g. "Request"
  origin: string; // e.g. "Acquirer"
  summary: string; // one-line human sentence
}

/** Logical message: field id -> value string (hex text for 'b' fields). Never contains field 1. */
export interface Iso8583Message {
  mti: string;
  fields: Record<number, string>;
}

export type Severity = 'error' | 'warning' | 'info';

export interface Diagnostic {
  severity: Severity;
  message: string;
  field?: number;
  /** char offset + length into the raw message string, when known (used for highlighting) */
  offset?: number;
  length?: number;
}

export interface DecodedField {
  id: number;
  name: string;
  spec?: FieldSpec;
  value: string;
  lengthPrefix?: string; // "LL"/"LLL" digits as seen on the wire
  offset: number; // char offset of the field (including prefix) in raw
  length: number; // total chars consumed incl. prefix
  /** friendly interpretation, e.g. field 39 "00" -> "Approved"; PAN is NOT masked here */
  meaning?: string;
}

export interface DecodeResult {
  raw: string;
  mti: string;
  mtiInfo: MtiInfo;
  primaryBitmap: string; // 16 hex chars ('' if message too short)
  secondaryBitmap?: string;
  /** set bit numbers incl. 1 when secondary bitmap is present, ascending */
  bitsSet: number[];
  fields: DecodedField[];
  diagnostics: Diagnostic[];
  /** true when there are no 'error' diagnostics */
  ok: boolean;
}

/* ------------------------------------------------------------------ simulator */

export type Actor = 'Terminal' | 'Acquirer' | 'Network' | 'Issuer';

export interface IssuerConfig {
  /** amounts (field 4, minor units) strictly above this are declined with 51. default 50000 (=500.00) */
  creditLimitMinor: number;
  /** PANs known to the issuer. default: a few well-known TEST PANs (4111111111111111 etc.) */
  knownPans: string[];
  /** correct PIN block hex for 'PIN OK' simulation; any other PIN block -> 55. Field 52 absent -> PIN not checked. */
  validPinBlock: string;
}

export interface RuleTrace {
  ruleId: string; // e.g. "R-LIMIT"
  description: string; // plain English: "Amount 600.00 exceeds limit 500.00 -> 51"
  responseCode: string; // value placed in field 39
}

export interface ProcessResult {
  response: Iso8583Message;
  trace: RuleTrace[]; // every rule evaluated, in order; last firing rule decides the code
  decisive: RuleTrace;
}

export interface ScenarioStep {
  index: number;
  from: Actor;
  to: Actor;
  label: string; // e.g. "0100 Authorization Request"
  message: Iso8583Message;
  raw: string; // encoded wire text
  /** learning commentary: why these fields, what changed vs previous message */
  explanation: string;
  /** field ids worth highlighting in the UI for this step */
  highlightFields: number[];
  trace?: RuleTrace[]; // present on issuer-produced responses
}

export interface Scenario {
  id: string; // "auth-approved", "auth-declined-funds", ...
  title: string;
  description: string;
  /** user-adjustable inputs shown in the UI (amount, pan, etc.). Keep to <= 4. */
  params: ScenarioParam[];
}

export interface ScenarioParam {
  key: string; // "amountMinor" | "pan" | "pinBlock" | "expiry" ...
  label: string;
  default: string;
  help?: string;
}

export interface ScenarioRun {
  scenario: Scenario;
  steps: ScenarioStep[];
}

/* ------------------------------------------------------------------ module APIs
 * Each module MUST export exactly these names (extra helpers are fine).
 *
 * src/core/fields.ts
 *   export const FIELD_SPECS: Record<number, FieldSpec>;      // ids 2..128 (all of 1987 where reasonable; 65 reserved)
 *   export const RESPONSE_CODES: Record<string, string>;      // field 39 codes -> description
 *   export const PROCESSING_CODES: Record<string, string>;    // field 3 first 2 digits -> txn type
 *   export const POS_ENTRY_MODES: Record<string, string>;     // field 22 first 2 digits -> description
 *   export const CURRENCY_CODES: Record<string, string>;      // field 49/50/51 numeric -> alpha (common ones)
 *   export function getFieldSpec(id: number): FieldSpec | undefined;
 *   export function describeMti(mti: string): MtiInfo;
 *   export function describeFieldValue(id: number, value: string): string | undefined;
 *
 * src/core/codec.ts   (imports fields.ts)
 *   export function buildBitmaps(fieldIds: number[]): { primary: string; secondary?: string };
 *   export function parseBitmap(hex: string, firstBit: number): number[];   // set bit numbers
 *   export function decodeMessage(raw: string): DecodeResult;   // never throws; problems -> diagnostics
 *   export function encodeMessage(msg: Iso8583Message): string; // throws Error with clear message on invalid msg
 *   export function validateMessage(msg: Iso8583Message): Diagnostic[];
 *   export function luhnValid(pan: string): boolean;
 *   export function maskPan(pan: string): string;               // 411111******1111
 *   export function formatText(msg: Iso8583Message): string;    // "MTI 0100\n002 4111...\n..."
 *   export function parseText(text: string): Iso8583Message;    // inverse; ignores blank lines and '#' comments
 *   export function toMessage(d: DecodeResult): Iso8583Message;
 *
 * src/core/simulator.ts   (imports codec.ts, fields.ts)
 *   export const DEFAULT_ISSUER_CONFIG: IssuerConfig;
 *   export function processRequest(req: Iso8583Message, cfg?: Partial<IssuerConfig>): ProcessResult;
 *   export const SCENARIOS: Scenario[];
 *   export function runScenario(id: string, params?: Record<string, string>, cfg?: Partial<IssuerConfig>): ScenarioRun;
 */
