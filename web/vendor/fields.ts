/**
 * Field dictionary, code tables and friendly decoders for ISO 8583:1987.
 *
 * This file is the "reference book" of the lens:
 *   - FIELD_SPECS: one entry per data element (2..128) with its format and a plain-English description
 *   - code tables: what the common codes in fields 3, 22, 25, 39, 49 and 70 mean
 *   - describeMti / describeFieldValue: turn raw text into a sentence a learner can read
 *
 * Pure TypeScript: no imports from 'vscode', so it can run in tests and in the extension host alike.
 */

import type { FieldFormat, FieldSpec, FieldType, MtiInfo } from './types';

/* ------------------------------------------------------------------ helpers */

/**
 * Build one FieldSpec. Keeps the long table below readable.
 * Argument order: id, name, type, format, maxLength (chars, or bytes for 'b'), description, optional notes.
 */
function field(
  id: number,
  name: string,
  type: FieldType,
  format: FieldFormat,
  maxLength: number,
  description: string,
  notes?: string
): FieldSpec {
  const spec: FieldSpec = { id, name, description, type, format, maxLength };
  if (notes !== undefined) {
    spec.notes = notes;
  }
  return spec;
}

/** Many 1987 ids (57-63, 105-127) are simply reserved. They all share one shape: ans, up to 999 chars. */
function reserved(id: number, name: string, description: string): FieldSpec {
  return field(id, name, 'ans', 'lllvar', 999, description);
}

/** Turn a list of specs into a lookup table keyed by field id. */
function indexById(list: FieldSpec[]): Record<number, FieldSpec> {
  const index: Record<number, FieldSpec> = {};
  for (const spec of list) {
    index[spec.id] = spec;
  }
  return index;
}

/**
 * Safe table lookup. Uses Object.hasOwn so keys such as "constructor" do not accidentally
 * match properties inherited from Object.prototype.
 */
function lookup(table: Record<string, string>, key: string): string | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

/* ------------------------------------------------------------------ field dictionary */

