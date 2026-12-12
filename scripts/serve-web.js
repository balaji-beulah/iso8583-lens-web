// Serves dist-web/ locally with the same security headers the nginx config sends.
//   npm run serve:web            (http://127.0.0.1:8080)
//   node scripts/serve-web.js 9000
// For previewing and for the tests. Not for production: use the Cloudflare _headers file or the nginx/Apache config.
const http = require('http');
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'dist-web');
const headers = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'dist-web-deploy', 'headers.json'), 'utf8'));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8' };

// prefix: serve the site under a sub-path, e.g. create('/iso') answers /iso/ and /iso/app.js (used by the tests).
function create(prefix = '') {
  return http.createServer((req, res) => {
    const notFound = () => res.writeHead(404, { ...headers, 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
    let rel;
    try {
      rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    } catch {
      res.writeHead(400).end('Bad request');
      return;
    }
    if (prefix) {
      if (rel !== prefix && !rel.startsWith(prefix + '/')) return notFound();
      rel = rel.slice(prefix.length) || '/';
    }
    if (rel === '/') rel = '/index.html';
    const file = path.normalize(path.join(dir, rel));
    // The _headers file is read by the host, never served as a page. Dotfiles and anything outside dist-web are refused.
    const ok = file.startsWith(dir + path.sep) && !path.basename(file).startsWith('.') && path.basename(file) !== '_headers';
    if (!ok || !fs.existsSync(file) || !fs.statSync(file).isFile()) return notFound();
    res.writeHead(200, { ...headers, 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
}

module.exports = { create };
if (require.main === module) {
  const port = Number(process.argv[2]) || 8080;
  const prefix = (process.argv[3] || '').replace(/\/$/, '');
  create(prefix).listen(port, '127.0.0.1', () => console.log(`Serving dist-web on http://127.0.0.1:${port}${prefix}/`));
}
