// Generates the static pages in public/. Run with: npm run build
import { createHmac } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { fileURLToPath } from "node:url";
import { encode } from "../public/js/base32.js";
import { importKey, totp } from "../public/js/totp.js";
globalThis.crypto ??= webcrypto;

const OUT = fileURLToPath(new URL("../public", import.meta.url));
// Change this if the site gets its own domain, then run: npm run build
const SITE_URL = "https://tick-2fa.sublimodev.workers.dev";
const NAME = "Tick";
const EMAIL = "faucet_shy458@simplelogin.com";

// ---------- worked example, computed, not remembered ----------
const secretText = "12345678901234567890";
const secretBytes = new TextEncoder().encode(secretText);
const secretB32 = encode(secretBytes);
const T = 59;
const counter = Math.floor(T / 30);
const cbuf = Buffer.alloc(8);
cbuf.writeBigUInt64BE(BigInt(counter));
const mac = createHmac("sha1", secretBytes).update(cbuf).digest();
const offset = mac[19] & 0x0f;
const four = mac.subarray(offset, offset + 4);
const bin = (((four[0] & 0x7f) << 24) | (four[1] << 16) | (four[2] << 8) | four[3]) >>> 0;
const code8 = String(bin % 1e8).padStart(8, "0");
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const viaModule = await totp(await importKey(secretBytes, "SHA1"), T * 1000, { digits: 8 });
if (viaModule !== code8) throw new Error("worked example disagrees with the module: " + viaModule + " vs " + code8);
if (code8 !== "94287082") throw new Error("RFC 6238 vector mismatch: " + code8);
const mask = (four[0] & 0x7f).toString(16).padStart(2, "0");

// ---------- shared pieces ----------
const DISCLAIMER =
  "Just a quick heads-up: We provide this tool for free \"as is\" to help you manage your 2FA codes. While we have engineered it to be as safe, private, and reliable as possible, you are ultimately responsible for keeping your backup codes and secret setup keys safe. We cannot be held responsible if you lose access to your accounts. Please always keep a secure, offline backup of your original setup keys!";
const CONTACT_1 = "Need some help or want to share feedback? We'd love to hear from you!";
const CONTACT_2a = "Since this is a free, privacy-focused tool, we don't have a massive support team, but you can reach out to us anytime at ";

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function header(current) {
  const link = (href, text, key) =>
    `<li><a href="${href}"${current === key ? ' aria-current="page"' : ""}>${text}</a></li>`;
  return `<header class="site-header"><div class="wrap">
<a class="logo" href="/"><span class="logo-mark" aria-hidden="true"></span>${NAME}</a>
<nav aria-label="Main"><ul>
${link("/how-it-works/", "How it works", "how")}
${link("/privacy/", "Privacy", "privacy")}
${link("/about/", "About", "about")}
</ul></nav></div></header>`;
}

const footer = `<footer class="site-footer"><div class="wrap">
<ul class="foot-links">
<li><a href="/how-it-works/">How it works</a></li>
<li><a href="/privacy/">Privacy</a></li>
<li><a href="/terms/">Terms</a></li>
<li><a href="/disclaimer/">Disclaimer</a></li>
<li><a href="/about/">About</a></li>
<li data-link="github" hidden><a href="#" target="_blank" rel="noopener noreferrer">Source code</a></li>
<li data-link="kofi" hidden><a href="#" target="_blank" rel="noopener noreferrer">Ko-fi</a></li>
</ul>
<p class="foot-contact">${esc(CONTACT_1)} ${esc(CONTACT_2a)}<a href="mailto:${EMAIL}">${EMAIL}</a></p>
</div></footer>`;

const agreeDialog = `<dialog id="agree-dialog" aria-labelledby="agree-title">
<h2 id="agree-title">Before you start</h2>
<p>${esc(DISCLAIMER)}</p>
<p class="hint">More detail is in the <a href="/terms/">terms and conditions</a> and the <a href="/privacy/">privacy notice</a>.</p>
<div class="row mt1"><button id="agree-btn" class="primary" type="button">I agree</button></div>
</dialog>`;

const pages = []; // for the sitemap