const SPEC_LIST: FieldSpec[] = [
  field(
    2, 'Primary Account Number (PAN)', 'n', 'llvar', 19,
    'The card number that identifies the cardholder\'s account. Up to 19 digits, so it is sent with a 2-digit length prefix (LLVAR).',
    'The first 6 digits are the BIN (Issuer Identification Number) that tells the network which issuer owns the card. The PAN is sensitive data, so real systems mask it in logs.'
  ),
  field(
    3, 'Processing Code', 'n', 'fixed', 6,
    'Six digits describing the transaction. The first 2 give the transaction type; the next two give the "from" account type and the last two the "to" account type.',
    'Example: 000000 = purchase from a default account to a default account. 01 = cash withdrawal, 30 = balance inquiry, 20 = refund.'
  ),
  field(
    4, 'Amount, Transaction', 'n', 'fixed', 12,
    'The amount of the transaction in the minor units of its currency (for example cents), with leading zeros and no decimal point.',
    'No decimal point is sent. 000000010000 with currency 840 (USD) means 100.00. The currency is named in field 49.'
  ),
  field(
    5, 'Amount, Settlement', 'n', 'fixed', 12,
    'The amount to be settled between the acquirer and the issuer, in the settlement currency minor units.'
  ),
  field(
    6, 'Amount, Cardholder Billing', 'n', 'fixed', 12,
    'The amount billed to the cardholder, in the cardholder billing currency minor units.'
  ),
  field(
    7, 'Transmission Date & Time', 'n', 'fixed', 10,
    'When the originator sent the message, as MMDDhhmmss in GMT (not local time).',
    'Field 7 has no year. Together with field 11 (STAN) it helps match a response to its request and spot duplicates.'
  ),
  field(
    8, 'Amount, Cardholder Billing Fee', 'n', 'fixed', 8,
    'Fee added to the cardholder billing amount, in minor units of the billing currency.'
  ),
  field(
    9, 'Conversion Rate, Settlement', 'n', 'fixed', 8,
    'The rate used to convert the transaction currency into the settlement currency. Eight digits with an implied decimal point; the first digit says how many digits follow the point.'
  ),
  field(
    10, 'Conversion Rate, Cardholder Billing', 'n', 'fixed', 8,
    'The rate used to convert the transaction currency into the cardholder billing currency, in the same 8-digit format as field 9.'
  ),
  field(
    11, 'System Trace Audit Number (STAN)', 'n', 'fixed', 6,
    'A six-digit number the acquirer gives each transaction so it can be traced in logs and audits. It is unique per acquirer for a short period.',
    'A reversal or repeat refers back to the original by reusing its STAN, usually together with fields 7 and 37.'
  ),
  field(
    12, 'Local Transaction Time', 'n', 'fixed', 6,
    'The time the transaction happened at the point of service, in the merchant\'s local time, as hhmmss.',
    'Field 12 is local time, while field 7 is GMT. Compare them to see the time zone offset.'
  ),
  field(
    13, 'Local Transaction Date', 'n', 'fixed', 4,
    'The date the transaction happened at the point of service, as MMDD. There is no year.',
    'Local date (field 13) and local time (field 12) together describe when the card was used, as the cardholder would see it.'
  ),
  field(
    14, 'Expiration Date', 'n', 'fixed', 4,
    'The card expiry date in YYMM format (year then month).',
    'Example: 2612 = December 2026. Issuers check this during authorization, and a past date usually leads to response 54 (expired card).'
  ),
  field(
    15, 'Settlement Date', 'n', 'fixed', 4,
    'The date the transaction will settle between acquirer and issuer, as MMDD.'
  ),
  field(
    16, 'Conversion Date', 'n', 'fixed', 4,
    'The date the currency conversion rate applies, as MMDD.'
  ),
  field(
    17, 'Capture Date', 'n', 'fixed', 4,
    'The date the acquirer captured the transaction, as MMDD.'
  ),
  field(
    18, 'Merchant Type (MCC)', 'n', 'fixed', 4,
    'A four-digit merchant category code (MCC) describing the merchant\'s business, for example 5411 for grocery stores.'
  ),
  field(
    19, 'Acquiring Institution Country Code', 'n', 'fixed', 3,
    'The three-digit ISO 3166 numeric country code of the acquirer. For example 840 is the United States.'
  ),
  field(
    20, 'PAN Extended Country Code', 'n', 'fixed', 3,
    'The ISO 3166 numeric country code of the card issuer, used with the PAN.'
  ),
  field(
    21, 'Forwarding Institution Country Code', 'n', 'fixed', 3,
    'The ISO 3166 numeric country code of the institution that forwards the message.'
  ),
  field(
    22, 'Point of Service Entry Mode', 'n', 'fixed', 3,
    'Three digits. The first two say how the PAN was read (keyed, swiped, chip, contactless). The third says whether a PIN could be entered.',
    'Common values: 05 = chip read, 07 = contactless chip, 90 = magstripe with full track. The third digit (PIN capability) tells the issuer whether a PIN was possible.'
  ),
  field(
    23, 'Card Sequence Number', 'n', 'fixed', 3,
    'Tells apart cards that share the same PAN, for example a replacement card. Mainly used with chip cards.'
  ),
  field(
    24, 'Function Code (NII)', 'n', 'fixed', 3,
    'A three-digit code telling the receiver the purpose of the message, such as original request, repeat or reversal. Later editions call it the Network International Identifier (NII).'
  ),
  field(
    25, 'Point of Service Condition Code', 'n', 'fixed', 2,
    'Two digits describing the conditions at the point of service, for example whether the cardholder was present or the terminal was unattended.',
    '00 = normal presentment (card and cardholder present). 01 = cardholder not present, as in e-commerce or phone orders.'
  ),
  field(
    26, 'Point of Service PIN Capture Code', 'n', 'fixed', 2,
    'The maximum number of PIN characters the terminal can capture, as two digits. Present when a PIN is taken.'
  ),
  field(
    27, 'Authorization ID Response Length', 'n', 'fixed', 1,
    'The longest authorization ID response (field 38) the acquirer can accept, as one digit.'
  ),
  field(
    28, 'Amount, Transaction Fee', 'x+n', 'fixed', 9,
    'A transaction fee in the form C or D (credit or debit sign) followed by 8 digits of minor units.'
  ),
  field(
    29, 'Amount, Settlement Fee', 'x+n', 'fixed', 9,
    'A settlement fee in the form C or D followed by 8 digits of minor units.'
  ),
  field(
    30, 'Amount, Transaction Processing Fee', 'x+n', 'fixed', 9,
    'A processing fee for the transaction, in the form C or D followed by 8 digits of minor units.'
  ),
  field(
    31, 'Amount, Settlement Processing Fee', 'x+n', 'fixed', 9,
    'A processing fee for settlement, in the form C or D followed by 8 digits of minor units.'
  ),
  field(
    32, 'Acquiring Institution Identification Code', 'n', 'llvar', 11,
    'Identifies the acquirer, the bank that accepted the card at the merchant. Up to 11 digits with a 2-digit length prefix.'
  ),
  field(
    33, 'Forwarding Institution Identification Code', 'n', 'llvar', 11,
    'Identifies the institution that forwarded the message onward. Up to 11 digits with a 2-digit length prefix.'
  ),
  field(
    34, 'Primary Account Number, Extended', 'ans', 'llvar', 28,
    'An extended PAN that can carry non-numeric characters. It is rarely used.',
    'The 1987 spec calls the type "ns" (numeric plus special characters). This lens uses "ans" as the closest supported type.'
  ),
  field(
    35, 'Track 2 Data', 'z', 'llvar', 37,
    'Data copied from track 2 of the magnetic stripe: the PAN, a field separator, the expiry date, a service code and optional discretionary data.',
    'Track 2 is what magstripe readers send and what issuers check for a swiped card. Its PAN and expiry duplicate fields 2 and 14. Treat it as sensitive card data.'
  ),
  field(
    36, 'Track 3 Data', 'z', 'lllvar', 104,
    'Extended magnetic stripe data (track 3). It is rarely used, and it can hold the current balance on some cards.'
  ),
  field(
    37, 'Retrieval Reference Number', 'an', 'fixed', 12,
    'A 12-character reference that the acquirer or network gives to a transaction so staff and systems can look it up later.',
    'It is copied into the response, which makes it easy to link a receipt, a dispute and a log line to the same transaction.'
  ),
  field(
    38, 'Authorization Identification Response', 'an', 'fixed', 6,
    'The six-character approval code the issuer returns when it approves. It is often printed on the receipt.',
    'Present in approved responses (field 39 = 00). Shops quote it when they phone for a manual authorization.'
  ),
  field(
    39, 'Response Code', 'an', 'fixed', 2,
    'The two-character result of the request, for example 00 for approved, 51 for insufficient funds or 55 for an incorrect PIN.',
    '00 means approved. Any other value means the transaction was declined or needs more action. See RESPONSE_CODES.'
  ),
  field(
    40, 'Service Restriction Code', 'an', 'fixed', 3,
    'A three-digit code describing restrictions on the card, such as "international use not allowed" or "ATM only".'
  ),
  field(
    41, 'Card Acceptor Terminal Identification', 'ans', 'fixed', 8,
    'An eight-character code identifying the terminal (POS device or ATM) at the merchant. People often call it the TID.',
    'Together with field 42 (the merchant ID) it tells the issuer exactly which device made the request.'
  ),
  field(
    42, 'Card Acceptor Identification Code', 'ans', 'fixed', 15,
    'A fifteen-character code identifying the merchant (the card acceptor). People often call it the MID.',
    'Acquirers assign it to each merchant. Field 41 names the terminal, and field 42 names the shop.'
  ),
  field(
    43, 'Card Acceptor Name/Location', 'ans', 'fixed', 40,
    'The merchant\'s name, city and country as they appear on receipts. Always 40 characters, padded with spaces.',
    'The 40 characters often contain the trading name, then the city, then the country code. Cardholders see this text on statements.'
  ),
  field(
    44, 'Additional Response Data', 'an', 'llvar', 25,
    'Extra text sent back with the response, such as which data element was wrong or a short reason. Up to 25 characters.'
  ),
  field(
    45, 'Track 1 Data', 'z', 'llvar', 76,
    'Data from track 1 of the magnetic stripe, including the cardholder name, PAN, expiry and discretionary data. Up to 76 characters.',
    'Track 1 is rarely sent in authorizations, and it holds the cardholder name that track 2 does not.'
  ),
  field(
    46, 'Amounts, Fees', 'ans', 'lllvar', 999,
    'Additional fee amounts for the transaction, carried as text with a 3-digit length prefix.'
  ),
  field(
    47, 'Additional Data, National', 'ans', 'lllvar', 999,
    'Data defined by a national scheme. The content depends on the country and the network.'
  ),
  field(
    48, 'Additional Data, Private', 'ans', 'lllvar', 999,
    'Private data that a network or acquirer defines for its own use. It is outside the standard, so its content varies.'
  ),
  field(
    49, 'Currency Code, Transaction', 'an', 'fixed', 3,
    'The three-digit ISO 4217 numeric code for the currency of field 4. For example 840 is USD and 978 is EUR.',
    'Currency codes are numeric here (not the letters USD or EUR). The currency decides how many minor units field 4 contains.'
  ),
  field(
    50, 'Currency Code, Settlement', 'an', 'fixed', 3,
    'The three-digit ISO 4217 numeric code for the currency of the settlement amount (field 5).'
  ),
  field(
    51, 'Currency Code, Cardholder Billing', 'an', 'fixed', 3,
    'The three-digit ISO 4217 numeric code for the currency that the cardholder is billed in (field 6).'
  ),
  field(
    52, 'PIN Data', 'b', 'fixed', 8,
    'The encrypted PIN block the cardholder entered at the terminal. It is 8 bytes (16 hex characters) and is never sent in clear.',
    'The PIN is encrypted with a key shared between the terminal and the issuer. The issuer decrypts the block and checks the PIN. This lens shows the block as hex and never reveals the PIN.'
  ),
  field(
    53, 'Security Related Control Information', 'n', 'fixed', 16,
    'Sixteen digits describing the security settings used for PIN and key handling, such as the PIN block format and key type.'
  ),
  field(
    54, 'Additional Amounts', 'an', 'lllvar', 120,
    'Extra amounts such as the available balance. Each amount is a 20-character group: account type, amount type, currency, sign and value.',
    'Balance replies use field 54. Each group describes one balance, for example the available balance in the account currency.'
  ),
  field(
    55, 'ICC Data (EMV)', 'ans', 'lllvar', 999,
    'Chip card (EMV) data carried in TLV format: tag, length and value. It holds the cryptogram and other data the issuer uses to check the chip is genuine.',
    'Inside field 55 the tag 9F26 is the application cryptogram. The issuer verifies it to confirm the chip card is not a copy.'
  ),
  reserved(56, 'Reserved for ISO Use', 'Reserved for future ISO use. Carries data only when a network agrees on it.'),
  reserved(57, 'Reserved for National Use', 'Reserved for national use in the 1987 spec. Content depends on the country.'),
  reserved(58, 'Reserved for National Use', 'Reserved for national use in the 1987 spec. Content depends on the country.'),
  reserved(59, 'Reserved for National Use', 'Reserved for national use in the 1987 spec. Content depends on the country.'),
  reserved(60, 'Reserved for Private Use', 'Reserved for private use. Each network defines its own content.'),
  reserved(61, 'Reserved for Private Use', 'Reserved for private use. Each network defines its own content.'),
  reserved(62, 'Reserved for Private Use', 'Reserved for private use. Each network defines its own content.'),
  reserved(63, 'Reserved for Private Use', 'Reserved for private use. Each network defines its own content.'),
  field(
    64, 'Message Authentication Code (MAC)', 'b', 'fixed', 8,
    'A code computed over the message with a shared secret key. The receiver recomputes it to detect tampering.',
    'Only the parts of the message covered by the MAC are protected. A changed amount without a matching MAC is rejected.'
  ),
  field(
    65, 'Bitmap, Extended (reserved)', 'b', 'fixed', 8,
    'Bit 65 is reserved in the 1987 spec and is not used for data. This lens never carries it as a value.'
  ),
  field(
    66, 'Settlement Code', 'n', 'fixed', 1,
    'A one-digit code giving the result of a settlement request.'
  ),
  field(
    67, 'Extended Payment Code', 'n', 'fixed', 2,
    'A two-digit code saying how many months the cardholder wants to pay over, used for installment payments.'
  ),
  field(
    68, 'Receiving Institution Country Code', 'n', 'fixed', 3,
    'The ISO 3166 numeric country code of the institution receiving the message.'
  ),
  field(
    69, 'Settlement Institution Country Code', 'n', 'fixed', 3,
    'The ISO 3166 numeric country code of the institution that performs settlement.'
  ),
  field(
    70, 'Network Management Information Code', 'n', 'fixed', 3,
    'A three-digit code telling the receiver what network management action to take, such as signing on, signing off or testing the link.',
    'Used in 0800 and 0810 messages. 001 = sign-on, 002 = sign-off, 301 = echo test (an "are you there?" check on the link).'
  ),
  field(
    71, 'Message Number', 'n', 'fixed', 4,
    'A sequence number that counts messages in a session. It helps the receiver spot gaps or duplicates.'
  ),
  field(
    72, 'Message Number, Last', 'n', 'fixed', 4,
    'The message number (field 71) of the last message in the sequence.'
  ),
  field(
    73, 'Date, Action', 'n', 'fixed', 6,
    'A date in YYMMDD form for an action, such as the effective date of a file update.'
  ),
  field(
    74, 'Credits, Number', 'n', 'fixed', 10,
    'The count of credit transactions, used in reconciliation totals.'
  ),
  field(
    75, 'Credits, Reversal Number', 'n', 'fixed', 10,
    'The count of credit reversals, used in reconciliation totals.'
  ),
  field(
    76, 'Debits, Number', 'n', 'fixed', 10,
    'The count of debit transactions, used in reconciliation totals.'
  ),
  field(
    77, 'Debits, Reversal Number', 'n', 'fixed', 10,
    'The count of debit reversals, used in reconciliation totals.'
  ),
  field(
    78, 'Transfers, Number', 'n', 'fixed', 10,
    'The count of transfer transactions, used in reconciliation totals.'
  ),
  field(
    79, 'Transfers, Reversal Number', 'n', 'fixed', 10,
    'The count of transfer reversals, used in reconciliation totals.'
  ),
  field(
    80, 'Inquiries, Number', 'n', 'fixed', 10,
    'The count of inquiry transactions, such as balance inquiries.'
  ),
  field(
    81, 'Authorizations, Number', 'n', 'fixed', 10,
    'The count of authorization requests, used in reconciliation totals.'
  ),
  field(
    82, 'Credits, Processing Fee Amount', 'n', 'fixed', 12,
    'The total of processing fees on credits, used in reconciliation totals.'
  ),
  field(
    83, 'Credits, Transaction Fee Amount', 'n', 'fixed', 12,
    'The total of transaction fees on credits, used in reconciliation totals.'
  ),
  field(
    84, 'Debits, Processing Fee Amount', 'n', 'fixed', 12,
    'The total of processing fees on debits, used in reconciliation totals.'
  ),
  field(
    85, 'Debits, Transaction Fee Amount', 'n', 'fixed', 12,
    'The total of transaction fees on debits, used in reconciliation totals.'
  ),
  field(
    86, 'Credits, Amount', 'n', 'fixed', 16,
    'The total value of credits in minor units, used in reconciliation totals.'
  ),
  field(
    87, 'Credits, Reversal Amount', 'n', 'fixed', 16,
    'The total value of credit reversals in minor units, used in reconciliation totals.'
  ),
  field(
    88, 'Debits, Amount', 'n', 'fixed', 16,
    'The total value of debits in minor units, used in reconciliation totals.'
  ),
  field(
    89, 'Debits, Reversal Amount', 'n', 'fixed', 16,
    'The total value of debit reversals in minor units, used in reconciliation totals.'
  ),
  field(
    90, 'Original Data Elements', 'n', 'fixed', 42,
    'Forty-two digits that copy the key identifying fields of an earlier message, so a reversal or repeat can name the original.',
    'Layout: MTI (4) + STAN (6) + transmission date/time (10) + acquirer ID (11, zero-padded) + forwarding ID (11) = 42 digits. A 0420 reversal uses it to point back at the 0100 it cancels.'
  ),
  field(
    91, 'File Update Code', 'an', 'fixed', 1,
    'A one-character code for the file action, such as add, change, delete or replace.'
  ),
  field(
    92, 'File Security Code', 'an', 'fixed', 2,
    'A two-character security code that allows a file update to be checked.'
  ),
  field(
    93, 'Response Indicator', 'an', 'fixed', 5,
    'A five-character indicator describing the response to a file update.'
  ),
  field(
    94, 'Service Indicator', 'an', 'fixed', 7,
    'A seven-character indicator naming the service the message relates to.'
  ),
  field(
    95, 'Replacement Amounts', 'an', 'fixed', 42,
    'Replacement amounts for a partial reversal or completion, such as the actual amount and the settlement amount. Forty-two characters.'
  ),
  field(
    96, 'Message Security Code', 'b', 'fixed', 8,
    'An 8-byte security code that protects the message. It is used alongside the key management described for field 64.'
  ),
  field(
    97, 'Amount, Net Settlement', 'x+n', 'fixed', 17,
    'The net amount to settle, in the form C or D followed by 16 digits of minor units.'
  ),
  field(
    98, 'Payee', 'ans', 'fixed', 25,
    'The name of the payee, for example the company receiving a bill payment. Always 25 characters.'
  ),
  field(
    99, 'Settlement Institution Identification Code', 'n', 'llvar', 11,
    'Identifies the institution that performs settlement. Up to 11 digits with a 2-digit length prefix.'
  ),
  field(
    100, 'Receiving Institution Identification Code', 'n', 'llvar', 11,
    'Identifies the institution that should process the message. Up to 11 digits with a 2-digit length prefix.',
    'Routers use field 100 to pick the destination. Field 33 names the institution that forwarded the message.'
  ),
  field(
    101, 'File Name', 'ans', 'fixed', 17,
    'The name of the file that a file update message refers to. Seventeen characters.'
  ),
  field(
    102, 'Account Identification 1', 'ans', 'llvar', 28,
    'Identifies the source account, for example a checking account number. Up to 28 characters.',
    'In a transfer, field 102 is the "from" account and field 103 the "to" account.'
  ),
  field(
    103, 'Account Identification 2', 'ans', 'llvar', 28,
    'Identifies the destination account, for example in a transfer. Up to 28 characters.'
  ),
  field(
    104, 'Transaction Description', 'ans', 'lllvar', 100,
    'Free text describing the transaction, for example the purpose of a transfer or bill payment. Up to 100 characters.'
  ),
  reserved(105, 'Reserved for ISO Use', 'Reserved for ISO use in the 1987 spec.'),
  reserved(106, 'Reserved for ISO Use', 'Reserved for ISO use in the 1987 spec.'),
  reserved(107, 'Reserved for ISO Use', 'Reserved for ISO use in the 1987 spec.'),
  reserved(108, 'Reserved for National/Private Use', 'Reserved for national or private use. The content depends on the network.'),
  reserved(109, 'Reserved for National/Private Use', 'Reserved for national or private use. The content depends on the network.'),
  reserved(110, 'Reserved for National/Private Use', 'Reserved for national or private use. The content depends on the network.'),
  reserved(111, 'Reserved for National/Private Use', 'Reserved for national or private use. The content depends on the network.'),
  reserved(112, 'Reserved for National/Private Use', 'Reserved for national or private use. The content depends on the network.'),
  reserved(113, 'Reserved for National/Private Use', 'Reserved for national or private use. The content depends on the network.'),
  reserved(114, 'Reserved for National/Private Use', 'Reserved for national or private use. The content depends on the network.'),
  reserved(115, 'Reserved for National/Private Use', 'Reserved for national or private use. The content depends on the network.'),
  reserved(116, 'Reserved for National/Private Use', 'Reserved for national or private use. The content depends on the network.'),
  reserved(117, 'Reserved for National/Private Use', 'Reserved for national or private use. The content depends on the network.'),
  reserved(118, 'Reserved for National/Private Use', 'Reserved for national or private use. The content depends on the network.'),
  reserved(119, 'Reserved for National/Private Use', 'Reserved for national or private use. The content depends on the network.'),
  reserved(120, 'Reserved for National/Private Use', 'Reserved for national or private use. The content depends on the network.'),
  reserved(121, 'Reserved for National/Private Use', 'Reserved for national or private use. The content depends on the network.'),
  reserved(122, 'Reserved for National/Private Use', 'Reserved for national or private use. The content depends on the network.'),
  reserved(123, 'Reserved for National/Private Use', 'Reserved for national or private use. The content depends on the network.'),
  reserved(124, 'Reserved for National/Private Use', 'Reserved for national or private use. The content depends on the network.'),
  reserved(125, 'Reserved for National/Private Use', 'Reserved for national or private use. The content depends on the network.'),
  reserved(126, 'Reserved for National/Private Use', 'Reserved for national or private use. The content depends on the network.'),
  reserved(127, 'Reserved for National/Private Use', 'Reserved for national or private use. The content depends on the network.'),
  field(
    128, 'Message Authentication Code 2 (MAC)', 'b', 'fixed', 8,
    'The MAC for the whole message, always the last field. It covers every field before it.',
    'Because it is last, a receiver can check that nothing was added or changed in the message body.'
  ),
];

