# Tick: 2FA code generator that runs in the browser

Static site plus a tiny Cloudflare Worker that adds security headers. Codes are made in the page with the Web Crypto API (RFC 6238 TOTP). No accounts, no database, no cookies, no analytics, no external requests.

"Tick" is a placeholder name. To rename it, search for "Tick" in `public/` (the HTML pages and `manifest.webmanifest`) and in `wrangler.jsonc`.

## Before you deploy

1. Set your links in `public/js/config.js`:
   - `githubUrl`: your public repository. The footer link is hidden while empty.
   - `kofiUrl`: your Ko-fi page. Hidden while empty.
2. Change `name` in `wrangler.jsonc` (it becomes the `*.workers.dev` address). No account IDs are stored in this repo.
3. Read the Privacy, Terms and About pages and adjust them to your situation. Their text lives in `tools/build-pages.mjs`. After editing it, run `npm run build` to regenerate `public/`. If the site gets its own domain, change `SITE_URL` there too (it feeds canonical tags, `sitemap.xml` and `robots.txt`).

## Run and test locally

```sh
npm install
npm test                      # unit tests: RFC 6238 / RFC 4226 vectors, parsing, encrypted storage
sh tests/make-fixtures.sh     # needs python3 + qrcode, and ffmpeg
npm run test:e2e              # browser tests with system Chrome (fake camera, offline, locked storage)
npm run dev                   # wrangler dev, real Worker
```

`tests/server.mjs` serves `public/` through the real `worker.js`, so the test server sends the same headers as production.

## Deploy (only when you decide to)

```sh
npx wrangler login
npm run deploy
```

`run_worker_first` is set so the security headers apply to static files too. Keep it.

## Security headers

`worker.js` sends a strict Content-Security-Policy (no inline scripts or styles, no third-party hosts), HSTS with `includeSubDomains`, `nosniff`, `no-referrer`, frame blocking, and a Permissions-Policy that allows the camera for this site only. TLS versions and cipher suites are controlled by Cloudflare for your zone, not by this code. To require TLS 1.2 or newer, use a custom domain and set the minimum TLS version in the Cloudflare dashboard.

## Third-party code

- jsQR 1.4.0 (Apache-2.0), `public/vendor/`
- Bricolage Grotesque and Martian Mono (SIL OFL 1.1), `public/fonts/`
