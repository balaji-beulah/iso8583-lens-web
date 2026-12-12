/**
 * ISO 8583 codec: turns wire text <-> structured messages.
 *
 * Wire layout (ASCII, see types.ts):
 *
 *   0100 723C448000C08000 164111111111111111 000000 ...
 *   ---- ---------------- ------------------ ------
 *   MTI  primary bitmap   field 2 (LLVAR)     field 3 (fixed) ...
 *
 * The bitmap is a 64-bit number written as 16 hex chars. Bit 1 is the most significant bit of
 * the first byte. If bit 1 is set, a second 16-char bitmap follows and describes fields 65-128.
 * Each set bit means "that data element is present", and the elements follow in ascending order.
 *
 * No 'vscode' imports here: this file is pure logic so it can be unit tested with plain Node.
 */

import {
  DecodedField,
  DecodeResult,
  Diagnostic,
  FieldSpec,
  Iso8583Message,
  Severity,
} from './types';
import { describeFieldValue, describeMti, getFieldSpec } from './fields';

const MTI_LENGTH = 4;
const BITMAP_HEX_LENGTH = 16; // 64 bits as hex
const HEX_RE = /^[0-9A-Fa-f]+$/;

/* ------------------------------------------------------------------ bitmaps */

/**
 * Build the bitmap(s) for a list of field ids (2..128).
 * Field 1 is ignored (the codec decides it); ids outside 1..128 throw.
 * Bit 1 of the primary bitmap is set automatically when any id is above 64.
 * Returns UPPERCASE hex, 16 chars per bitmap.
 */
export function buildBitmaps(fieldIds: number[]): { primary: string; secondary?: string } {
  let primary = 0n;
  let secondary = 0n;
  let needSecondary = false;

  for (const id of fieldIds) {
    if (!Number.isInteger(id) || id < 1 || id > 128) {
      throw new RangeError(`Field ${id} is out of range (valid fields are 2..128)`);
    }
    if (id === 1) {
      continue; // managed by the codec
    }
    if (id <= 64) {
      // Bit n lives (n-1) places from the MSB of a 64-bit number, i.e. shifted left by 64-n.
      primary |= 1n << BigInt(64 - id);
    } else {
      secondary |= 1n << BigInt(128 - id);
      needSecondary = true;
    }
  }
  if (needSecondary) {
    primary |= 1n << 63n; // bit 1 = "a secondary bitmap follows"
  }

  const toHex = (n: bigint) => n.toString(16).toUpperCase().padStart(BITMAP_HEX_LENGTH, '0');
  return needSecondary ? { primary: toHex(primary), secondary: toHex(secondary) } : { primary: toHex(primary) };
}

/**
 * Read a 16-hex-char bitmap and return the numbers of the bits that are set.
 * `firstBit` is the number of the first bit in this bitmap: 1 for primary, 65 for secondary.
 * (For a primary bitmap, bit 1 is included in the result when set.)
 */
export function parseBitmap(hex: string, firstBit: number): number[] {
  if (hex.length !== BITMAP_HEX_LENGTH || !HEX_RE.test(hex)) {
    throw new Error(`Bitmap must be ${BITMAP_HEX_LENGTH} hex characters, got "${hex}"`);
  }
  const value = BigInt('0x' + hex);
  const bits: number[] = [];
  for (let i = 0; i < 64; i++) {
    if ((value >> BigInt(63 - i)) & 1n) {
      bits.push(firstBit + i);
    }
  }
  return bits;
}

/* ------------------------------------------------------------------ small helpers */