function page({ path, title, description, current, body, jsonld = null, scripts = "" }) {
  const url = SITE_URL + path;
  pages.push(url);
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#e9eff2" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0c1822" media="(prefers-color-scheme: dark)">
<meta name="referrer" content="no-referrer">
<link rel="canonical" href="${url}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${NAME}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${url}">
<meta name="twitter:card" content="summary">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/icons/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/icons/icon-180.png">
<link rel="preload" href="/fonts/bricolage-grotesque-latin-wdth.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/css/style.css">
${jsonld ? `<script type="application/ld+json">${JSON.stringify(jsonld)}</script>` : ""}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
${header(current)}
<main id="main"><div class="wrap${current === "home" ? "" : " prose"}">
${body}
</div></main>
${footer}
${current === "disclaimer" ? "" : agreeDialog}
<script type="module" src="/js/site.js"></script>
${scripts}
</body>
</html>
`;
  const dir = path === "/" ? OUT : `${OUT}${path}`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/index.html`, html);
}

// ---------- home ----------
page({
  path: "/",
  title: `Online TOTP authenticator: 2FA codes in your browser, works offline | ${NAME}`,
  description: "Free 2FA code generator in your browser. Scan or upload a QR code, or type a setup key. Codes are made on your device (RFC 6238) and work offline.",
  jsonld: {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: NAME,
    url: SITE_URL + "/",
    description: "A browser-based authenticator that generates time-based one-time passwords (TOTP, RFC 6238) on your own device. It reads QR codes from the camera or an image, or a typed setup key, and works offline after the first visit.",
    applicationCategory: "SecurityApplication",
    operatingSystem: "Any (modern web browser)",
    browserRequirements: "Requires JavaScript and the Web Crypto API",
    inLanguage: "en",
    isAccessibleForFree: true,
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    featureList: ["Scan a QR code with the camera", "Upload a QR code image", "Type a setup key", "Codes calculated locally with Web Crypto", "Works offline after the first visit", "Optional encrypted storage on your device", "Encrypted backup file"],
  },
  current: "home",
  scripts: '<script type="module" src="/js/app.js"></script>',
  body: `
<h1>Two-factor codes, made on your device</h1>
<p class="lede">Add an account by scanning its QR code, uploading an image of it, or typing its setup key. The codes are worked out inside this page, so nothing about your accounts is sent to a server. After the first visit it also opens without a connection.</p>

<div id="unsupported" class="note" hidden>
<p><strong>This browser cannot run the code generator.</strong></p>
<p>It needs a current browser and a secure (https) connection to use the Web Crypto API. Try an up-to-date version of Firefox, Chrome, Safari or Edge.</p>
</div>

<div id="main-app">
<section id="unlock-panel" class="panel" aria-labelledby="unlock-h" hidden>
<h2 id="unlock-h">Unlock your saved accounts</h2>
<p>Your accounts are saved on this device and encrypted. Enter your passphrase to see the codes.</p>
<form id="unlock-form" autocomplete="off">
<label for="unlock-pass">Passphrase</label>
<input id="unlock-pass" type="password" autocomplete="current-password">
<p id="unlock-error" class="status error" role="alert"></p>
<div class="row"><button id="unlock-submit" class="primary" type="submit">Unlock</button></div>
</form>
</section>

<section class="panel" aria-labelledby="accounts-h">
<div class="section-head">
<h2 id="accounts-h">Your accounts</h2>
<button id="add-toggle" class="primary" type="button" aria-expanded="false" aria-controls="add-panel">Add account</button>
</div>

<div id="add-panel" hidden>
<div class="tabs" role="tablist" aria-label="How to add an account">
<button id="tab-camera" role="tab" type="button" aria-selected="true" aria-controls="pane-camera">Scan with camera</button>
<button id="tab-upload" role="tab" type="button" aria-selected="false" aria-controls="pane-upload" tabindex="-1">Upload QR image</button>
<button id="tab-type" role="tab" type="button" aria-selected="false" aria-controls="pane-type" tabindex="-1">Type the setup key</button>
</div>

<div id="pane-camera" role="tabpanel" aria-labelledby="tab-camera">
<p>The camera stays on this device. Frames are read here and thrown away.</p>
<div class="row"><button id="camera-start" type="button">Start camera</button><button id="camera-stop" type="button" hidden>Stop camera</button></div>
<div id="video-box" class="video-box" hidden><video id="video" playsinline muted></video></div>
</div>

<div id="pane-upload" role="tabpanel" aria-labelledby="tab-upload" hidden>
<div id="dropzone" class="dropzone">
<p>Drop an image of the QR code here, paste a screenshot, or choose a file.</p>
<button id="image-pick" type="button" class="mt05">Choose image</button>
<input id="image-file" type="file" accept="image/*" class="vh" tabindex="-1" aria-hidden="true">
</div>
</div>

<div id="pane-type" role="tabpanel" aria-labelledby="tab-type" hidden>
<form id="type-form" autocomplete="off" novalidate>
<label for="f-secret">Setup key</label>
<input id="f-secret" type="text" spellcheck="false" autocapitalize="characters" autocomplete="off" aria-describedby="f-secret-hint">
<p id="f-secret-hint" class="hint">The letters and numbers shown next to the QR code. Spaces are fine. You can also paste a full otpauth link.</p>
<div class="grid2">
<div><label for="f-issuer">Service</label><input id="f-issuer" type="text" maxlength="80" placeholder="Example: GitHub"></div>
<div><label for="f-label">Account name</label><input id="f-label" type="text" maxlength="120" placeholder="Example: you@mail.com"></div>
</div>
<details>
<summary>Advanced settings</summary>
<p class="hint">Leave these alone unless the service told you otherwise. Most use SHA-1, 6 digits and 30 seconds.</p>
<div class="grid2">
<div><label for="f-algo">Algorithm</label><select id="f-algo"><option value="SHA1">SHA-1</option><option value="SHA256">SHA-256</option><option value="SHA512">SHA-512</option></select></div>
<div><label for="f-digits">Digits</label><select id="f-digits"><option value="6">6</option><option value="7">7</option><option value="8">8</option></select></div>
<div><label for="f-period">Seconds per code</label><input id="f-period" type="number" min="10" max="120" value="30"></div>
</div>
</details>
<div class="row mt1"><button class="primary" type="submit">Add account</button></div>
</form>
</div>
<p id="add-status" class="status" role="status"></p>
</div>

<p id="empty" class="empty">No accounts yet. Choose Add account to start.</p>
<ul id="ledger" class="ledger" hidden></ul>
</section>

<section class="panel" aria-labelledby="storage-h">
<h2 id="storage-h">Keeping your accounts</h2>
<p id="storage-summary"></p>
<div class="row mt1">
<button id="btn-save" type="button">Save on this device</button>
<button id="btn-lock" type="button" hidden>Lock</button>
<button id="btn-backup" type="button">Download backup</button>
<button id="btn-restore" type="button">Restore backup</button>
<button id="btn-forget" class="danger" type="button" hidden>Delete saved data</button>
</div>
<input id="restore-file" type="file" accept=".json,application/json" class="vh" tabindex="-1" aria-hidden="true">
<p class="hint">Saving uses this browser's local storage, not cookies, and it never leaves your device. Clearing your browser data erases it. <a href="/how-it-works/#saving">Read how saving works.</a></p>
</section>
</div>

<p id="status" class="status" role="status" aria-live="polite"></p>

<section class="about-tool" aria-labelledby="about-h">
<h2 id="about-h">A TOTP authenticator that runs in your browser</h2>
<p>${NAME} makes the six-digit codes that services ask for after your password when you turn on two-factor sign-in. These are time-based one-time passwords (TOTP, defined in RFC 6238). Most services that offer an authenticator app give you a QR code or a setup key, and either one works here.</p>
<p>The page calculates each code on your device with the browser's Web Crypto API. There is no account, no server holding your keys and no sync. The <a href="/how-it-works/">worked example</a> shows the whole calculation with the official test values.</p>

<h3>Is it safe to type my setup key into a website?</h3>
<p>Here the key is used inside the page and is never sent anywhere. You can confirm this in your browser's Network tab. The site also tells your browser to refuse scripts, styles and connections from any other address. Still, a website is only as trustworthy as the code it serves right now. For accounts you cannot afford to lose, such as email or banking, a hardware security key or a dedicated app on your own device is the stronger choice.</p>

<h3>Does it work offline?</h3>
<p>Yes. After your first visit your browser keeps the site's files, so the page opens with no connection. Codes only need your device's clock. Your accounts are kept only if you choose to save them, encrypted with your passphrase.</p>

<h3>Which codes does it support?</h3>
<p>Time-based codes with SHA-1, SHA-256 or SHA-512, 6 to 8 digits and a period of 10 to 120 seconds. That covers the standard setup for nearly every authenticator app. You can also import a Google Authenticator export QR code. Counter-based (HOTP) accounts and services with their own formats are not supported.</p>

<h3>Can I use it in place of an authenticator app?</h3>
<p>For time-based codes, yes. The difference is that nothing syncs between your devices, so keep a backup file and your original setup keys somewhere safe. <a href="/privacy/">The privacy notice</a> lists exactly what is stored and where.</p>
</section>

<dialog id="pass-dialog" aria-labelledby="pass-title">
<form id="pass-form" autocomplete="off">
<h2 id="pass-title"></h2>
<p id="pass-body"></p>
<label for="pass-1">Passphrase</label>
<input id="pass-1" type="password" autocomplete="off">
<div id="pass-2-wrap"><label for="pass-2">Repeat the passphrase</label><input id="pass-2" type="password" autocomplete="off"></div>
<p id="pass-error" class="status error" role="alert"></p>
<div class="row"><button id="pass-submit" class="primary" type="submit">OK</button><button id="pass-cancel" type="button">Cancel</button></div>
</form>
</dialog>
`,
});

