import { h } from '../dom';
import { MARKETPLACE_URL } from '../data';
import type { ViewFn } from './types';

export const homeView: ViewFn = host => {
  const tile = (href: string, title: string, text: string): HTMLElement =>
    h('a', { class: 'tile', href }, h('span', { class: 'tile-title' }, title), h('span', { class: 'tile-text' }, text));
  host.append(
    h('h1', { tabindex: '-1' }, 'Learn ISO 8583 card messages'),
    h('p', { class: 'lead' }, 'See what is inside the message a card terminal sends when you tap to pay. Decode a raw message, build one field by field, and watch a mock issuer decide: approve or decline, and why.'),
    h(
      'div',
      { class: 'tiles' },
      tile('#/simulator', 'Simulator', 'Nine scenarios: approved, declined (over the limit, expired card, wrong PIN, unknown card), a purchase, a balance inquiry, a reversal and a network echo. Animated, with the issuer’s rule trace.'),
      tile('#/decoder', 'Decoder', 'Paste a raw message to see the type, the 128-bit bitmap, every data element and any problems.'),
      tile('#/builder', 'Builder', 'Pick a message type, add fields, and get the wire text with the bitmap and lengths worked out.'),
      tile('#/reference', 'Reference', 'Searchable tables of all the data elements, response codes, processing codes, entry modes and currencies.')
    ),
    h(
      'section',
      { class: 'panel' },
      h('h2', {}, 'How it works'),
      h(
        'ul',
        { class: 'bullets' },
        h('li', {}, 'Everything runs in your browser. Nothing you type or paste is sent to a server.'),
        h('li', {}, 'Use test data only. Never paste a real card number. The simulator knows a few well-known test cards, such as 4111111111111111.'),
        h('li', {}, 'It covers ISO 8583:1987 with ASCII encoding and generic fields. Visa, Mastercard and other network variants are not modelled.'),
        h('li', {}, 'The mock issuer follows simple, visible rules. It is a teaching aid, not a payment switch.')
      )
    ),
    h('p', { class: 'field-help' }, 'Prefer your editor? ', h('a', { href: MARKETPLACE_URL, rel: 'noopener noreferrer' }, 'ISO 8583 Lens for VS Code'), ' has the same decoder, builder, simulator and reference.')
  );
};
