// Reads the text found inside authenticator QR codes:
//   otpauth://totp/Issuer:account?secret=...&issuer=...      (standard)
//   otpauth-migration://offline?data=...                      (Google Authenticator export)
import { encode, normalizeSecret, isValidBase32 } from "./base32.js";

const ALGORITHMS = ["SHA1", "SHA256", "SHA512"];

function newId() {
  return crypto.randomUUID();
}

/** Validates and normalises one account. Throws an Error with a user-readable message. */
export function makeAccount({ issuer = "", label = "", secret, algorithm = "SHA1", digits = 6, period = 30 }) {
  const normalized = normalizeSecret(secret || "");
  if (!normalized) throw new Error("Enter the setup key.");
  if (!isValidBase32(normalized)) {
    throw new Error("The setup key can only contain the letters A to Z and the digits 2 to 7.");
  }
  if (normalized.length < 8) throw new Error("That setup key is too short to be real.");
  const algo = String(algorithm).toUpperCase().replace("-", "");
  if (!ALGORITHMS.includes(algo)) throw new Error("Unsupported algorithm: " + algorithm + ". Use SHA1, SHA256 or SHA512.");
  const d = Number(digits);
  if (!Number.isInteger(d) || d < 6 || d > 8) throw new Error("Digits must be 6, 7 or 8.");
  const p = Number(period);
  if (!Number.isInteger(p) || p < 10 || p > 120) throw new Error("The period must be between 10 and 120 seconds.");
  return {
    id: newId(),
    issuer: String(issuer).trim().slice(0, 80),
    label: String(label).trim().slice(0, 120),
    secret: normalized,
    algorithm: algo,
    digits: d,
    period: p,
  };
}

export function parseOtpauth(uri) {
  let url;
  try {
    url = new URL(uri.trim());
  } catch {
    throw new Error("That is not a valid otpauth link.");
  }
  if (url.protocol !== "otpauth:") throw new Error("That is not an otpauth link.");
  const type = url.hostname.toLowerCase();
  if (type === "hotp") throw new Error("Counter-based (HOTP) accounts are not supported. Only time-based (TOTP) accounts are.");
  if (type !== "totp") throw new Error("Unknown account type: " + type);

  let path = url.pathname.replace(/^\//, "");
  try {
    path = decodeURIComponent(path);
  } catch {
    /* keep raw path */
  }
  let issuer = url.searchParams.get("issuer") || "";
  let label = path;
  const colon = path.indexOf(":");
  if (colon >= 0) {
    const prefix = path.slice(0, colon).trim();
    label = path.slice(colon + 1).trim();
    if (!issuer) issuer = prefix;
  }
  return makeAccount({
    issuer,
    label,
    secret: url.searchParams.get("secret"),
    algorithm: url.searchParams.get("algorithm") || "SHA1",
    digits: url.searchParams.get("digits") || 6,
    period: url.searchParams.get("period") || 30,
  });
}

// ---- Google Authenticator "export accounts" QR codes (protobuf) -------------

function readVarint(bytes, pos) {
  let result = 0;
  let scale = 1;
  for (let i = 0; i < 10; i++) {
    if (pos >= bytes.length) throw new Error("Corrupt export data.");
    const b = bytes[pos++];
    result += (b & 0x7f) * scale;
    if (!(b & 0x80)) return [result, pos];
    scale *= 128;
  }
  throw new Error("Corrupt export data.");
}

function readFields(bytes) {
  const fields = [];
  let pos = 0;
  while (pos < bytes.length) {
    let tag;
    [tag, pos] = readVarint(bytes, pos);
    const field = Math.floor(tag / 8);
    const wire = tag % 8;
    if (wire === 0) {
      let v;
      [v, pos] = readVarint(bytes, pos);
      fields.push({ field, wire, value: v });
    } else if (wire === 2) {
      let len;
      [len, pos] = readVarint(bytes, pos);
      if (pos + len > bytes.length) throw new Error("Corrupt export data.");
      fields.push({ field, wire, value: bytes.slice(pos, pos + len) });
      pos += len;
    } else if (wire === 1) {
      pos += 8;
    } else if (wire === 5) {
      pos += 4;
    } else {
      throw new Error("Corrupt export data.");
    }
  }
  return fields;
}

const MIGRATION_ALGORITHMS = { 1: "SHA1", 2: "SHA256", 3: "SHA512" };

export function parseMigration(uri) {
  let url;
  try {
    url = new URL(uri.trim());
  } catch {
    throw new Error("That is not a valid export link.");
  }
  const data = url.searchParams.get("data");
  if (!data) throw new Error("That export link has no data.");
  let bytes;
  try {
    const binary = atob(data.replace(/ /g, "+").replace(/-/g, "+").replace(/_/g, "/"));
    bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  } catch {
    throw new Error("That export link is damaged.");
  }
  const decoder = new TextDecoder();
  const accounts = [];
  let skipped = 0;
  for (const entry of readFields(bytes)) {
    if (entry.field !== 1 || entry.wire !== 2) continue;
    const p = { name: "", issuer: "", algorithm: 1, digits: 1, type: 2 };
    for (const f of readFields(entry.value)) {
      if (f.field === 1 && f.wire === 2) p.secret = f.value;
      else if (f.field === 2 && f.wire === 2) p.name = decoder.decode(f.value);
      else if (f.field === 3 && f.wire === 2) p.issuer = decoder.decode(f.value);
      else if (f.field === 4 && f.wire === 0) p.algorithm = f.value;
      else if (f.field === 5 && f.wire === 0) p.digits = f.value;
      else if (f.field === 6 && f.wire === 0) p.type = f.value;
    }
    // type 1 = HOTP (unsupported); 0 or 2 = TOTP. algorithm 4 = MD5 (unsupported).
    const algorithm = MIGRATION_ALGORITHMS[p.algorithm || 1];
    if (p.type === 1 || !p.secret || !algorithm) {
      skipped++;
      continue;
    }
    let label = p.name;
    if (p.issuer && label.startsWith(p.issuer + ":")) label = label.slice(p.issuer.length + 1).trim();
    accounts.push(
      makeAccount({
        issuer: p.issuer,
        label,
        secret: encode(p.secret),
        algorithm,
        digits: p.digits === 2 ? 8 : 6,
        period: 30,
      }),
    );
  }
  if (accounts.length === 0 && skipped === 0) throw new Error("No accounts were found in that export.");
  return { accounts, skipped };
}

/** Accepts any text from a QR code. Always returns { accounts, skipped }. */
export function parseAny(text) {
  const t = String(text || "").trim();
  if (/^otpauth-migration:/i.test(t)) return parseMigration(t);
  if (/^otpauth:/i.test(t)) return { accounts: [parseOtpauth(t)], skipped: 0 };
  throw new Error("That QR code is not an authenticator setup code.");
}