/** Field id -> spec, for ids 2..128. Field 1 (secondary bitmap indicator) is intentionally absent. */
export const FIELD_SPECS: Record<number, FieldSpec> = indexById(SPEC_LIST);

/* ------------------------------------------------------------------ code tables */

/** Field 39 response codes -> plain-English meaning. "00" is the only approval. */
export const RESPONSE_CODES: Record<string, string> = {
  '00': 'Approved',
  '01': 'Refer to card issuer',
  '03': 'Invalid merchant',
  '04': 'Pick up card',
  '05': 'Do not honor',
  '06': 'Error',
  '07': 'Pick up card, special condition',
  '08': 'Honor with identification',
  '10': 'Partial approval',
  '12': 'Invalid transaction',
  '13': 'Invalid amount',
  '14': 'Invalid card number',
  '15': 'No such issuer',
  '19': 'Re-enter transaction',
  '21': 'No action taken',
  '25': 'Unable to locate record',
  '30': 'Format error',
  '31': 'Bank not supported by switch',
  '33': 'Expired card, pick up',
  '34': 'Suspected fraud, pick up',
  '35': 'Card acceptor contact acquirer, pick up',
  '36': 'Restricted card, pick up',
  '38': 'Allowable PIN tries exceeded, pick up',
  '39': 'No credit account',
  '40': 'Requested function not supported',
  '41': 'Lost card, pick up',
  '43': 'Stolen card, pick up',
  '46': 'Closed account',
  '51': 'Insufficient funds',
  '52': 'No checking account',
  '53': 'No savings account',
  '54': 'Expired card',
  '55': 'Incorrect PIN',
  '56': 'No card record',
  '57': 'Transaction not permitted to cardholder',
  '58': 'Transaction not permitted to terminal',
  '59': 'Suspected fraud',
  '61': 'Exceeds withdrawal amount limit',
  '62': 'Restricted card',
  '63': 'Security violation',
  '64': 'Original amount incorrect',
  '65': 'Exceeds withdrawal frequency limit',
  '66': 'Card acceptor call acquirer security',
  '67': 'Hard capture, pick up at ATM',
  '68': 'Response received too late',
  '70': 'Contact card issuer',
  '71': 'PIN not changed',
  '75': 'Allowable number of PIN tries exceeded',
  '76': 'Invalid or nonexistent "to" account',
  '77': 'Invalid or nonexistent "from" account',
  '78': 'Invalid account, or account not yet activated',
  '85': 'No reason to decline a verification request',
  '87': 'Purchase only, cash back not allowed',
  '88': 'Cryptographic failure',
  '89': 'Unacceptable PIN, transaction declined, retry',
  '90': 'Cut-off in progress',
  '91': 'Issuer or switch inoperative',
  '92': 'Financial institution cannot be found for routing',
  '93': 'Transaction cannot be completed, violation of law',
  '94': 'Duplicate transmission',
  '95': 'Reconcile error',
  '96': 'System malfunction',
  'N7': 'Decline for CVV2 failure',
};

