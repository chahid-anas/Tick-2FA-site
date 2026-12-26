import { chromium } from "playwright-core";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { startServer } from "./server.mjs";

const QR_PNG = process.env.QR_PNG || "/tmp/qr/example.png";
const QR_Y4M = process.env.QR_Y4M || "/tmp/qr/example.y4m";
const SECRET_BYTES = Buffer.from("12345678901234567890");
const SECRET_B32 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

// Independent oracle: node's own HMAC, not the code under test.
function oracle(ms, { digits = 6, period = 30, algo = "sha1" } = {}) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(Math.floor(ms / 1000 / period)));
  const mac = createHmac(algo, SECRET_BYTES).update(buf).digest();
  const o = mac[mac.length - 1] & 15;
  const n = ((mac[o] & 0x7f) << 24) | (mac[o + 1] << 16) | (mac[o + 2] << 8) | mac[o + 3];
  return String(n % 10 ** digits).padStart(digits, "0");
}
const results = [];
async function step(name, fn) {
  try {
    await fn();
    results.push(["pass", name]);
    console.log("pass  " + name);
  } catch (e) {
    results.push(["FAIL", name, e]);
    console.log("FAIL  " + name + "\n      " + (e.message || e).split("\n")[0]);
  }
}

const server = await startServer();
const base = "http://localhost:" + server.address().port;
const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome",
  args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--use-file-for-fake-video-capture=" + QR_Y4M],
});
const context = await browser.newContext({ acceptDownloads: true, permissions: ["camera", "clipboard-read", "clipboard-write"] });
await context.addInitScript(() => { if (!sessionStorage.getItem("__noagree")) { try { localStorage.setItem("tick.agreed.v1", "1"); } catch {} } });
const page = await context.newPage();
const requests = [];
const problems = [];
page.on("request", (r) => requests.push(r.url()));
page.on("console", (m) => {
  if (["error", "warning"].includes(m.type())) problems.push(m.type() + ": " + m.text());
});
page.on("pageerror", (e) => problems.push("pageerror: " + e.message));

const codeText = async (n = 0) => (await page.locator(".code").nth(n).textContent()).replace(/\s/g, "");
async function expectCode(n, opts) {
  await page.waitForFunction((i) => /^\d/.test(document.querySelectorAll(".code")[i]?.textContent || ""), n);
  const before = Date.now();
  const got = await codeText(n);
  const after = Date.now();
  const ok = [oracle(before, opts), oracle(after, opts)];
  assert.ok(ok.includes(got), `code ${got} not in ${ok}`);
}

await step("home page loads and shows no accounts", async () => {
  await page.goto(base + "/");
  await page.waitForSelector("#empty:not([hidden])");
});

await step("response headers are set", async () => {
  const res = await fetch(base + "/");
  const h = res.headers;
  assert.match(h.get("content-security-policy"), /script-src 'self'/);
  assert.doesNotMatch(h.get("content-security-policy"), /unsafe-inline|unsafe-eval/);
  assert.match(h.get("strict-transport-security"), /includeSubDomains/);
  assert.equal(h.get("x-content-type-options"), "nosniff");
  assert.equal(h.get("referrer-policy"), "no-referrer");
  assert.match(h.get("permissions-policy"), /camera=\(self\)/);
});

await step("typed setup key gives the correct code (6 digits, SHA-1)", async () => {
  await page.click("#add-toggle");
  await page.click("#tab-type");
  await page.fill("#f-secret", SECRET_B32.toLowerCase().replace(/(.{4})/g, "$1 "));
  await page.fill("#f-issuer", "Typed");
  await page.fill("#f-label", "me@example.com");
  await page.click('#type-form button[type="submit"]');
  await page.waitForSelector(".entry");
  await expectCode(0);
});

await step("advanced settings: 8 digits, SHA-256, 60 s", async () => {
  await page.click("#add-toggle");
  await page.click("#tab-type");
  await page.fill("#f-secret", SECRET_B32);
  await page.fill("#f-issuer", "Adv");
  await page.locator("details summary").click();
  await page.selectOption("#f-algo", "SHA256");
  await page.selectOption("#f-digits", "8");
  await page.fill("#f-period", "60");
  await page.click('#type-form button[type="submit"]');
  await page.waitForFunction(() => document.querySelectorAll(".entry").length === 2);
  await expectCode(1, { digits: 8, period: 60, algo: "sha256" });
});

await step("bad setup key shows an error and adds nothing", async () => {
  await page.click("#add-toggle");
  await page.click("#tab-type");
  await page.fill("#f-secret", "not a key!!");
  await page.click('#type-form button[type="submit"]');
  await page.waitForSelector("#add-status.error");
  assert.equal(await page.locator(".entry").count(), 2);
  await page.click("#add-toggle");
});