// ---------- how it works ----------
page({
  path: "/how-it-works/",
  title: `How TOTP works: an RFC 6238 worked example | ${NAME}`,
  description: "How a two-factor code is calculated from a secret key and the time, step by step, with the official RFC 6238 test values you can check by hand.",
  current: "how",
  body: `
<h1>How ${NAME} works</h1>
<p>A two-factor code is not random and it is not fetched from anywhere. It is the result of a short calculation that your device and the service both do on their own, using two things they share: a secret key and the time.</p>

<h2>The secret key</h2>
<p>When you turn on two-factor sign-in, the service gives you a secret key, shown as a QR code and as a line of letters and numbers. They are the same thing. The QR code is just the key written in a form a camera can read. Anyone who has this key can make your codes, so treat it like a password.</p>

<h2>The time</h2>
<p>Your device counts how many 30-second steps have passed since 1 January 1970 (UTC). Call that number the counter. Two devices with the right time always get the same counter, so they never need to talk to each other. This is why the code changes every 30 seconds and why a wrong clock gives wrong codes.</p>

<h2>The calculation</h2>
<ol>
<li>Write the counter as an 8-byte number.</li>
<li>Run it through HMAC with the secret key as the key. HMAC is a standard way to mix a message and a key into a fixed-size fingerprint. Most services use SHA-1; some use SHA-256 or SHA-512.</li>
<li>Look at the last half-byte of the result. It tells you where to start reading.</li>
<li>Take 4 bytes from that point, ignore the top bit, and read them as one whole number.</li>
<li>Divide by 1,000,000 and keep the remainder. Pad with zeros to 6 digits. That is your code.</li>
</ol>
<p>This is standard RFC 6238 (TOTP), built on RFC 4226 (HOTP). ${NAME} does step 2 with your browser's own Web Crypto API and does the rest in a few lines of plain JavaScript.</p>

<h2 id="example">A worked example you can check</h2>
<p>These are the official test values from RFC 6238, so you can compare them with the standard. The secret here is the text <code>${secretText}</code>, which is <code>${secretB32}</code> in the letters-and-numbers form. The code has 8 digits in this example, as in the RFC.</p>
<div class="worked"><dl>
<dt>Time</dt><dd>${T} seconds after 1 January 1970</dd>
<dt>Counter</dt><dd>${T} divided by 30, rounded down = <code>${counter}</code></dd>
<dt>Counter as 8 bytes</dt><dd><code>${hex(cbuf)}</code></dd>
<dt>HMAC-SHA-1 of those bytes</dt><dd><code>${hex(mac)}</code></dd>
<dt>Where to start reading</dt><dd>The last byte is <code>${mac[19].toString(16).padStart(2, "0")}</code>, so the last half-byte is <code>${offset}</code>. Start at byte ${offset}.</dd>
<dt>The 4 bytes there</dt><dd><code>${hex(four)}</code>. Dropping the top bit turns the first byte into <code>${mask}</code>, giving <code>${mask}${hex(four.subarray(1))}</code></dd>
<dt>As a whole number</dt><dd>${bin.toLocaleString("en-US")}</dd>
<dt>Keep the last 8 digits</dt><dd><strong class="mono">${code8}</strong></dd>
</dl></div>
<p>${NAME} is tested against these official values and against an independent implementation. The test file is in the source code.</p>

<h2>What happens in your browser</h2>
<ul>
<li><strong>Scanning or uploading a QR code.</strong> The image is drawn to a hidden canvas and read by a QR decoder that ships with this site. The camera picture or file is not uploaded.</li>
<li><strong>Reading the setup link.</strong> A QR code for two-factor sign-in holds a link that starts with <code>otpauth://</code>. It contains the secret, the service name and the settings. ${NAME} reads it in the page.</li>
<li><strong>Making codes.</strong> The secret is loaded into Web Crypto as a key that scripts cannot read back out, and the page asks it for a new code every time the counter changes.</li>
</ul>

<h2 id="saving">Working offline and saving your accounts</h2>
<p>Two separate things make it work without internet:</p>
<ul>
<li><strong>The page itself.</strong> On your first visit, your browser keeps a copy of this site's own files (the code and fonts) using a service worker. Next time the page opens without a connection. Your accounts are not part of that copy.</li>
<li><strong>Your accounts.</strong> By default they exist only while the tab is open. If you choose <em>Save on this device</em>, ${NAME} encrypts them with a passphrase you choose and stores the encrypted result in this browser's local storage. The passphrase turns into an encryption key using PBKDF2 with 600,000 rounds, and the data is sealed with AES-256-GCM. The passphrase is never stored. It is asked for each time you open the page.</li>
</ul>
<p>${NAME} does not use cookies. Cookies are sent to the server with every request, which is the wrong place for a secret. Local storage stays on your device.</p>
<p>The encrypted copy can be lost if you clear your browser data, if the browser decides it needs space, or if you switch browsers or devices. Download a backup file and keep it somewhere safe. You can restore it on any device with the passphrase you chose for it.</p>

<h2>Check it yourself</h2>
<p>Open your browser's developer tools, go to the Network tab, and add an account. You will see no request that carries your key or your codes. You can also turn off your internet connection and reload the page.</p>
<p>The security rules this site sends to your browser forbid it from loading scripts, styles or connections from anywhere else, which is why the fonts and the QR decoder are hosted here too.</p>

<h2>Things to know</h2>
<ul>
<li><strong>Your clock matters.</strong> Codes are right only if your device's time is right. Offline, ${NAME} cannot check this for you. If a code is refused, check that your device is set to update its time automatically.</li>
<li><strong>Some accounts are not supported.</strong> Counter-based (HOTP) accounts and a few services with their own formats cannot be added. Time-based accounts that use SHA-1, SHA-256 or SHA-512 and 6 to 8 digits can.</li>
<li><strong>A passphrase is only as strong as you make it.</strong> A long phrase of several unrelated words is better than a short word with symbols.</li>
<li><strong>The host still sees visits.</strong> The site is served by Cloudflare, which, like any web host, handles connection details such as your IP address when you load the page. See the <a href="/privacy/">privacy notice</a>.</li>
</ul>
`,
});