/** Field 3, first two digits -> transaction type. */
export const PROCESSING_CODES: Record<string, string> = {
  '00': 'Purchase (goods and services)',
  '01': 'Cash withdrawal',
  '09': 'Purchase with cash back',
  '20': 'Refund / credit',
  '21': 'Deposit',
  '30': 'Balance inquiry',
  '31': 'Balance inquiry (ATM)',
  '40': 'Account transfer',
  '50': 'Bill payment',
};

/** Field 3, digits 3-4 (from account) and 5-6 (to account) -> account type. Used internally by describeFieldValue. */
export const ACCOUNT_TYPES: Record<string, string> = {
  '00': 'default',
  '10': 'savings',
  '20': 'checking',
  '30': 'credit',
  '40': 'universal',
};

/** Field 22, first two digits -> how the PAN was read. */
export const POS_ENTRY_MODES: Record<string, string> = {
  '00': 'PAN entry mode unknown',
  '01': 'Manual entry (PAN keyed in)',
  '02': 'Magnetic stripe read',
  '03': 'Bar code',
  '04': 'OCR (optical character recognition)',
  '05': 'Chip card read (EMV contact)',
  '07': 'Contactless chip (EMV)',
  '80': 'Chip card, chip read failed, magstripe fallback',
  '81': 'PAN entered via e-commerce with channel encryption',
  '90': 'Magnetic stripe, full track data read',
  '91': 'Contactless magnetic stripe',
};