/** Luhn (mod 10) check used on card numbers: double every 2nd digit from the right. */
export function luhnValid(pan: string): boolean {
  if (!/^\d{2,}$/.test(pan)) {
    return false;
  }
  let sum = 0;
  let double = false;
  for (let i = pan.length - 1; i >= 0; i--) {
    let d = pan.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) {
        d -= 9;
      }
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

/** 4111111111111111 -> 411111******1111. Short PANs keep only their last 4 characters. */
export function maskPan(pan: string): string {
  if (pan.length <= 4) {
    return '*'.repeat(pan.length);
  }
  if (pan.length <= 10) {
    return '*'.repeat(pan.length - 4) + pan.slice(-4);
  }
  return pan.slice(0, 6) + '*'.repeat(pan.length - 10) + pan.slice(-4);
}

/** Number of characters this field's VALUE occupies on the wire (binary fields are hex text). */
function maxWireChars(spec: FieldSpec): number {
  return spec.type === 'b' ? spec.maxLength * 2 : spec.maxLength;
}

function prefixWidth(spec: FieldSpec): number {
  return spec.format === 'llvar' ? 2 : spec.format === 'lllvar' ? 3 : 0;
}

/** Human label used in messages, e.g. "Field 11 (STAN)". */
function label(id: number, spec?: FieldSpec): string {
  return spec ? `Field ${id} (${spec.name})` : `Field ${id}`;
}

const TYPE_HELP: Record<string, string> = {
  n: 'digits only',
  a: 'letters (and spaces) only',
  an: 'letters, digits and spaces only',
  ans: 'printable ASCII characters only',
  s: 'printable ASCII characters only',
  z: 'printable ASCII track-data characters only',
  b: 'hex digits (0-9, A-F) only',
  'x+n': "a 'C' or 'D' sign followed by digits",
};

/** Index of the first character that does not fit the field type, or -1 when the value is fine. */
function firstBadChar(spec: FieldSpec, value: string): number {
  let ok: (ch: string) => boolean;
  switch (spec.type) {
    case 'n':
      ok = (c) => c >= '0' && c <= '9';
      break;
    case 'a':
      ok = (c) => /[A-Za-z ]/.test(c);
      break;
    case 'an':
      ok = (c) => /[A-Za-z0-9 ]/.test(c);
      break;
    case 'b':
      ok = (c) => /[0-9A-Fa-f]/.test(c);
      break;
    case 'x+n':
      if (value.length > 0 && value[0] !== 'C' && value[0] !== 'D') {
        return 0;
      }
      for (let i = 1; i < value.length; i++) {
        if (value[i] < '0' || value[i] > '9') {
          return i;
        }
      }
      return -1;
    default: // ans, s, z: any printable ASCII
      ok = (c) => c >= ' ' && c <= '~';
  }
  for (let i = 0; i < value.length; i++) {
    if (!ok(value[i])) {
      return i;
    }
  }
  return -1;
}

/** Message about a value that violates the field's character type, or undefined if fine. */
function typeProblem(id: number, spec: FieldSpec, value: string): string | undefined {
  const bad = firstBadChar(spec, value);
  if (bad < 0) {
    return undefined;
  }
  const ch = JSON.stringify(value[bad]);
  return `${label(id, spec)} must contain ${TYPE_HELP[spec.type] ?? spec.type} (type ${spec.type}); found ${ch} at position ${bad + 1}`;
}

/** Extra PAN sanity checks shared by decode and validate (warnings only). */
function panWarnings(value: string): string[] {
  const out: string[] = [];
  if (/^\d+$/.test(value)) {
    if (value.length < 12 || value.length > 19) {
      out.push(`Field 2 (PAN) has ${value.length} digits; card numbers are normally 12-19 digits`);
    }
    if (!luhnValid(value)) {
      out.push('Field 2 (PAN) fails the Luhn check digit test (the last digit does not match the others)');
    }
  }
  return out;
}

/* ------------------------------------------------------------------ validate / encode */

/**
 * Check a logical message without throwing. These are the same rules encodeMessage enforces:
 * every 'error' returned here makes encodeMessage throw. Luhn/PAN-length issues are warnings.
 */
export function validateMessage(msg: Iso8583Message): Diagnostic[] {
  const diags: Diagnostic[] = [];
  const add = (severity: Severity, message: string, field?: number) => {
    diags.push(field === undefined ? { severity, message } : { severity, message, field });
  };

  if (typeof msg.mti !== 'string' || !/^\d{4}$/.test(msg.mti)) {
    add('error', `MTI must be exactly 4 digits, got ${JSON.stringify(msg.mti)}`);
  }

  const ids = Object.keys(msg.fields ?? {})
    .map(Number)
    .sort((a, b) => a - b);

  for (const id of ids) {
    const value = msg.fields[id];
    if (value === undefined) {
      continue; // treated as "not present"
    }
    if (!Number.isInteger(id) || id < 2 || id > 128) {
      add('error', `Field ${id} is out of range: use 2..128 (bit 1 is the secondary-bitmap flag and is managed automatically)`, id);
      continue;
    }
    if (id === 65) {
      add('error', 'Field 65 is reserved in ISO 8583:1987 and cannot be used', id);
      continue;
    }
    if (typeof value !== 'string') {
      add('error', `Field ${id} value must be a string, got ${typeof value}`, id);
      continue;
    }
    const spec = getFieldSpec(id);
    if (!spec) {
      add('error', `Field ${id} has no specification, so its length and format are unknown`, id);
      continue;
    }

    // ---- length rules
    const max = maxWireChars(spec);
    const unit = spec.type === 'b' ? 'hex characters' : 'characters';
    const bytesNote = spec.type === 'b' ? ` (${spec.maxLength} bytes)` : '';
    let lengthOk = true;
    if (spec.format === 'fixed') {
      if (value.length !== max) {
        add('error', `${label(id, spec)} must be exactly ${max} ${unit}${bytesNote}, got ${value.length}`, id);
        lengthOk = false;
      }
    } else if (value.length === 0) {
      add('error', `${label(id, spec)} is empty; omit the field instead of sending an empty value`, id);
      lengthOk = false;
    } else if (value.length > max) {
      add('error', `${label(id, spec)} is ${value.length} ${unit}, longer than the maximum of ${max}${bytesNote}`, id);
      lengthOk = false;
    }
    if (spec.type === 'b' && value.length % 2 !== 0) {
      add('error', `${label(id, spec)} is binary, so it needs an even number of hex characters, got ${value.length}`, id);
      lengthOk = false;
    }

    // ---- character-type rules (only worth reporting once the length is right)
    const tp = typeProblem(id, spec, value);
    if (tp) {
      add('error', tp, id);
    } else if (id === 2 && lengthOk) {
      panWarnings(value).forEach((w) => add('warning', w, id));
    }
  }
  return diags;
}

/**
 * Turn a logical message into wire text. Strict: no padding or fixing. Throws an Error
 * listing every problem (one per line, e.g. "Field 11 (STAN) must be exactly 6 characters, got 5").
 */
export function encodeMessage(msg: Iso8583Message): string {
  const errors = validateMessage(msg).filter((d) => d.severity === 'error');
  if (errors.length > 0) {
    throw new Error(errors.map((d) => d.message).join('\n'));
  }

  const fields = msg.fields ?? {};
  const ids = Object.keys(fields)
    .map(Number)
    .filter((id) => fields[id] !== undefined)
    .sort((a, b) => a - b);
  const { primary, secondary } = buildBitmaps(ids);

  let out = msg.mti + primary + (secondary ?? '');
  for (const id of ids) {
    const spec = getFieldSpec(id)!; // validated above
    let value = fields[id];
    if (spec.type === 'b') {
      value = value.toUpperCase(); // binary is carried as uppercase hex text
    }
    if (spec.format !== 'fixed') {
      // LLVAR / LLLVAR: the prefix is the value length, zero-padded to 2 or 3 digits.
      out += String(value.length).padStart(prefixWidth(spec), '0');
    }
    out += value;
  }
  return out;
}

/* ------------------------------------------------------------------ decode */

/**
 * Parse wire text. NEVER throws: every problem becomes a Diagnostic. On a fatal problem
 * (we can no longer tell where the next field starts) parsing stops, but everything parsed
 * so far is still returned.
 *
 * Note: `raw` in the result is the input with surrounding whitespace trimmed, and all offsets
 * refer to that trimmed string.
 */
export function decodeMessage(input: string): DecodeResult {
  const raw = String(input ?? '').trim();
  const diagnostics: Diagnostic[] = [];
  const fields: DecodedField[] = [];
  const err = (message: string, extra: Partial<Diagnostic> = {}) =>
    diagnostics.push({ severity: 'error', message, ...extra });
  const warn = (message: string, extra: Partial<Diagnostic> = {}) =>
    diagnostics.push({ severity: 'warning', message, ...extra });

  const mti = raw.slice(0, MTI_LENGTH);
  let primaryBitmap = '';
  let secondaryBitmap: string | undefined;
  let bitsSet: number[] = [];

  const finish = (): DecodeResult => ({
    raw,
    mti,
    mtiInfo: describeMti(mti),
    primaryBitmap,
    ...(secondaryBitmap !== undefined ? { secondaryBitmap } : {}),
    bitsSet,
    fields,
    diagnostics,
    ok: !diagnostics.some((d) => d.severity === 'error'),
  });

  // ---- 1. MTI
  if (raw.length < MTI_LENGTH) {
    err(`Message too short: need a ${MTI_LENGTH}-digit MTI but only ${raw.length} character(s) found`, { offset: 0, length: raw.length });
    return finish();
  }
  if (!/^\d{4}$/.test(mti)) {
    err(`MTI must be 4 digits, got "${mti}"`, { offset: 0, length: MTI_LENGTH });
    // Not fatal: the bitmap position does not depend on the MTI value, so keep going.
  }

  // ---- 2. primary bitmap
  let pos = MTI_LENGTH;
  if (raw.length < pos + BITMAP_HEX_LENGTH) {
    err(
      `Message too short for the primary bitmap: need ${BITMAP_HEX_LENGTH} hex characters after the MTI (offset ${pos}), only ${raw.length - pos} available`,
      { offset: pos, length: raw.length - pos },
    );
    return finish();
  }
  const primaryText = raw.slice(pos, pos + BITMAP_HEX_LENGTH);
  if (!HEX_RE.test(primaryText)) {
    err(`Primary bitmap is not hexadecimal: "${primaryText}"`, { offset: pos, length: BITMAP_HEX_LENGTH });
    return finish();
  }
  primaryBitmap = primaryText.toUpperCase();
  bitsSet = parseBitmap(primaryBitmap, 1);
  pos += BITMAP_HEX_LENGTH;

  // ---- 3. secondary bitmap (only when bit 1 is set)
  if (bitsSet.includes(1)) {
    if (raw.length < pos + BITMAP_HEX_LENGTH) {
      err(
        `Bit 1 is set, so a secondary bitmap (${BITMAP_HEX_LENGTH} hex characters) must follow the primary bitmap, but the message ends at offset ${raw.length}`,
        { offset: pos, length: raw.length - pos },
      );
      return finish();
    }
    const secondaryText = raw.slice(pos, pos + BITMAP_HEX_LENGTH);
    if (!HEX_RE.test(secondaryText)) {
      err(`Secondary bitmap is not hexadecimal: "${secondaryText}"`, { offset: pos, length: BITMAP_HEX_LENGTH });
      return finish();
    }
    secondaryBitmap = secondaryText.toUpperCase();
    bitsSet = bitsSet.concat(parseBitmap(secondaryBitmap, 65));
    pos += BITMAP_HEX_LENGTH;
  }

  // ---- 4. data elements, in ascending order
  for (const id of bitsSet) {
    if (id === 1) {
      continue; // just the "secondary bitmap present" flag
    }
    if (id === 65) {
      // Bit 65 is reserved and has no defined length, so we cannot safely skip past it.
      warn('Bit 65 is set, but it is reserved in ISO 8583:1987; parsing stops here', { field: id, offset: pos, length: raw.length - pos });
      return finish();
    }
    const spec = getFieldSpec(id);
    if (!spec) {
      err(`Bit ${id} is set but field ${id} has no specification, so its length is unknown; cannot parse further`, {
        field: id,
        offset: pos,
        length: raw.length - pos,
      });
      return finish();
    }

    const start = pos;
    const width = prefixWidth(spec);
    let lengthPrefix: string | undefined;
    let valueLength: number;

    if (width > 0) {
      // LLVAR / LLLVAR: read the length prefix first.
      if (pos + width > raw.length) {
        err(`${label(id, spec)} is truncated: expected a ${width}-digit length prefix at offset ${pos} but the message ends`, {
          field: id,
          offset: pos,
          length: raw.length - pos,
        });
        return finish();
      }
      lengthPrefix = raw.slice(pos, pos + width);
      if (!/^\d+$/.test(lengthPrefix)) {
        err(`${label(id, spec)} has a non-numeric length prefix "${lengthPrefix}" (expected ${width} digits)`, {
          field: id,
          offset: pos,
          length: width,
        });
        return finish();
      }
      valueLength = parseInt(lengthPrefix, 10);
      pos += width;
    } else {
      valueLength = maxWireChars(spec);
    }

    if (pos + valueLength > raw.length) {
      err(
        `${label(id, spec)} is truncated: declares ${valueLength} characters at offset ${pos} but only ${raw.length - pos} remain`,
        { field: id, offset: start, length: raw.length - start },
      );
      return finish();
    }

    let value = raw.slice(pos, pos + valueLength);
    pos += valueLength;
    const fieldLength = pos - start;
    const where = { field: id, offset: start, length: fieldLength };

    if (width > 0 && valueLength > maxWireChars(spec)) {
      err(`${label(id, spec)} length ${valueLength} exceeds the maximum of ${maxWireChars(spec)}`, where);
    }
    if (width > 0 && valueLength === 0) {
      warn(`${label(id, spec)} declares a length of 0; a present field should carry a value`, where);
    }
    if (spec.type === 'b') {
      if (value.length % 2 !== 0) {
        warn(`${label(id, spec)} is binary but has an odd number of hex characters (${value.length})`, where);
      }
      value = value.toUpperCase();
    }
    const tp = typeProblem(id, spec, value);
    if (tp) {
      warn(tp, where);
    } else if (id === 2) {
      panWarnings(value).forEach((w) => warn(w, where));
    }

    // Never put the full PAN in the explanation text; show it masked.
    const meaning = id === 2 ? `Card number ${maskPan(value)}` : describeFieldValue(id, value);
    fields.push({
      id,
      name: spec.name,
      spec,
      value,
      ...(lengthPrefix !== undefined ? { lengthPrefix } : {}),
      offset: start,
      length: fieldLength,
      ...(meaning !== undefined ? { meaning } : {}),
    });
  }

  // ---- 5. anything left over?
  if (pos < raw.length) {
    warn(`${raw.length - pos} character(s) of trailing data after the last field (from offset ${pos}): "${raw.slice(pos, pos + 30)}${raw.length - pos > 30 ? '...' : ''}"`, {
      offset: pos,
      length: raw.length - pos,
    });
  }
  return finish();
}

/** Convert a decode result back to a logical message (e.g. to re-encode or pass to the simulator). */
export function toMessage(d: DecodeResult): Iso8583Message {
  const fields: Record<number, string> = {};
  for (const f of d.fields) {
    fields[f.id] = f.value;
  }
  return { mti: d.mti, fields };
}

/* ------------------------------------------------------------------ text format */

/**
 * Human-editable text form:
 *
 *   MTI 0100
 *   002 4111111111111111   # Primary Account Number (PAN)
 *   003 000000   # Processing Code
 *
 * The trailing "# name" comment is only a learning aid; parseText ignores it.
 *
 * Quoting: a comment looks like "   # name", so a value that would be confused with one is
 * written as a JSON string in double quotes instead. That is the case when the value starts with
 * a double quote, has leading/trailing whitespace, or contains two spaces then '#'. parseText
 * unquotes such values, so every value round-trips exactly.
 */
export function formatText(msg: Iso8583Message): string {
  const lines = [`MTI ${msg.mti}`];
  const ids = Object.keys(msg.fields)
    .map(Number)
    .filter((id) => msg.fields[id] !== undefined)
    .sort((a, b) => a - b);
  for (const id of ids) {
    const value = msg.fields[id];
    const needsQuotes = value.startsWith('"') || value !== value.trim() || /\s{2,}#/.test(value);
    let line = `${String(id).padStart(3, '0')} ${needsQuotes ? JSON.stringify(value) : value}`;
    const spec = getFieldSpec(id);
    if (spec) {
      line += `   # ${spec.name}`;
    }
    lines.push(line);
  }
  return lines.join('\n');
}

/**
 * Inverse of formatText. Ignores blank lines, lines starting with '#', and a trailing comment
 * ("   # ..." = two or more spaces, then '#'). A value in double quotes is a JSON string, so it
 * may contain anything. Throws Error mentioning the line number for malformed input.
 */
export function parseText(text: string): Iso8583Message {
  let mti: string | undefined;
  const fields: Record<number, string> = {};

  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const line = lines[i];
    if (line.trim() === '' || line.trim().startsWith('#')) {
      continue;
    }

    // "MTI 0100" (a colon after MTI is also accepted), optionally with a trailing comment
    const mtiMatch = /^\s*MTI\b\s*:?\s*(\S*)(?:\s{2,}#.*)?\s*$/i.exec(line);
    if (mtiMatch) {
      if (!mtiMatch[1]) {
        throw new Error(`Line ${lineNo}: MTI line has no value (expected "MTI 0100")`);
      }
      if (mti !== undefined) {
        throw new Error(`Line ${lineNo}: MTI is given more than once`);
      }
      mti = mtiMatch[1];
      continue;
    }

    // "002 value": exactly one separator character, so a value may start with spaces
    const m = /^\s*(\d{1,3})[ \t](.*)$/.exec(line);
    if (!m) {
      throw new Error(`Line ${lineNo}: expected "MTI nnnn" or "<field number> <value>", got "${line.trim()}"`);
    }
    const id = parseInt(m[1], 10);
    if (id < 2 || id > 128) {
      throw new Error(`Line ${lineNo}: field number ${id} is out of range (use 2..128)`);
    }
    if (fields[id] !== undefined) {
      throw new Error(`Line ${lineNo}: field ${id} appears more than once`);
    }

    const rest = m[2];
    let value: string;
    if (rest.startsWith('"')) {
      // Quoted value: a JSON string, then an optional comment
      const q = /^("(?:[^"\\]|\\.)*")(?:\s{2,}#.*)?\s*$/.exec(rest);
      if (!q) {
        throw new Error(`Line ${lineNo}: field ${id} starts with a double quote but is not a complete quoted string`);
      }
      try {
        value = JSON.parse(q[1]) as string;
      } catch {
        throw new Error(`Line ${lineNo}: field ${id} has an invalid quoted string ${q[1]}`);
      }
    } else {
      value = rest.replace(/\s{2,}#.*$/, ''); // unquoted: drop a trailing "   # comment"
    }
    if (value === '') {
      throw new Error(`Line ${lineNo}: field ${id} has no value`);
    }
    fields[id] = value;
  }

  if (mti === undefined) {
    throw new Error('Missing "MTI nnnn" line (for example "MTI 0100")');
  }
  return { mti, fields };
}
