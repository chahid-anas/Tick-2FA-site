// RFC 4648 base32, the encoding used for TOTP setup keys.
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Upper-cases and strips spaces, dashes, underscores and "=" padding. */
export function normalizeSecret(input) {
  return String(input).toUpperCase().replace(/[\s\-_=]/g, "");
}

export function isValidBase32(normalized) {
  return normalized.length > 0 && /^[A-Z2-7]+$/.test(normalized);
}

export function decode(input) {
  const text = normalizeSecret(input);
  if (!isValidBase32(text)) {
    throw new Error("The setup key can only contain the letters A to Z and the digits 2 to 7.");
  }
  const out = [];
  let bits = 0;
  let value = 0;
  for (const ch of text) {
    value = ((value << 5) | ALPHABET.indexOf(ch)) & 0xfffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Uint8Array.from(out);
}

export function encode(bytes) {
  let out = "";
  let bits = 0;
  let value = 0;
  for (const byte of bytes) {
    value = ((value << 8) | byte) & 0xfffff;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}