/** Field 22, third digit -> PIN entry capability of the terminal. Used internally by describeFieldValue. */
export const PIN_CAPABILITY: Record<string, string> = {
  '0': 'capability unknown',
  '1': 'terminal can accept a PIN',
  '2': 'terminal cannot accept a PIN',
};

/** Field 25 -> condition at the point of service. */
export const POS_CONDITION_CODES: Record<string, string> = {
  '00': 'Normal presentment (card and cardholder present)',
  '01': 'Cardholder not present',
  '02': 'Unattended terminal (cardholder present)',
  '03': 'Merchant suspicious of the transaction',
  '08': 'Mail or telephone order',
};

/** Field 49/50/51 numeric ISO 4217 code -> alpha code (common currencies only). */
export const CURRENCY_CODES: Record<string, string> = {
  '036': 'AUD',
  '124': 'CAD',
  '156': 'CNY',
  '326': 'HUF',
  '356': 'INR',
  '392': 'JPY',
  '484': 'MXN',
  '566': 'NGN',
  '578': 'NOK',
  '702': 'SGD',
  '710': 'ZAR',
  '752': 'SEK',
  '756': 'CHF',
  '784': 'AED',
  '826': 'GBP',
  '840': 'USD',
  '978': 'EUR',
  '986': 'BRL',
};