await step("QR image upload adds the account with the right code", async () => {
  await page.click("#add-toggle");
  await page.click("#tab-upload");
  await page.setInputFiles("#image-file", QR_PNG);
  await page.waitForFunction(() => document.querySelectorAll(".entry").length === 3);
  assert.match(await page.locator(".issuer").nth(2).textContent(), /Example/);
  await expectCode(2);
});

await step("camera scan (fake camera showing the QR) adds an account", async () => {
  await page.click("#add-toggle");
  await page.click("#tab-camera");
  await page.click("#camera-start");
  await page.waitForFunction(() => document.querySelectorAll(".entry").length === 3 || !document.getElementById("add-panel").hidden === false, null, { timeout: 15000 });
  await page.waitForSelector("#add-panel", { state: "hidden", timeout: 15000 });
  assert.match((await page.locator("#status").textContent()) + "", /already|added/i);
});

await step("copy button puts the code on the clipboard", async () => {
  await page.locator(".code").first().click();
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(clip, await codeText(0));
});

await step("two-step remove", async () => {
  await page.locator(".entry").nth(1).getByRole("button", { name: /remove/i }).click();
  assert.equal(await page.locator(".entry").count(), 3 - 0 > 0 ? 3 : 0);
  await page.locator(".entry").nth(1).getByRole("button", { name: /confirm remove/i }).click();
  await page.waitForFunction(() => document.querySelectorAll(".entry").length === 2);
});

await step("save on device: encrypted, no plaintext secret in storage, no cookies", async () => {
  await page.click("#btn-save");
  await page.fill("#pass-1", "correct horse battery");
  await page.fill("#pass-2", "correct horse battery");
  await page.click("#pass-submit");
  await page.waitForSelector("#pass-dialog", { state: "hidden", timeout: 20000 });
  const dump = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  assert.ok(dump.includes("tick-vault"));
  for (const bad of [SECRET_B32, "Typed", "me@example.com", "Example"]) assert.ok(!dump.includes(bad), "plaintext leaked: " + bad);
  assert.equal((await context.cookies()).length, 0);
});

await step("service worker takes control", async () => {
  await page.waitForFunction(() => navigator.serviceWorker.controller || false, null, { timeout: 10000 }).catch(async () => {
    await page.reload();
  });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 10000 });
});

await step("reload shows the locked state; wrong passphrase refused", async () => {
  await page.reload();
  await page.waitForSelector("#unlock-panel:not([hidden])");
  assert.equal(await page.locator(".entry").count(), 0);
  await page.fill("#unlock-pass", "wrong passphrase");
  await page.click("#unlock-submit");
  await page.waitForFunction(() => /not correct/.test(document.getElementById("unlock-error").textContent));
});

await step("right passphrase unlocks and codes are correct", async () => {
  await page.fill("#unlock-pass", "correct horse battery");
  await page.click("#unlock-submit");
  await page.waitForFunction(() => document.querySelectorAll(".entry").length === 2, null, { timeout: 20000 });
  await expectCode(0);
});

await step("works fully offline after the first visit", async () => {
  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector("#unlock-panel:not([hidden])");
  await page.fill("#unlock-pass", "correct horse battery");
  await page.click("#unlock-submit");
  await page.waitForFunction(() => document.querySelectorAll(".entry").length === 2, null, { timeout: 20000 });
  await expectCode(0);
  await page.goto(base + "/how-it-works/");
  assert.match(await page.locator("h1").textContent(), /How Tick works/);
  await context.setOffline(false);
});

await step("backup download and restore", async () => {
  await page.goto(base + "/");
  await page.fill("#unlock-pass", "correct horse battery");
  await page.click("#unlock-submit");
  await page.waitForFunction(() => document.querySelectorAll(".entry").length === 2);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#btn-backup")]);
  const file = await dl.path();
  const text = readFileSync(file, "utf8");
  assert.ok(!text.includes(SECRET_B32));
  // remove everything, then restore
  await page.click("#btn-lock");
  await page.click("#btn-forget");
  await page.click("#btn-forget");
  await page.waitForSelector("#unlock-panel", { state: "hidden" });
  assert.equal(await page.locator(".entry").count(), 0);
  await page.setInputFiles("#restore-file", file);
  await page.fill("#pass-1", "correct horse battery");
  await page.click("#pass-submit");
  await page.waitForFunction(() => document.querySelectorAll(".entry").length === 2, null, { timeout: 20000 });
  await expectCode(0);
});