// ---------- privacy ----------
page({
  path: "/privacy/",
  title: `Privacy notice | ${NAME}`,
  description: `${NAME} has no accounts, cookies or analytics. Your keys and codes stay on your device. Here is exactly what is and is not collected.`,
  current: "privacy",
  body: `
<h1>Privacy notice</h1>
<p>Short version: your setup keys and your codes stay on your device. ${NAME} has no accounts, no database, no analytics and no cookies.</p>

<h2>What stays on your device</h2>
<ul>
<li>Setup keys, service names, account names and the codes made from them.</li>
<li>QR images and camera pictures. They are read in the page and not uploaded.</li>
<li>If you choose to save on this device: an encrypted copy of your accounts in this browser's local storage, and a marker that tells the page a saved copy exists. The passphrase is not stored.</li>
<li>A small marker saying you clicked "I agree" on the disclaimer, so the notice is not shown again.</li>
<li>A copy of the site's own files, kept by your browser so the page works offline.</li>
</ul>

<h2>What we receive</h2>
<p>${NAME} sends nothing from the page to us. Your accounts, keys and codes are never transmitted, and the page has no server to send them to.</p>
<p>When you load the site, your browser makes ordinary requests for the page's files. The site is hosted on Cloudflare, so Cloudflare handles those requests and, like any web host, can see technical details such as your IP address, the time, the address requested and your browser type. We have not turned on any logging or analytics for this site and do not receive or keep that information ourselves. Cloudflare's own handling is described in <a href="https://www.cloudflare.com/privacypolicy/" target="_blank" rel="noopener noreferrer">its privacy policy</a>.</p>

<h2>Cookies and tracking</h2>
<p>None. ${NAME} does not set cookies and has no advertising or tracking tools.</p>

<h2>Email</h2>
<p>If you write to ${EMAIL}, we receive your email address and what you write, and we use it only to reply. Emails are handled through the privacy email service SimpleLogin.</p>

<h2>Links to other sites</h2>
<p>The footer can link to our source code on GitHub and our Ko-fi page. They open in a new tab and are separate services with their own privacy policies. ${NAME} does not pass them any information about you or your accounts. Following one of them tells that service that you visited it.</p>

<h2>Camera</h2>
<p>The camera starts only after you press Start camera, and your browser asks for permission first. It stops when you stop it, when an account is added, or when you leave the tab.</p>

<h2>Deleting your data</h2>
<p>Use <em>Delete saved data</em> on the home page, or clear this site's data in your browser settings. Because we hold nothing on a server, there is nothing for us to delete.</p>

<h2>Changes</h2>
<p>If this notice changes, the new version will be on this page.</p>
`,
});