/** Field 70 network management codes used by the lens. */
const NETWORK_CODES: Record<string, string> = {
  '001': 'Sign-on',
  '002': 'Sign-off',
  '301': 'Echo test (are-you-there check)',
};

/* ------------------------------------------------------------------ lookups */

/** Return the spec for a field id, or undefined for ids outside 2..128 (including field 1). */
export function getFieldSpec(id: number): FieldSpec | undefined {
  return FIELD_SPECS[id];
}

/* ------------------------------------------------------------------ MTI */

// Each position of the 4-digit MTI has its own meaning. The tables below map one digit each.
const MTI_VERSIONS: Record<string, string> = {
  '0': 'ISO 8583:1987',
  '1': 'ISO 8583:1993',
  '2': 'ISO 8583:2003',
  '8': 'National use',
  '9': 'Private use',
};

const MTI_CLASSES: Record<string, string> = {
  '1': 'Authorization',
  '2': 'Financial',
  '3': 'File actions',
  '4': 'Reversal/Chargeback',
  '5': 'Reconciliation',
  '6': 'Administrative',
  '7': 'Fee collection',
  '8': 'Network management',
};

const MTI_FUNCTIONS: Record<string, string> = {
  '0': 'Request',
  '1': 'Request response',
  '2': 'Advice',
  '3': 'Advice response',
  '4': 'Notification',
};

