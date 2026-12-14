// AI Provider Secrets — AES-256-GCM encryption for API keys.
// Uses AI_PROVIDER_ENCRYPTION_KEY (32-byte hex) from environment.
// Fails closed: missing/invalid key throws on encrypt/decrypt.

import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const KEY_LENGTH = 32; // 256 bits
const IV_LENGTH = 12; // 96 bits for GCM
const AUTH_TAG_LENGTH = 16; // 128 bits

let cachedKey = null;
let cachedKeyValid = false;

/**
 * Validates and returns the encryption key from environment.
 * @returns {Buffer} 32-byte key
 * @throws {Error} if key is missing, not hex, or wrong length
 */
function getEncryptionKey() {
  if (cachedKeyValid && cachedKey) {
    return cachedKey;
  }

  const keyHex = process.env.AI_PROVIDER_ENCRYPTION_KEY;
  if (!keyHex) {
    throw new Error("AI_PROVIDER_ENCRYPTION_KEY is not set");
  }

  // Validate hex format
  if (!/^[0-9a-fA-F]+$/.test(keyHex)) {
    throw new Error("AI_PROVIDER_ENCRYPTION_KEY must be 32-byte hex");
  }

  // Validate length (32 bytes = 64 hex chars)
  if (keyHex.length !== KEY_LENGTH * 2) {
    throw new Error("AI_PROVIDER_ENCRYPTION_KEY must be 32-byte hex");
  }

  cachedKey = Buffer.from(keyHex, "hex");
  cachedKeyValid = true;
  return cachedKey;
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
 * Clears the cached encryption key (useful for tests when env changes).
 */
export function clearEncryptionKeyCache() {
  cachedKey = null;
  cachedKeyValid = false;
}

/**
 * Encrypts a secret using AES-256-GCM.
 * @param {string} plaintext - The secret to encrypt
 * @returns {string} Base64-encoded ciphertext (nonce:ciphertext:authTag)
 * @throws {Error} if encryption key is missing or invalid
 */
export function encryptSecret(plaintext) {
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
  return combined.toString("base64");
}

/**
 * Decrypts a secret using AES-256-GCM.
 * @param {string} ciphertextB64 - Base64-encoded ciphertext from encryptSecret
 * @returns {string} Decrypted plaintext
 * @throws {Error} if decryption fails (tampered, wrong key, invalid format)
 */
export function decryptSecret(ciphertextB64) {
  const key = getEncryptionKey();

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