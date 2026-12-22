// Passphrase-protected storage format.
//   key  = PBKDF2-HMAC-SHA-256(passphrase, random salt, 600,000 iterations) -> AES-256 key
//   data = AES-256-GCM(JSON of accounts), fresh random 96-bit IV for every save
// Only Web Crypto primitives are used. No custom cryptography.
const FORMAT = "tick-vault";
const VERSION = 1;
const AAD = new TextEncoder().encode("tick-vault-v1");
export const DEFAULT_ITERATIONS = 600_000;
const MIN_ITERATIONS = 100_000;
const MAX_ITERATIONS = 5_000_000;

const b64 = {
  enc(bytes) {
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  },
  dec(text) {
    return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  },
};

export async function deriveKey(passphrase, salt, iterations = DEFAULT_ITERATIONS) {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** Creates a session from a new passphrase: a key plus the parameters needed to rebuild it. */
export async function createSession(passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(passphrase, salt, DEFAULT_ITERATIONS);
  return { key, salt, iterations: DEFAULT_ITERATIONS };
}

/** Encrypts the accounts with an existing session. Returns a plain object safe to store. */
export async function seal(accounts, session) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify({ accounts }));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: AAD }, session.key, plaintext);
  return {
    format: FORMAT,
    version: VERSION,
    kdf: { name: "PBKDF2", hash: "SHA-256", iterations: session.iterations, salt: b64.enc(session.salt) },
    cipher: { name: "AES-GCM", iv: b64.enc(iv) },
    data: b64.enc(new Uint8Array(ciphertext)),
  };
}

export function validateEnvelope(env) {
  if (!env || env.format !== FORMAT || env.version !== VERSION) throw new Error("This is not a Tick backup.");
  const k = env.kdf;
  if (!k || k.name !== "PBKDF2" || k.hash !== "SHA-256" || !Number.isInteger(k.iterations)) {
    throw new Error("This backup uses an unsupported format.");
  }
  if (k.iterations < MIN_ITERATIONS || k.iterations > MAX_ITERATIONS) throw new Error("This backup uses unsafe settings.");
  if (!env.cipher || env.cipher.name !== "AES-GCM" || typeof env.cipher.iv !== "string" || typeof env.data !== "string") {
    throw new Error("This backup is damaged.");
  }
}

/** Decrypts an envelope. Returns { accounts, session }. Throws "WRONG_PASSPHRASE" if it cannot be opened. */
export async function open(env, passphrase) {
  validateEnvelope(env);
  const salt = b64.dec(env.kdf.salt);
  const key = await deriveKey(passphrase, salt, env.kdf.iterations);
  let plaintext;
  try {
    plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64.dec(env.cipher.iv), additionalData: AAD },
      key,
      b64.dec(env.data),
    );
  } catch {
    throw new Error("WRONG_PASSPHRASE");
  }
  const parsed = JSON.parse(new TextDecoder().decode(plaintext));
  if (!parsed || !Array.isArray(parsed.accounts)) throw new Error("This backup is damaged.");
  return { accounts: parsed.accounts, session: { key, salt, iterations: env.kdf.iterations } };
}