const MTI_ORIGINS: Record<string, string> = {
  '0': 'Acquirer',
  '1': 'Acquirer repeat',
  '2': 'Card issuer',
  '3': 'Card issuer repeat',
  '4': 'Other',
  '5': 'Other repeat',
};

/** Build an MtiInfo for input that could not be parsed. */
function invalidMti(mti: string, summary: string): MtiInfo {
  return {
    mti,
    valid: false,
    version: '',
    messageClass: '',
    messageFunction: '',
    origin: '',
    summary,
  };
}

/**
 * Phrase for the origin digit. "Other" is a generic label, so it takes no article;
 * the rest read "the Acquirer", and "repeat" is shown in brackets.
 */
function originPhrase(origin: string): string {
  const text = origin.startsWith('Other') ? origin : `the ${origin}`;
  return text.replace(' repeat', ' (repeat)');
}

/**
 * Explain a 4-digit MTI, such as 0100 or 0810.
 *
 * Position 1 = version, 2 = message class, 3 = message function, 4 = origin.
 * Responses (function 1 or 3) are sent back "to" the originator, requests and advices come "from" it.
 */
export function describeMti(mti: string): MtiInfo {
  if (!/^\d{4}$/.test(mti)) {
    return invalidMti(mti, `Not a valid MTI: expected exactly 4 digits such as 0100, got "${mti}".`);
  }

  const version = lookup(MTI_VERSIONS, mti.charAt(0));
  const messageClass = lookup(MTI_CLASSES, mti.charAt(1));
  const messageFunction = lookup(MTI_FUNCTIONS, mti.charAt(2));
  const origin = lookup(MTI_ORIGINS, mti.charAt(3));

  // A digit we do not recognise (e.g. class 0 or function 7) makes the MTI invalid for this lens.
  if (version === undefined || messageClass === undefined || messageFunction === undefined || origin === undefined) {
    return invalidMti(mti, `MTI ${mti} contains a digit this lens does not recognise (1 = version, 2 = class, 3 = function, 4 = origin).`);
  }

  const isResponse = mti.charAt(2) === '1' || mti.charAt(2) === '3';
  const connector = isResponse ? 'to' : 'from';

  return {
    mti,
    valid: true,
    version,
    messageClass,
    messageFunction,
    origin,
    summary: `${messageClass} ${messageFunction} ${connector} ${originPhrase(origin)} (${version})`,
  };
}

/* ------------------------------------------------------------------ friendly field values */

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Month name for "01".."12", or undefined if the text is not a month. */
function monthName(mm: string): string | undefined {
  const month = Number(mm);
  return month >= 1 && month <= 12 ? MONTH_NAMES[month - 1] : undefined;
}

/** True when MM is 01..12 and DD is 01..31 (no per-month check; this is a teaching aid). */
function isValidMonthDay(mm: string, dd: string): boolean {
  const month = Number(mm);
  const day = Number(dd);
  return month >= 1 && month <= 12 && day >= 1 && day <= 31;
}

/** True when hh/mm/ss are within a 24-hour clock. */
function isValidTime(hh: string, mi: string, ss: string): boolean {
  return Number(hh) <= 23 && Number(mi) <= 59 && Number(ss) <= 59;
}

/** Field 2: show the BIN only. Never echo the full PAN. */
function describePan(value: string): string {
  if (!/^\d+$/.test(value)) {
    return 'Card number should contain digits only.';
  }
  if (value.length < 8) {
    return `Card number, ${value.length} digits (too short to be a real PAN)`;
  }
  return `Card number, ${value.length} digits, BIN ${value.slice(0, 6)}`;
}

/** Field 3: TTFFTT = transaction type, from-account type, to-account type. */
function describeProcessingCode(value: string): string {
  if (!/^\d{6}$/.test(value)) {
    return 'Processing code should be 6 digits (TTFFTT: type, from-account, to-account).';
  }
  const type = value.slice(0, 2);
  const from = value.slice(2, 4);
  const to = value.slice(4, 6);
  const typeText = lookup(PROCESSING_CODES, type) ?? 'Unknown transaction type';
  const fromText = lookup(ACCOUNT_TYPES, from) ?? `unrecognised (${from})`;
  const toText = lookup(ACCOUNT_TYPES, to) ?? `unrecognised (${to})`;
  return `${typeText} (${type}): from ${fromText} account to ${toText} account`;
}

/** Field 4: amounts are minor units. The currency (field 49) decides how many decimals there are. */
function describeAmount(value: string): string {
  if (!/^\d{12}$/.test(value)) {
    return 'Amount should be 12 digits in minor units.';
  }
  const minor = Number(value); // 12 digits always fit safely in a JavaScript number
  const major = (minor / 100).toFixed(2);
  return `${minor} minor units (${major} if the currency has 2 decimals, such as USD; the currency is field 49)`;
}

