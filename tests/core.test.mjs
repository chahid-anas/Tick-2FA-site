import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { decode, encode } from "../public/js/base32.js";
import { importKey, totp, hotp, counterFor, secondsLeft, groupCode } from "../public/js/totp.js";
import { parseOtpauth, parseAny, parseMigration, makeAccount } from "../public/js/otpauth.js";
import { createSession, seal, open } from "../public/js/vault.js";

const enc = (s) => new TextEncoder().encode(s);

// RFC 6238 Appendix B (8 digits)
const RFC = [
  [59, "94287082", "46119246", "90693936"],
  [1111111109, "07081804", "68084774", "25091201"],
  [1111111111, "14050471", "67062674", "99943326"],
  [1234567890, "89005924", "91819424", "93441116"],
  [2000000000, "69279037", "90698825", "38618901"],
  [20000000000, "65353130", "77737706", "47863826"],
];

test("RFC 6238 test vectors (SHA1, SHA256, SHA512)", async () => {
  const keys = {
    SHA1: await importKey(enc("12345678901234567890"), "SHA1"),
    SHA256: await importKey(enc("12345678901234567890123456789012"), "SHA256"),
    SHA512: await importKey(enc("1234567890123456789012345678901234567890123456789012345678901234"), "SHA512"),
  };
  for (const [t, s1, s256, s512] of RFC) {
    assert.equal(await totp(keys.SHA1, t * 1000, { digits: 8 }), s1, "SHA1 @" + t);
    assert.equal(await totp(keys.SHA256, t * 1000, { digits: 8 }), s256, "SHA256 @" + t);
    assert.equal(await totp(keys.SHA512, t * 1000, { digits: 8 }), s512, "SHA512 @" + t);
  }
});

test("RFC 4226 HOTP vectors", async () => {
  const key = await importKey(enc("12345678901234567890"), "SHA1");
  const expected = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
  for (let i = 0; i < expected.length; i++) assert.equal(await hotp(key, i, 6), expected[i]);
});

test("agrees with an independent Python implementation on random inputs", async () => {
  const py = `
import hmac, hashlib, struct, sys, json
cases = json.loads(sys.stdin.read())
out = []
for c in cases:
    key = bytes.fromhex(c["key"]); algo = c["algo"]; t = c["t"]; period = c["period"]; digits = c["digits"]
    counter = t // period
    mac = hmac.new(key, struct.pack(">Q", counter), getattr(hashlib, algo.lower())).digest()
    off = mac[-1] & 15
    code = (struct.unpack(">I", mac[off:off+4])[0] & 0x7fffffff) % (10 ** digits)
    out.append(str(code).zfill(digits))
print(json.dumps(out))
`;
  const algos = ["SHA1", "SHA256", "SHA512"];
  const cases = [];
  for (let i = 0; i < 60; i++) {
    const key = crypto.getRandomValues(new Uint8Array(10 + (i % 40)));
    cases.push({
      key: Buffer.from(key).toString("hex"),
      algo: algos[i % 3],
      t: Math.floor(Math.random() * 4e9),
      period: [30, 60, 15][i % 3],
      digits: [6, 7, 8][i % 3],
    });
  }
  const expected = JSON.parse(execFileSync("python3", ["-I", "-c", py], { input: JSON.stringify(cases) }).toString());
  for (let i = 0; i < cases.length; i++) {
    const c = cases[i];
    const key = await importKey(Uint8Array.from(Buffer.from(c.key, "hex")), c.algo);
    assert.equal(await totp(key, c.t * 1000, { period: c.period, digits: c.digits }), expected[i], JSON.stringify(c));
  }
});