await step("static pages exist with the required text", async () => {
  for (const p of ["/privacy/", "/terms/", "/disclaimer/", "/about/", "/how-it-works/"]) {
    const r = await page.goto(base + p);
    assert.equal(r.status(), 200, p);
  }
  const html = await (await fetch(base + "/")).text();
  assert.ok(html.includes("Need some help or want to share feedback? We&#39;d love") || html.includes("Need some help or want to share feedback? We'd love to hear from you!"));
  assert.ok(html.includes("faucet_shy458@simplelogin.com"));
  assert.ok(html.includes("Just a quick heads-up: We provide this tool for free &quot;as is&quot;"));
  const nf = await page.goto(base + "/nope");
  assert.equal(nf.status(), 404);
});

await step("GitHub and Ko-fi footer links follow config.js", async () => {
  await page.goto(base + "/");
  const cfg = readFileSync(new URL("../public/js/config.js", import.meta.url), "utf8");
  for (const [name, key] of [["github", "githubUrl"], ["kofi", "kofiUrl"]]) {
    const set = new RegExp(key + ': "https://').test(cfg);
    assert.equal(await page.locator(`[data-link="${name}"]`).isVisible(), set);
    if (set) {
      const a = page.locator(`[data-link="${name}"] a`);
      assert.equal(await a.getAttribute("target"), "_blank");
      assert.match(await a.getAttribute("rel"), /noopener/);
    }
  }
});

await step("disclaimer pop-up: shown to new visitors, needs Agree, then remembered", async () => {
  const ctx2 = await browser.newContext();
  const p2 = await ctx2.newPage();
  await p2.goto(base + "/");
  await p2.waitForSelector("#agree-dialog[open]");
  assert.match(await p2.locator("#agree-dialog").textContent(), /Just a quick heads-up: We provide this tool for free "as is"/);
  await p2.keyboard.press("Escape");
  assert.equal(await p2.locator("#agree-dialog").evaluate((d) => d.open), true, "Escape must not dismiss it");
  await p2.click("#agree-btn");
  assert.equal(await p2.locator("#agree-dialog").evaluate((d) => d.open), false);
  await p2.reload();
  await p2.waitForSelector(".site-footer");
  assert.equal(await p2.locator("#agree-dialog").evaluate((d) => d.open), false);
  const foot = await p2.locator(".site-footer").textContent();
  assert.ok(!foot.includes("Just a quick heads-up"), "disclaimer must not be in the footer");
  assert.ok(foot.includes("faucet_shy458@simplelogin.com"));
  await p2.goto(base + "/disclaimer/");
  assert.match(await p2.locator("main").textContent(), /Just a quick heads-up/);
  await ctx2.close();
});

await step("SEO: canonical, description, JSON-LD, robots.txt, sitemap.xml", async () => {
  for (const path of ["/", "/how-it-works/", "/privacy/", "/terms/", "/about/", "/disclaimer/"]) {
    const html = await (await fetch(base + path)).text();
    assert.match(html, /<title>[^<]{10,}<\/title>/, path);
    assert.match(html, /<meta name="description" content="[^"]{50,}/, path);
    assert.match(html, /<link rel="canonical" href="https:\/\/[^"]+\/(?:[^"]*)">/, path);
    assert.equal((html.match(/<h1[ >]/g) || []).length, 1, path + " should have one h1");
  }
  const home = await (await fetch(base + "/")).text();
  const ld = JSON.parse(home.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)[1]);
  assert.equal(ld["@type"], "WebApplication");
  const robots = await fetch(base + "/robots.txt");
  assert.equal(robots.status, 200);
  const rt = await robots.text();
  assert.doesNotMatch(rt, /Disallow:\s*\//);
  assert.match(rt, /Sitemap: https:\/\//);
  const sm = await fetch(base + "/sitemap.xml");
  assert.equal(sm.status, 200);
  assert.match(sm.headers.get("content-type"), /xml/);
  assert.match(await sm.text(), /<urlset[\s\S]*<loc>https:\/\/[^<]+\/<\/loc>/);
  assert.doesNotMatch(await (await fetch(base + "/privacy/")).text(), /legal advice/i);
});

await step("no request left this origin, no console problems", async () => {
  const foreign = requests.filter((u) => !u.startsWith(base) && !u.startsWith("blob:") && !u.startsWith("data:"));
  assert.deepEqual(foreign, []);
  const real = problems.filter((p) => !/Failed to load resource.*(404|503)|net::ERR_INTERNET_DISCONNECTED/.test(p));
  assert.deepEqual(real, []);
});

await browser.close();
server.close();
const failed = results.filter((r) => r[0] === "FAIL");
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