// ---------- terms ----------
page({
  path: "/terms/",
  title: `Terms and conditions | ${NAME}`,
  description: `The terms for using ${NAME}, a free browser-based 2FA code generator.`,
  current: "terms",
  body: `
<h1>Terms and conditions</h1>
<p>By using ${NAME} you agree to these terms. If you do not agree, please do not use it.</p>

<h2>What ${NAME} is</h2>
<p>${NAME} is a free tool that makes time-based one-time codes (TOTP) from setup keys that you add. It runs in your browser.</p>

<h2>Free and "as is"</h2>
<p>${NAME} is provided free of charge, "as is" and "as available", without warranties of any kind, express or implied, including fitness for a particular purpose and uninterrupted or error-free operation. We work to make it safe, private and reliable, but we cannot promise it will always be available or free of mistakes.</p>

<h2>Your responsibilities</h2>
<ul>
<li>You are responsible for keeping your backup codes and your secret setup keys safe, and for keeping a secure, offline backup of them.</li>
<li>You are responsible for your passphrase. A saved copy cannot be recovered without it, and we cannot reset it.</li>
<li>You are responsible for your device and its clock. Codes are only correct if the time is correct.</li>
<li>Add only accounts that belong to you or that you are allowed to use.</li>
</ul>

<h2>Limit of liability</h2>
<p>To the fullest extent the law allows, we are not liable for any loss or damage that comes from using ${NAME} or from being unable to use it. This includes losing access to your accounts, lost or damaged saved data, wrong codes caused by an incorrect device clock, and loss caused by a stolen or shared device. Nothing in these terms limits any right you have by law that cannot be limited.</p>

<h2>Acceptable use</h2>
<p>Do not use ${NAME} to get into accounts you are not authorised to use, and do not try to disrupt the site or interfere with how it is delivered.</p>

<h2>Third-party services</h2>
<p>Links to GitHub, Ko-fi or other sites lead to services we do not control. Their terms apply there. Support through Ko-fi is voluntary and does not buy extra features or support.</p>

<h2>Source code and ownership</h2>
<p>${NAME}'s name, design and text belong to its owner. The source code is available through the link in the footer, if one is shown. Its license, if any, is stated in the source code repository. The QR decoder (jsQR) and the fonts included with the site keep their own licenses, copies of which are in the site files.</p>

<h2>Changes</h2>
<p>We may change the site or these terms. The current terms are always on this page, and continuing to use ${NAME} after a change means you accept it.</p>

<h2>Contact</h2>
<p>Questions about these terms: <a href="mailto:${EMAIL}">${EMAIL}</a>.</p>
`,
});

