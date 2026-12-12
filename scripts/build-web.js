// Builds the website into dist-web/ (plain static files; no server code).
//   npm run build:web
// Output:
//   dist-web/         the site: upload these files to the host (Cloudflare Pages, nginx, ...)
//   dist-web-deploy/  server configuration (nginx, Apache, Docker), the security headers and DEPLOY.md; not part of the site
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const { themeCss, checkContrast } = require('./palette');

const root = path.join(__dirname, '..');
const web = path.join(root, 'web');
const out = path.join(root, 'dist-web');
const deploy = path.join(root, 'dist-web-deploy');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

const contrast = checkContrast();
if (contrast.length) {
  console.error('Colour contrast problems:\n  ' + contrast.join('\n  '));
  process.exit(1);
}

for (const d of [out, deploy]) {
  fs.rmSync(d, { recursive: true, force: true });
  fs.mkdirSync(d, { recursive: true });
}

// 1. The app bundle: the extension's own core modules (src/core) plus the website code.
esbuild.buildSync({
  entryPoints: [path.join(web, 'src', 'main.ts')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020'],
  outfile: path.join(out, 'app.js'),
  loader: { '.iso8583': 'text' },
  define: { __VERSION__: JSON.stringify(pkg.version) },
  legalComments: 'none',
  logLevel: 'warning'
});

// 2. One stylesheet: the palette, then the site styles.
fs.writeFileSync(path.join(out, 'app.css'), themeCss() + '\n' + fs.readFileSync(path.join(web, 'src', 'site.css'), 'utf8'));

// 3. Page and static files. Asset URLs carry the version so a new release is picked up straight away.
const stamp = pkg.version;
const html = fs.readFileSync(path.join(web, 'index.html'), 'utf8').replace('href="app.css"', `href="app.css?v=${stamp}"`).replace('src="app.js"', `src="app.js?v=${stamp}"`);
fs.writeFileSync(path.join(out, 'index.html'), html);
fs.copyFileSync(path.join(web, 'favicon.svg'), path.join(out, 'favicon.svg'));
fs.writeFileSync(path.join(out, 'robots.txt'), 'User-agent: *\nAllow: /\n');

// 4. Security headers. Scripts and styles may come only from the site itself, and the page can contact nothing.
const SECURITY = {
  'Content-Security-Policy': ["default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:", "font-src 'self'", "connect-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'", "object-src 'none'"].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin'
};
fs.writeFileSync(path.join(deploy, 'headers.json'), JSON.stringify(SECURITY, null, 2));
// Cloudflare Pages, Cloudflare Workers static assets and Netlify read this file from the uploaded folder.
fs.writeFileSync(path.join(out, '_headers'), ['# Security headers for Cloudflare Pages, Cloudflare Workers static assets and Netlify.', '/*', ...Object.entries(SECURITY).map(([k, v]) => `  ${k}: ${v}`), ''].join('\n'));

// 5. Server configuration.
const nginxHeaders = (indent) => Object.entries(SECURITY).map(([k, v]) => `${indent}add_header ${k} "${v}" always;`).join('\n');
const nginx = `# ISO 8583 Lens: nginx server block for the static site.
# Put it in /etc/nginx/conf.d/iso8583-lens.conf, change server_name and root, then:
#   sudo nginx -t && sudo systemctl reload nginx
# HTTPS: use certbot (sudo certbot --nginx -d your.domain) or a load balancer / CDN in front.
# See DEPLOY.md in the same folder for the full steps.

server {
    listen 80;
    listen [::]:80;
    server_name _;                      # change to your domain
    root /var/www/iso8583-lens;         # the contents of the dist-web folder go here
    index index.html;

    server_tokens off;
    charset utf-8;

${nginxHeaders('    ')}

    gzip on;
    gzip_types text/css text/javascript application/javascript image/svg+xml text/plain;
    gzip_min_length 512;

    # Never let a browser cache the page itself, so a new version shows up straight away.
    location = /index.html {
        add_header Cache-Control "no-cache" always;
${nginxHeaders('        ')}
    }

    # Scripts and styles are requested with ?v=<version>, so they can be cached for a long time.
    location ~* \\.(js|css|svg)$ {
        add_header Cache-Control "public, max-age=31536000, immutable" always;
${nginxHeaders('        ')}
    }

    # One page (routes live after # in the URL), so anything else is a 404.
    location / {
        try_files $uri $uri/ =404;
    }

    # Never serve dotfiles.
    location ~ /\\. { deny all; }
}
`;
fs.writeFileSync(path.join(deploy, 'nginx.conf'), nginx);
fs.writeFileSync(path.join(deploy, 'nginx.container.conf'), nginx.replace('root /var/www/iso8583-lens;         # the contents of the dist-web folder go here', 'root /usr/share/nginx/html;').replace('listen 80;', 'listen 8080;').replace('listen [::]:80;', 'listen [::]:8080;'));
fs.writeFileSync(
  path.join(deploy, 'apache.conf'),
  `# ISO 8583 Lens: Apache snippet (needs mod_headers and mod_deflate; enable with: a2enmod headers deflate).
# Put it in the <VirtualHost> for the site, or in a .htaccess file inside the site folder.
${Object.entries(SECURITY).map(([k, v]) => `Header always set ${k} "${v}"`).join('\n')}
<FilesMatch "\\.(js|css|svg)$">
    Header set Cache-Control "public, max-age=31536000, immutable"
</FilesMatch>
<Files "index.html">
    Header set Cache-Control "no-cache"
</Files>
<IfModule mod_deflate.c>
    AddOutputFilterByType DEFLATE text/css application/javascript image/svg+xml text/plain
</IfModule>
Options -Indexes
`
);
fs.writeFileSync(
  path.join(deploy, 'Dockerfile'),
  `# Optional: run the site in a container (nginx).
# 1. Make a folder with: this Dockerfile, nginx.container.conf, and the site files (dist-web) in a subfolder called site.
# 2. From that folder:
#      docker build -t iso8583-lens .
#      docker run -d -p 80:8080 --restart unless-stopped iso8583-lens
FROM nginxinc/nginx-unprivileged:1.27-alpine
COPY nginx.container.conf /etc/nginx/conf.d/default.conf
COPY site/ /usr/share/nginx/html/
EXPOSE 8080
`
);
fs.copyFileSync(path.join(web, 'DEPLOY.md'), path.join(deploy, 'DEPLOY.md'));

const size = (f) => (fs.statSync(path.join(out, f)).size / 1024).toFixed(1) + ' KB';
console.log(`Built dist-web/ (the site) and dist-web-deploy/ (server config) for version ${pkg.version}`);
for (const f of ['index.html', 'app.js', 'app.css']) console.log(`  ${f.padEnd(12)} ${size(f)}`);
