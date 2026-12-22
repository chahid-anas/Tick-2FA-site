# Tick: 2FA code generator that runs in the browser

Static site plus a tiny Cloudflare Worker that adds security headers. Codes are made in the page with the Web Crypto API (RFC 6238 TOTP). No accounts, no database, no cookies, no analytics, no external requests.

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

`worker.js` sends a strict Content-Security-Policy (no inline scripts or styles, no third-party hosts), HSTS with `includeSubDomains`, `nosniff`, `no-referrer`, frame blocking, and a Permissions-Policy that allows the camera for this site only. TLS versions and cipher suites are controlled by Cloudflare not by this code. 

## Third-party code

- jsQR 1.4.0 (Apache-2.0), `public/vendor/`
- Bricolage Grotesque and Martian Mono (SIL OFL 1.1), `public/fonts/`