test("base32 round trip and tolerant input", () => {
  assert.equal(encode(enc("12345678901234567890")), "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  // lower case, spaces, dashes and "=" padding are all ignored
  assert.deepEqual([...decode("gezd gnbv-gy3t qojq GEZDGNBVGY3TQOJQ====")], [...enc("12345678901234567890")]);
  for (let n = 1; n < 40; n++) {
    const bytes = crypto.getRandomValues(new Uint8Array(n));
    assert.deepEqual([...decode(encode(bytes))], [...bytes]);
  }
  assert.throws(() => decode("HELLO1"), /A to Z/);
  assert.throws(() => decode(""), /A to Z/);
});

test("time helpers", () => {
  assert.equal(counterFor(59_000, 30), 1);
  assert.equal(counterFor(60_000, 30), 2);
  assert.equal(secondsLeft(60_000, 30), 30);
  assert.equal(secondsLeft(89_999, 30), 1);
  assert.equal(groupCode("123456"), "123 456");
  assert.equal(groupCode("12345678"), "1234 5678");
});

test("otpauth URI parsing", () => {
  const a = parseOtpauth("otpauth://totp/GitHub:alice%40example.com?secret=jbsw y3dp-ehpk3pxp&issuer=GitHub&algorithm=SHA256&digits=8&period=60");
  assert.equal(a.issuer, "GitHub");
  assert.equal(a.label, "alice@example.com");
  assert.equal(a.secret, "JBSWY3DPEHPK3PXP");
  assert.equal(a.algorithm, "SHA256");
  assert.equal(a.digits, 8);
  assert.equal(a.period, 60);
  const b = parseOtpauth("otpauth://totp/Example:bob?secret=JBSWY3DPEHPK3PXP");
  assert.equal(b.issuer, "Example");
  assert.equal(b.label, "bob");
  assert.equal(b.algorithm, "SHA1");
  assert.equal(b.digits, 6);
  assert.equal(b.period, 30);
  assert.throws(() => parseOtpauth("otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=1"), /HOTP/);
  assert.throws(() => parseOtpauth("otpauth://totp/x"), /setup key/);
  assert.throws(() => parseOtpauth("otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=12"), /Digits/);
  assert.throws(() => parseOtpauth("otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&algorithm=MD5"), /algorithm/);
  assert.throws(() => parseAny("https://example.com"), /not an authenticator/);
  assert.throws(() => makeAccount({ secret: "SHORT" }), /too short/);
});

function varint(n) {
  const out = [];
  while (n > 127) {
    out.push((n % 128) | 0x80);
    n = Math.floor(n / 128);
  }
  out.push(n);
  return out;
}
function field(num, wire, payload) {
  return wire === 0 ? [...varint(num * 8), ...varint(payload)] : [...varint(num * 8 + 2), ...varint(payload.length), ...payload];
}

test("Google Authenticator export (migration) parsing", () => {
  const otp = (secret, name, issuer, algorithm, digits, type) =>
    field(1, 2, [
      ...field(1, 2, [...secret]),
      ...field(2, 2, [...enc(name)]),
      ...field(3, 2, [...enc(issuer)]),
      ...field(4, 0, algorithm),
      ...field(5, 0, digits),
      ...field(6, 0, type),
    ]);
  const payload = [
    ...otp(enc("12345678901234567890"), "Example:alice@example.com", "Example", 1, 1, 2),
    ...otp(enc("abcdefghijklmnopqrst"), "hotp-account", "Old", 1, 1, 1),
    ...otp(enc("0123456789abcdefghij"), "bob", "Other", 2, 2, 2),
    ...field(2, 0, 1),
  ];
  const uri = "otpauth-migration://offline?data=" + encodeURIComponent(btoa(String.fromCharCode(...payload)));
  const { accounts, skipped } = parseMigration(uri);
  assert.equal(skipped, 1);
  assert.equal(accounts.length, 2);
  assert.equal(accounts[0].issuer, "Example");
  assert.equal(accounts[0].label, "alice@example.com");
  assert.equal(accounts[0].secret, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.equal(accounts[1].algorithm, "SHA256");
  assert.equal(accounts[1].digits, 8);
  assert.throws(() => parseMigration("otpauth-migration://offline?data=%%%"), /damaged|valid/);
});

test("vault: round trip, wrong passphrase, tampering, bad settings", async () => {
  const accounts = [makeAccount({ issuer: "A", label: "x", secret: "JBSWY3DPEHPK3PXP" })];
  const session = await createSession("correct horse battery");
  const env1 = await seal(accounts, session);
  const env2 = await seal(accounts, session);
  assert.notEqual(env1.cipher.iv, env2.cipher.iv, "fresh IV for each save");
  assert.ok(!JSON.stringify(env1).includes("JBSWY3DPEHPK3PXP"), "secret is not in plaintext");
  assert.ok(!JSON.stringify(env1).includes("issuer"));

  const opened = await open(JSON.parse(JSON.stringify(env1)), "correct horse battery");
  assert.deepEqual(opened.accounts, accounts);
  await assert.rejects(open(env1, "wrong passphrase"), /WRONG_PASSPHRASE/);

  const tampered = JSON.parse(JSON.stringify(env1));
  const raw = Buffer.from(tampered.data, "base64");
  raw[0] ^= 1;
  tampered.data = raw.toString("base64");
  await assert.rejects(open(tampered, "correct horse battery"), /WRONG_PASSPHRASE/);

  const lowIter = JSON.parse(JSON.stringify(env1));
  lowIter.kdf.iterations = 1;
  await assert.rejects(open(lowIter, "x"), /unsafe/);
  await assert.rejects(open({ format: "other" }, "x"), /not a Tick backup/);
});