// ---------- disclaimer ----------
page({
  path: "/disclaimer/",
  title: `Disclaimer | ${NAME}`,
  description: `Disclaimer for ${NAME}: provided free and as is. You are responsible for your setup keys and backup codes.`,
  current: "disclaimer",
  body: `
<h1>Disclaimer</h1>
<p>${esc(DISCLAIMER)}</p>
<p>The <a href="/terms/">terms and conditions</a> explain this in more detail, and the <a href="/how-it-works/#saving">saving guide</a> explains what happens to your data.</p>
`,
});

// ---------- about ----------
page({
  path: "/about/",
  title: `About us | ${NAME}`,
  description: `Why ${NAME} exists: a free, independent 2FA code generator that keeps your secret keys on your device.`,
  current: "about",
  body: `
<h1>About us</h1>
<p>${NAME} is a free, independent tool for people who want two-factor codes without handing their secret keys to a company or an app that syncs them to a server.</p>

<h2>Why it exists</h2>
<p>Many authenticator apps ask for an account, sync your keys to a cloud, or ship with trackers. For a secret that protects your other accounts, that is a lot of trust to ask for. ${NAME} takes the opposite approach: the page does the calculation on your device, and there is no server that holds your keys because there is nothing for it to hold.</p>

<h2>What we promise</h2>
<ul>
<li>Your keys and codes are never sent from the page.</li>
<li>No cookies, no analytics, no ads.</li>
<li>The source code is open to inspection through the footer link, so you do not have to take our word for any of this.</li>
<li>The site works offline after your first visit.</li>
</ul>

<h2>What we cannot promise</h2>
<p>This is a small project, not a company. There is no support team, no guarantee that it will always be online, and no way for us to recover a lost passphrase or a lost key. Please read the <a href="/disclaimer/">disclaimer</a> and keep your own backups.</p>

<h2>Keeping it going</h2>
<p>${NAME} is free. If you find it useful and want to help with running costs and time, the footer links to our Ko-fi page when one is available. Support is optional and changes nothing about what you get.</p>

<h2>Get in touch</h2>
<p>Found a bug, a service that will not scan, or an idea? Write to <a href="mailto:${EMAIL}">${EMAIL}</a>.</p>
`,
});

// ---------- 404 ----------
{
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Page not found | ${NAME}</title><meta name="robots" content="noindex">
<link rel="icon" href="/icons/icon.svg" type="image/svg+xml"><link rel="stylesheet" href="/css/style.css"></head>
<body>${header("")}<main id="main"><div class="wrap prose"><h1>Page not found</h1><p>That address does not exist. Go back to the <a href="/">code generator</a> or read <a href="/how-it-works/">how it works</a>.</p></div></main>${footer}<script type="module" src="/js/site.js"></script></body></html>
`;
  writeFileSync(`${OUT}/404.html`, html);
}
const today = new Date().toISOString().slice(0, 10);
const urls = pages.map((u) => `  <url>\n    <loc>${u}</loc>\n    <lastmod>${today}</lastmod>\n  </url>`).join("\n");
writeFileSync(`${OUT}/sitemap.xml`, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
writeFileSync(`${OUT}/robots.txt`, `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n`);
console.log("built; example code", code8);
