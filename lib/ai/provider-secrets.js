// AI Provider Secrets — AES-256-GCM encryption for API keys.
//
// Stored format: `v1:<keyId>:<base64(iv|ciphertext|authTag)>`. The key id
// names the key that encrypted the value, so keys can be rotated: the new key
// becomes the current one while the old key stays in the keyring until every
// stored secret has been re-encrypted.
//
// Legacy format (bare base64, no envelope) is still decryptable with the
// current key, so existing rows keep working after the upgrade.
//
// Fails closed: a missing/invalid key throws on encrypt/decrypt.

import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const KEY_LENGTH = 32; // 256 bits
const IV_LENGTH = 12; // 96 bits for GCM
const AUTH_TAG_LENGTH = 16; // 128 bits
const ENVELOPE_VERSION = "v1";
const DEFAULT_KEY_ID = "k1";

let cachedRing = null;

/**
 * Id of the key new secrets are encrypted with.
 * @returns {string}
 */
function currentKeyId() {
  return String(process.env.AI_PROVIDER_ENCRYPTION_KEY_ID || DEFAULT_KEY_ID).trim() || DEFAULT_KEY_ID;
}

/**
 * Build the keyring: the current key plus any older keys kept for rotation.
 * @returns {Record<string, Buffer>}
 */
function readKeyRingFromEnv() {
  const ring = {};
  const raw = String(process.env.AI_PROVIDER_ENCRYPTION_KEYRING || "").trim();
  if (raw) {
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error("AI_PROVIDER_ENCRYPTION_KEYRING must be a JSON object");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("AI_PROVIDER_ENCRYPTION_KEYRING must be a JSON object");
    }
    for (const [id, keyHex] of Object.entries(parsed)) {
      if (!validateEncryptionKey(keyHex)) {
        throw new Error(`AI_PROVIDER_ENCRYPTION_KEYRING entry "${id}" must be a 32-byte hex key`);
      }
      ring[String(id)] = Buffer.from(String(keyHex), "hex");
    }
  }

  const keyHex = process.env.AI_PROVIDER_ENCRYPTION_KEY;
  if (!keyHex) {
    throw new Error("AI_PROVIDER_ENCRYPTION_KEY is not set");
  }
  if (!validateEncryptionKey(keyHex)) {
    throw new Error("AI_PROVIDER_ENCRYPTION_KEY must be 32-byte hex");
  }
  // The current key always wins over a ring entry with the same id.
  ring[currentKeyId()] = Buffer.from(keyHex, "hex");
  return ring;
}

/**
 * The keyring used to encrypt and decrypt provider secrets.
 * @returns {Record<string, Buffer>}
 */
export function getEncryptionKeyRing() {
  if (cachedRing) return cachedRing;
  cachedRing = readKeyRingFromEnv();
  return cachedRing;
}

/**
 * Validates and returns the current encryption key from environment.
 * @returns {Buffer} 32-byte key
 * @throws {Error} if key is missing, not hex, or wrong length
 */
function getEncryptionKey() {
  const ring = getEncryptionKeyRing();
  const key = ring[currentKeyId()];
  if (!key) {
    throw new Error("AI_PROVIDER_ENCRYPTION_KEY is not set");
  }
  return key;
}

/**
 * Validates the encryption key without throwing.
 * @param {string} [keyHex] - Optional key to validate (defaults to env if undefined)
 * @returns {boolean}
 */
export function validateEncryptionKey(keyHex) {
  const key = keyHex !== undefined ? keyHex : process.env.AI_PROVIDER_ENCRYPTION_KEY;
  if (!key) return false;
  if (!/^[0-9a-fA-F]+$/.test(key)) return false;
  if (key.length !== KEY_LENGTH * 2) return false;
  return true;
}

/**
 * Validates the rotation keyring without throwing.
 * @param {string} [raw] - JSON object of key id to 32-byte hex key
 * @returns {boolean}
 */