/** Field 7: MMDDhhmmss in GMT, no year. */
function describeTransmissionTime(value: string): string {
  const match = /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(value);
  if (!match) {
    return 'Transmission date and time should be 10 digits: MMDDhhmmss (GMT).';
  }
  const [, mm, dd, hh, mi, ss] = match;
  if (!isValidMonthDay(mm, dd) || !isValidTime(hh, mi, ss)) {
    return 'Date or time out of range (expected MMDDhhmmss in GMT).';
  }
  return `${monthName(mm)} ${dd} ${hh}:${mi}:${ss} GMT`;
}

/** Field 12: hhmmss local time. */
function describeLocalTime(value: string): string {
  const match = /^(\d{2})(\d{2})(\d{2})$/.exec(value);
  if (!match) {
    return 'Local time should be 6 digits: hhmmss.';
  }
  const [, hh, mi, ss] = match;
  if (!isValidTime(hh, mi, ss)) {
    return 'Time out of range (expected hhmmss).';
  }
  return `${hh}:${mi}:${ss} local time`;
}

/** Field 13: MMDD local date, no year. */
function describeLocalDate(value: string): string {
  const match = /^(\d{2})(\d{2})$/.exec(value);
  if (!match) {
    return 'Local date should be 4 digits: MMDD.';
  }
  const [, mm, dd] = match;
  if (!isValidMonthDay(mm, dd)) {
    return 'Date out of range (expected MMDD).';
  }
  return `${monthName(mm)} ${dd} (local date, no year)`;
}

/** Field 14: YYMM expiry. The century is assumed to be 20xx. */
function describeExpiry(value: string): string {
  const match = /^(\d{2})(\d{2})$/.exec(value);
  if (!match) {
    return 'Expiry should be 4 digits: YYMM.';
  }
  const [, yy, mm] = match;
  if (Number(mm) < 1 || Number(mm) > 12) {
    return 'Expiry month out of range (expected YYMM).';
  }
  return `Card expiry ${mm}/20${yy} (YYMM ${value})`;
}

/** Field 22: first two digits = how the PAN was read, third digit = PIN entry capability. */
function describePosEntry(value: string): string {
  if (!/^\d{3}$/.test(value)) {
    return 'POS entry mode should be 3 digits: 2 for PAN entry mode, 1 for PIN capability.';
  }
  const mode = value.slice(0, 2);
  const pin = value.charAt(2);
  const modeText = lookup(POS_ENTRY_MODES, mode) ?? 'Unknown entry mode';
  const pinText = lookup(PIN_CAPABILITY, pin) ?? `other value ${pin}`;
  return `${modeText} (${mode}); PIN entry: ${pinText}`;
}

/** Field 25: two-digit condition code. */
function describePosCondition(value: string): string {
  if (!/^\d{2}$/.test(value)) {
    return 'POS condition code should be 2 digits.';
  }
  const text = lookup(POS_CONDITION_CODES, value) ?? 'Unknown condition';
  return `${text} (${value})`;
}

/** Field 39: response code -> meaning. */
function describeResponseCode(value: string): string {
  const text = lookup(RESPONSE_CODES, value) ?? 'Unknown response code';
  return `${text} (${value})`;
}

/** Field 49: numeric currency code -> alpha code. */
function describeCurrency(value: string): string {
  if (!/^\d{3}$/.test(value)) {
    return 'Currency code should be 3 digits (ISO 4217 numeric, e.g. 840).';
  }
  const alpha = lookup(CURRENCY_CODES, value);
  if (alpha === undefined) {
    return `Currency code ${value} is not in this lens's list of common currencies`;
  }
  return `${alpha} (ISO 4217 numeric ${value})`;
}

/** Field 52: show that a PIN block exists, but never a PIN. The block itself is shown as hex. */
function describePinBlock(value: string): string {
  if (!/^[0-9A-Fa-f]{16}$/.test(value)) {
    return 'PIN block should be 16 hex characters (8 bytes).';
  }
  return 'Encrypted PIN block, 8 bytes. The PIN itself is never shown.';
}

/** Field 70: network management code -> action. */
function describeNetworkCode(value: string): string {
  if (!/^\d{3}$/.test(value)) {
    return 'Network management code should be 3 digits.';
  }
  const text = lookup(NETWORK_CODES, value);
  return text === undefined
    ? `Network management code ${value} is not in this lens's short list`
    : `${text} (${value})`;
}

/**
 * Friendly text for a field value, or undefined when there is nothing useful to say.
 * Malformed values get a short hint rather than a silent undefined.
 *
 * The value is the raw text (hex for 'b' fields). Field 2 never echoes the full PAN.
 */
export function describeFieldValue(id: number, value: string): string | undefined {
  switch (id) {
    case 2:
      return describePan(value);
    case 3:
      return describeProcessingCode(value);
    case 4:
      return describeAmount(value);
    case 7:
      return describeTransmissionTime(value);
    case 12:
      return describeLocalTime(value);
    case 13:
      return describeLocalDate(value);
    case 14:
      return describeExpiry(value);
    case 22:
      return describePosEntry(value);
    case 25:
      return describePosCondition(value);
    case 39:
      return describeResponseCode(value);
    case 49:
      return describeCurrency(value);
    case 52:
      return describePinBlock(value);
    case 70:
      return describeNetworkCode(value);
    default:
      return undefined;
  }
}
