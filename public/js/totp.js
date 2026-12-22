// TOTP (RFC 6238) on top of HOTP (RFC 4226). All hashing is done by the
// browser's Web Crypto API (crypto.subtle). Nothing here touches the network.
const HASHES = { SHA1: "SHA-1", SHA256: "SHA-256", SHA512: "SHA-512" };

export const ALGORITHMS = Object.keys(HASHES);

/** Imports the shared secret as a non-extractable HMAC key. */
export function importKey(secretBytes, algorithm = "SHA1") {
  const hash = HASHES[algorithm];
  if (!hash) throw new Error("Unsupported algorithm: " + algorithm);
  if (!secretBytes || secretBytes.length === 0) throw new Error("The setup key is empty.");
  return crypto.subtle.importKey("raw", secretBytes, { name: "HMAC", hash }, false, ["sign"]);
}

export function counterFor(timeMs, period = 30) {
  return Math.floor(timeMs / 1000 / period);
}

/** Whole seconds until the current code changes (1..period). */
export function secondsLeft(timeMs, period = 30) {
  return period - (Math.floor(timeMs / 1000) % period);
}

/** HMAC-based one-time password for a given counter. Returns a zero-padded string. */
export async function hotp(key, counter, digits = 6) {
  const buffer = new ArrayBuffer(8);
  const view = new DataView(buffer);
  view.setUint32(0, Math.floor(counter / 2 ** 32));
  view.setUint32(4, counter >>> 0);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, buffer));
  const offset = mac[mac.length - 1] & 0x0f;
  const binary =
    ((mac[offset] & 0x7f) << 24) |
    (mac[offset + 1] << 16) |
    (mac[offset + 2] << 8) |
    mac[offset + 3];
  return String(binary % 10 ** digits).padStart(digits, "0");
}

export function totp(key, timeMs, { period = 30, digits = 6 } = {}) {
  return hotp(key, counterFor(timeMs, period), digits);
}

/** Inserts a space in the middle: 123456 -> "123 456", 12345678 -> "1234 5678". */
export function groupCode(code) {
  const mid = Math.ceil(code.length / 2);
  return code.slice(0, mid) + " " + code.slice(mid);
}
