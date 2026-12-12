// A little state that survives moving between pages in one visit. It lives in memory only:
// nothing is written to storage, so a pasted message is gone when the tab closes.
import type { Iso8583Message } from '../vendor/types';

export const shared: {
  /** Wire text to decode when the Decoder page opens (set by "Decode this" in the builder). */
  decodeThis?: string;
  /** Message to edit when the Builder page opens (set by "Edit in builder" in the decoder). */
  buildFrom?: Iso8583Message;
} = {};
