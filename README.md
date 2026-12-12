# ISO 8583 Lens: website

The browser version of [ISO 8583 Lens](https://marketplace.visualstudio.com/items?itemName=iso8583-learning.iso8583-lens), a learning tool for ISO 8583 card messages.

- **Simulator:** nine card scenarios (approved, declined, purchase, balance inquiry, reversal, sign-on and echo) played step by step, with the issuer's rule trace.
- **Decoder:** paste a raw message to see its type, bitmap, data elements and problems.
- **Builder:** pick a message type, add fields, and get the wire text with the bitmap worked out.
- **Reference:** searchable tables of data elements and codes.

Everything runs in your browser. Nothing you type or paste is sent to a server. Use test data only, never real card numbers.

It is a learning tool, not certified, and not a payment switch.

## Build and test

Needs Node.js 22 or later, and Microsoft Edge or Google Chrome for the browser tests.

```sh
npm install
npm run build:web     # writes dist-web/ (the site) and dist-web-deploy/ (server config)
npm run serve:web     # http://127.0.0.1:8080
npm run test:web      # type check, build, then about 250 browser checks
```

The core logic (the codec, field reference and mock issuer) is in `web/vendor/`. It is the same code as the ISO 8583 Lens VS Code extension.

## Hosting

The site is plain static files. `dist-web/` is what gets published. It includes a `_headers` file that sets the security headers for hosts that read one (Cloudflare Pages, Netlify).

- **GitHub Pages:** the workflow in `.github/workflows/pages.yml` builds and publishes on every push to `main`.
- **Cloudflare Pages, Netlify, or your own server:** see `web/DEPLOY.md`.

## Licence

MIT. See `LICENSE`. Not affiliated with ISO or any card network.
