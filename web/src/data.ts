import authSample from '../vendor/auth-request.iso8583';
import echoSample from '../vendor/network-echo.iso8583';
import { parseText } from '../vendor/codec';
import type { Iso8583Message } from '../vendor/types';

export const VERSION: string = typeof __VERSION__ === 'string' ? __VERSION__ : 'dev';

export interface Sample {
  id: string;
  label: string;
  message: Iso8583Message;
}

/** The two sample messages that ship with the extension, parsed from the same .iso8583 files. */
export const SAMPLES: Sample[] = [
  { id: 'auth', label: 'Authorization request (0100)', message: parseText(authSample) },
  { id: 'echo', label: 'Network echo (0800)', message: parseText(echoSample) }
];

export const MARKETPLACE_URL = 'https://marketplace.visualstudio.com/items?itemName=iso8583-learning.iso8583-lens';

/** The well-known test card numbers the mock issuer knows. */
export const TEST_PANS = ['4111111111111111', '5500000000000004', '340000000000009', '4012888888881881'];

// Real messages are a few hundred characters. The limit stops a huge paste from freezing the tab.
export const MAX_CHARS = 20_000;

export const stripEdgeNewlines = (t: string): string => t.replace(/^[\r\n]+|[\r\n]+$/g, '');
