import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import crypto from "node:crypto";
import { encryptSecret, decryptSecret, maskSecret, validateEncryptionKey, clearEncryptionKeyCache } from "../lib/ai/provider-secrets.js";

describe("provider-secrets", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
    // Set a valid 32-byte (256-bit) encryption key for tests (64 hex chars)
    process.env.AI_PROVIDER_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    clearEncryptionKeyCache();
  });

  afterEach(() => {
    process.env = originalEnv;
    clearEncryptionKeyCache();
    vi.restoreAllMocks();
  });

  describe("validateEncryptionKey", () => {
    it("returns true for valid 32-byte hex key (64 hex chars)", () => {
      expect(validateEncryptionKey("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef")).toBe(true);
    });

    it("returns false for missing key (undefined falls back to env which is set)", () => {
      expect(validateEncryptionKey("")).toBe(false); // empty string is invalid
      // undefined falls back to env var which is valid in test setup
      expect(validateEncryptionKey(undefined)).toBe(true);
    });

    it("returns false for key with wrong length", () => {
      expect(validateEncryptionKey("0123456789abcdef")).toBe(false); // 16 bytes (32 hex chars)
      expect(validateEncryptionKey("0123456789abcdef0123456789abcdef00")).toBe(false); // 34 bytes (68 hex chars)
    });

    it("returns false for non-hex key", () => {
      expect(validateEncryptionKey("0123456789abcdef0123456789abcdeg")).toBe(false); // g is not hex
      expect(validateEncryptionKey("not-a-hex-key-at-all")).toBe(false);
    });

    it("returns false when env var is not set and no key passed", () => {
      delete process.env.AI_PROVIDER_ENCRYPTION_KEY;
      clearEncryptionKeyCache();
      expect(validateEncryptionKey(undefined)).toBe(false);
      expect(validateEncryptionKey("")).toBe(false);
    });
  });

  describe("encryptSecret / decryptSecret roundtrip", () => {
    it("encrypts and decrypts a secret correctly", () => {
      const secret = "sk-test-1234567890abcdef";
      const encrypted = encryptSecret(secret);
      const decrypted = decryptSecret(encrypted);
      expect(decrypted).toBe(secret);
    });

    it("produces different ciphertext for same plaintext (nonce uniqueness)", () => {
      const secret = "sk-test-same";
      const encrypted1 = encryptSecret(secret);
      const encrypted2 = encryptSecret(secret);
      expect(encrypted1).not.toBe(encrypted2);
      expect(decryptSecret(encrypted1)).toBe(secret);
      expect(decryptSecret(encrypted2)).toBe(secret);
    });

    it("handles empty string", () => {
      const encrypted = encryptSecret("");
      expect(decryptSecret(encrypted)).toBe("");
    });

    it("handles special characters and unicode", () => {
      const secret = "sk-🔐-test-\n\t-\r-\"'-special";
      const encrypted = encryptSecret(secret);
      expect(decryptSecret(encrypted)).toBe(secret);
    });

    it("handles long secrets (e.g., 200 chars)", () => {
      const secret = "x".repeat(200);
      const encrypted = encryptSecret(secret);
      expect(decryptSecret(encrypted)).toBe(secret);
    });
  });

  describe("missing encryption key fails closed", () => {
    it("encryptSecret throws when AI_PROVIDER_ENCRYPTION_KEY is not set", () => {
      delete process.env.AI_PROVIDER_ENCRYPTION_KEY;
      expect(() => encryptSecret("test")).toThrow("AI_PROVIDER_ENCRYPTION_KEY is not set");
    });

    it("decryptSecret throws when AI_PROVIDER_ENCRYPTION_KEY is not set", () => {
      delete process.env.AI_PROVIDER_ENCRYPTION_KEY;
      expect(() => decryptSecret("some-ciphertext")).toThrow("AI_PROVIDER_ENCRYPTION_KEY is not set");
    });

    it("encryptSecret throws when AI_PROVIDER_ENCRYPTION_KEY is invalid hex", () => {
      process.env.AI_PROVIDER_ENCRYPTION_KEY = "not-hex";
      expect(() => encryptSecret("test")).toThrow("AI_PROVIDER_ENCRYPTION_KEY must be 32-byte hex");
    });

    it("decryptSecret throws when AI_PROVIDER_ENCRYPTION_KEY is invalid hex", () => {
      process.env.AI_PROVIDER_ENCRYPTION_KEY = "not-hex";
      expect(() => decryptSecret("some-ciphertext")).toThrow("AI_PROVIDER_ENCRYPTION_KEY must be 32-byte hex");
    });

    it("encryptSecret throws when AI_PROVIDER_ENCRYPTION_KEY is wrong length", () => {
      process.env.AI_PROVIDER_ENCRYPTION_KEY = "0123456789abcdef"; // 16 bytes
      expect(() => encryptSecret("test")).toThrow("AI_PROVIDER_ENCRYPTION_KEY must be 32-byte hex");
    });
  });

  describe("maskSecret", () => {
    it("masks secret showing only first 4 and last 4 chars", () => {
      const secret = "sk-test-1234567890abcdef"; // 24 chars
      expect(maskSecret(secret)).toBe("sk-t****************cdef"); // 4 + 16 stars + 4
    });

    it("handles short secrets (less than 8 chars)", () => {
      expect(maskSecret("abc")).toBe("***");
      expect(maskSecret("abcd")).toBe("****");
      expect(maskSecret("abcde")).toBe("a***e");
    });

    it("handles empty string", () => {
      expect(maskSecret("")).toBe("");
    });

    it("does not reveal full secret in logs", () => {
      const secret = "sk-live-very-secret-key-12345";
      const masked = maskSecret(secret);
      expect(masked).not.toContain("very-secret");
      expect(masked).not.toContain("live");
    });
  });

  describe("ciphertext format", () => {
    it("returns a versioned envelope whose payload is nonce:ciphertext:authTag", () => {
      const secret = "test-secret";
      const encrypted = encryptSecret(secret);
      expect(encrypted.startsWith("v1:")).toBe(true);
      const payload = encrypted.split(":").slice(2).join(":");
      const decoded = Buffer.from(payload, "base64");
      expect(decoded.length).toBeGreaterThan(0);
      // Contains nonce (12 bytes) + ciphertext + authTag (16 bytes)
      expect(decoded.length).toBe(12 + secret.length + 16);
    });
    it("decryptSecret rejects tampered ciphertext", () => {
      const secret = "test-secret";
      const encrypted = encryptSecret(secret);
      // Tamper with the ciphertext
      const decoded = Buffer.from(encrypted, "base64");
      decoded[15] ^= 0xff; // Flip a bit in ciphertext
      const tampered = decoded.toString("base64");
      expect(() => decryptSecret(tampered)).toThrow();
    });

    it("decryptSecret rejects invalid base64", () => {
      expect(() => decryptSecret("not-valid-base64!")).toThrow();
    });

    it("decryptSecret rejects ciphertext with wrong structure", () => {
      // Too short (no room for nonce + authTag)
      expect(() => decryptSecret(Buffer.from("abc").toString("base64"))).toThrow();
    });
  });

  describe("versioned key envelope", () => {
    const KEY_A = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const KEY_B = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

    function legacyEncrypt(plaintext, keyHex) {
      const key = Buffer.from(keyHex, "hex");
      const iv = Buffer.alloc(12, 7);
      const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
      const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      return Buffer.concat([iv, ciphertext, cipher.getAuthTag()]).toString("base64");
    }

    it("encrypts into a versioned envelope that carries the key id", () => {
      process.env.AI_PROVIDER_ENCRYPTION_KEY_ID = "k1";
      clearEncryptionKeyCache();
      const encrypted = encryptSecret("sk-live-123");
      expect(encrypted.startsWith("v1:k1:")).toBe(true);
    });

    it("decrypts the versioned envelope", () => {
      const encrypted = encryptSecret("sk-live-123");
      expect(decryptSecret(encrypted)).toBe("sk-live-123");
    });

    it("still decrypts legacy ciphertext without an envelope", () => {
      const legacy = legacyEncrypt("sk-old-key", KEY_A);
      expect(decryptSecret(legacy)).toBe("sk-old-key");
    });

    it("decrypts with a rotated key when the old key id stays in the keyring", () => {
      const encrypted = encryptSecret("sk-rotate");
      process.env.AI_PROVIDER_ENCRYPTION_KEY = KEY_B;
      process.env.AI_PROVIDER_ENCRYPTION_KEY_ID = "k2";
      process.env.AI_PROVIDER_ENCRYPTION_KEYRING = JSON.stringify({ k1: KEY_A });
      clearEncryptionKeyCache();
      expect(decryptSecret(encrypted)).toBe("sk-rotate");
    });

    it("fails clearly when the key id is unknown", () => {
      const encrypted = encryptSecret("sk-unknown-key");
      process.env.AI_PROVIDER_ENCRYPTION_KEY_ID = "k2";
      delete process.env.AI_PROVIDER_ENCRYPTION_KEYRING;
      clearEncryptionKeyCache();
      expect(() => decryptSecret(encrypted)).toThrow(/key id/i);
    });
  });
});