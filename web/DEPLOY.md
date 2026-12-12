# Deploying the ISO 8583 Lens website

The website is a set of static files. There is no server code, database or API: everything runs in the visitor's browser. Any static host works.

`npm run build:web` writes two folders:

| Folder | What it is | Where it goes |
|---|---|---|
| `dist-web/` | The site: `index.html`, `app.js`, `app.css`, `favicon.svg`, `robots.txt`, `_headers` | The host's site or root folder |
| `dist-web-deploy/` | This guide, `nginx.conf`, `apache.conf`, `Dockerfile`, `nginx.container.conf`, `headers.json` | Server configuration only. Do not upload it as part of the site. |

## Cloudflare Pages (drag and drop)

1. Unzip the download, or run `npm run build:web`.
2. Sign in at https://dash.cloudflare.com and open **Workers & Pages**.
3. Choose **Create application** → **Get started** → **Drag and drop your files**.
4. Enter a project name, for example `iso8583-lens`.
5. Drag the **`dist-web`** folder in (not the zip, and not `dist-web-deploy`), then choose **Deploy site**.
6. The site is served at `https://<project-name>.pages.dev`.

The `_headers` file in `dist-web` is read by Cloudflare and applies the security headers to every response.

To update: open the project, choose **Create a new deployment**, and upload the new `dist-web` folder.

From the command line instead:

```sh
npx wrangler login
npx wrangler pages deploy dist-web --project-name iso8583-lens
```

Custom domain: open the project, then **Custom domains** → **Set up a custom domain**. Cloudflare provides HTTPS.

A project created with drag and drop or the command line cannot be switched to automatic deploys from GitHub later. Create a new project if you want that.

## Netlify

Drag the **`dist-web`** folder onto https://app.netlify.com/drop. Netlify also reads the `_headers` file.

## nginx on a server (for example EC2)

1. Install nginx (`sudo dnf install -y nginx` on Amazon Linux, `sudo apt install -y nginx` on Ubuntu) and open TCP port 80 (and 443 for HTTPS) in the security group.
2. Copy the files to the server and put them in place:

   ```sh
   sudo mkdir -p /var/www/iso8583-lens
   sudo cp -r dist-web/. /var/www/iso8583-lens/
   sudo cp dist-web-deploy/nginx.conf /etc/nginx/conf.d/iso8583-lens.conf
   sudo chmod -R a+rX /var/www/iso8583-lens
   ```

   If SELinux is enforcing, run `sudo chcon -R -t httpd_sys_content_t /var/www/iso8583-lens`. If you still see the nginx welcome page, remove the default server block.
3. Set `server_name` to your domain in the config, then:

   ```sh
   sudo nginx -t && sudo systemctl reload nginx
   ```

4. HTTPS: `sudo certbot --nginx -d your.domain`, or put a load balancer or CDN with a certificate in front. The site also works over plain HTTP, but the clipboard button then uses an older fallback.

To update, replace the files in `/var/www/iso8583-lens/`. No restart is needed: `index.html` is never cached and the scripts carry the version in their URL.

## Docker

Make a folder with `Dockerfile`, `nginx.container.conf` and the contents of `dist-web` in a subfolder named `site`. Then:

```sh
docker build -t iso8583-lens .
docker run -d -p 80:8080 --restart unless-stopped --name iso8583-lens iso8583-lens
```

## Apache

Copy `dist-web` into the document root and add `apache.conf` to the `<VirtualHost>` (or save it as `.htaccess` in the document root). Enable the modules with `sudo a2enmod headers deflate`.

## Privacy and security notes

- The site makes no requests to other servers and collects no data. Nothing a visitor types or pastes leaves their browser. It keeps nothing in storage except the light or dark theme choice.
- The Content-Security-Policy allows scripts and styles only from the site itself. Keep it if you change the configuration.
- Use test data only. The site tells visitors not to paste real card numbers.