export function validateEncryptionKeyRing(raw) {
  const value = String(raw ?? "").trim();
  if (!value) return true;
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return false;
  }
  return Object.values(parsed).every((keyHex) => validateEncryptionKey(keyHex));
}

/**
 * Clears the cached encryption keyring (useful for tests when env changes).
 */
export function clearEncryptionKeyCache() {
  cachedRing = null;
}

/**
 * Encrypts a secret using AES-256-GCM.
 * @param {string} plaintext - The secret to encrypt
 * @returns {string} Versioned envelope `v1:<keyId>:<base64(iv|ciphertext|authTag)>`
 * @throws {Error} if encryption key is missing or invalid
 */
export function encryptSecret(plaintext) {
  const keyId = currentKeyId();
  const key = getEncryptionKey();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv);

  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);

  const authTag = cipher.getAuthTag();

  // Combine: iv (12) + ciphertext (variable) + authTag (16)
  const combined = Buffer.concat([iv, ciphertext, authTag]);
  return `${ENVELOPE_VERSION}:${keyId}:${combined.toString("base64")}`;
}

/**
 * Decrypts a secret using AES-256-GCM.
 * Accepts both the versioned envelope and the legacy bare-base64 format
 * (which is always decrypted with the current key).
 * @param {string} stored - Ciphertext from encryptSecret
 * @returns {string} Decrypted plaintext
 * @throws {Error} if decryption fails (tampered, wrong key, invalid format)
 */
export function decryptSecret(stored) {
  const value = String(stored ?? "");
  let keyId = currentKeyId();
  let ciphertextB64 = value;

  if (value.includes(":")) {
    const parts = value.split(":");
    const version = parts[0];
    if (version !== ENVELOPE_VERSION) {
      throw new Error(`Unsupported ciphertext envelope version: ${version}`);
    }
    if (parts.length < 3) {
      throw new Error("Invalid ciphertext: malformed envelope");
    }
    keyId = parts[1];
    ciphertextB64 = parts.slice(2).join(":");
  }

  const ring = getEncryptionKeyRing();
  const key = ring[keyId];
  if (!key) {
    throw new Error(`Unknown encryption key id: ${keyId}`);
  }

  let combined;
  try {
    combined = Buffer.from(ciphertextB64, "base64");
  } catch {
    throw new Error("Invalid ciphertext: not valid base64");
  }

  // Minimum length: iv (12) + authTag (16) = 28 bytes (empty plaintext)
  if (combined.length < IV_LENGTH + AUTH_TAG_LENGTH) {
    throw new Error("Invalid ciphertext: too short");
  }

  const iv = combined.subarray(0, IV_LENGTH);
  const authTag = combined.subarray(combined.length - AUTH_TAG_LENGTH);
  const ciphertext = combined.subarray(IV_LENGTH, combined.length - AUTH_TAG_LENGTH);

  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);

  let plaintext;
  try {
    plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
  } catch (err) {
    throw new Error("Decryption failed: invalid key or tampered ciphertext");
  }

  return plaintext;
}

/**
 * Masks a secret for logging/display.
 * - Empty string: returns ""
 * - 1-4 chars: all stars
 * - 5-8 chars: first 1 + stars + last 1
 * - 9+ chars: first 4 + stars + last 4
 * @param {string} secret - The secret to mask
 * @returns {string} Masked secret
 */
export function maskSecret(secret) {
  if (!secret || secret.length === 0) {
    return "";
  }
  const len = secret.length;
  if (len <= 4) {
    return "*".repeat(len);
  }
  if (len <= 8) {
    return secret[0] + "*".repeat(len - 2) + secret[len - 1];
  }
  const first4 = secret.slice(0, 4);
  const last4 = secret.slice(-4);
  const middleLen = len - 8;
  return `${first4}${'*'.repeat(middleLen)}${last4}`;
}