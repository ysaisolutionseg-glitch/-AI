import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { validateEnv, ENV_PLACEHOLDER_VALUES } from "../lib/config.js";

// Values that must never reach production: long enough to look configured,
// weak enough to be guessed.
const STRONG_PASSWORD = "a-strong-admin-password-2026";
const STRONG_SESSION_SECRET = "a-strong-session-secret-with-more-than-32-chars";
const STRONG_ENCRYPTION_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

// Credentials whose .env.example value is a documented placeholder.
const PLACEHOLDER_CREDENTIAL_KEYS = [
  "ADMIN_PASSWORD",
  "ADMIN_SESSION_SECRET",
  "DATABASE_URL",
  "CRON_SECRET",
];

function readEnvExample() {
  const file = path.join(process.cwd(), ".env.example");
  const values = new Map();
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const match = line.match(/^\s*([A-Z0-9_]+)=(.*)$/);
    if (!match) continue;
    values.set(match[1], match[2].trim().replace(/^["']|["']$/g, ""));
  }
  return values;
}

describe("validateEnv — production credential strength", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env.NODE_ENV = "production";
    process.env.ADMIN_PASSWORD = STRONG_PASSWORD;
    process.env.ADMIN_SESSION_SECRET = STRONG_SESSION_SECRET;
    process.env.AI_PROVIDER_ENCRYPTION_KEY = STRONG_ENCRYPTION_KEY;
    process.env.DATABASE_URL = "postgresql://user:pass@host/db?sslmode=verify-full";
    process.env.RATE_LIMIT_REDIS_URL = "https://redis.upstash.io";
    process.env.RATE_LIMIT_REDIS_TOKEN = "redis-token";
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("rejects a short admin password in production", () => {
    process.env.ADMIN_PASSWORD = "short";
    expect(() => validateEnv()).toThrow(/ADMIN_PASSWORD/);
  });

  it("rejects an admin password equal to a documented placeholder", () => {
    process.env.ADMIN_PASSWORD = "change-me";
    expect(() => validateEnv()).toThrow(/ADMIN_PASSWORD/);
  });

  it("rejects an admin session secret equal to a documented placeholder", () => {
    process.env.ADMIN_SESSION_SECRET = "replace-with-32-plus-random-characters";
    expect(() => validateEnv()).toThrow(/ADMIN_SESSION_SECRET/);
  });

  it("rejects a short admin session secret in production", () => {
    process.env.ADMIN_SESSION_SECRET = "too-short";
    expect(() => validateEnv()).toThrow(/ADMIN_SESSION_SECRET/);
  });

  it("requires AI_PROVIDER_ENCRYPTION_KEY in production", () => {
    delete process.env.AI_PROVIDER_ENCRYPTION_KEY;
    expect(() => validateEnv()).toThrow(/AI_PROVIDER_ENCRYPTION_KEY/);
  });

  it("requires a valid AI_PROVIDER_ENCRYPTION_KEY in production", () => {
    process.env.AI_PROVIDER_ENCRYPTION_KEY = "not-a-32-byte-hex-key";
    expect(() => validateEnv()).toThrow(/AI_PROVIDER_ENCRYPTION_KEY/);
  });

  it("rejects an invalid key in the provider keyring", () => {
    process.env.AI_PROVIDER_ENCRYPTION_KEYRING = JSON.stringify({ k0: "nope" });
    expect(() => validateEnv()).toThrow(/AI_PROVIDER_ENCRYPTION_KEYRING/);
  });

  it("accepts strong production credentials", () => {
    expect(() => validateEnv()).not.toThrow();
  });

  it("keeps development permissive", () => {
    process.env.NODE_ENV = "development";
    process.env.ADMIN_PASSWORD = "a";
    process.env.ADMIN_SESSION_SECRET = "b";
    delete process.env.AI_PROVIDER_ENCRYPTION_KEY;
    expect(() => validateEnv()).not.toThrow();
  });

  it("keeps the placeholder list in sync with .env.example", () => {
    const example = readEnvExample();
    for (const key of PLACEHOLDER_CREDENTIAL_KEYS) {
      const value = example.get(key);
      expect(value, `${key} must exist in .env.example`).toBeTruthy();
      expect(
        ENV_PLACEHOLDER_VALUES,
        `${key} placeholder "${value}" must be rejected in production`,
      ).toContain(value);
    }
  });
});
