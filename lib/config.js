// Environment config. Google Sheets credentials were removed with the Neon
// PostgreSQL migration; the database layer handles persistence.

import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateEncryptionKey, validateEncryptionKeyRing } from "./ai/provider-secrets.js";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Values shipped in .env.example as placeholders. They are documented, so
 * they are guessable: production must refuse them.
 */
export const ENV_PLACEHOLDER_VALUES = [
  "change-me",
  "replace-with-32-plus-random-characters",
  "replace-with-random-secret",
  "postgresql://user:pass@host/dbname?sslmode=verify-full",
];

export const ADMIN_PASSWORD_MIN_LENGTH = 16;
export const ADMIN_SESSION_SECRET_MIN_LENGTH = 32;

// On Vercel the project directory is read-only; /tmp is writable. Local dev and
// tests use the repo `data/` directory (tests override it with DATA_DIR).
function resolveDataDir() {
  if (process.env.DATA_DIR) return path.resolve(process.env.DATA_DIR);
  if (process.env.VERCEL) return path.join(os.tmpdir(), "ys-ai-solutions");
  return path.join(projectRoot, "data");
}

export const config = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || "development",
  appUrl: process.env.APP_URL || `http://localhost:${Number(process.env.PORT || 3000)}`,
  dataDir: resolveDataDir(),

  get admin() {
    return {
      password: process.env.ADMIN_PASSWORD || "",
      sessionSecret: process.env.ADMIN_SESSION_SECRET || "",
      sessionMaxAgeMs: 7 * 24 * 60 * 60 * 1000, // 7 days
    };
  },

  ai: {
    provider: process.env.LLM_PROVIDER || process.env.AI_PROVIDER || "mock",
    apiKey: process.env.AI_API_KEY || "",
    baseUrl: process.env.AI_BASE_URL || "",
    model: process.env.AI_MODEL || "",

    // LLM Provider API Keys (at least one required for LLM features)
    groqApiKey: process.env.GROQ_API_KEY || "",
    groqModel: process.env.GROQ_MODEL || "llama-3.1-70b-versatile",
    geminiApiKey: process.env.GEMINI_API_KEY || "",
    geminiModel: process.env.GEMINI_MODEL || "gemini-1.5-flash",
    openaiApiKey: process.env.OPENAI_API_KEY || "",
    openaiModel: process.env.OPENAI_MODEL || "gpt-4o-mini",

    // LLM Fallback chain order
    llmFallbackChain: (process.env.LLM_FALLBACK_CHAIN || "groq,gemini,openai").split(","),

    // Cost control
    maxTokensPerTenantPerDay: Number(process.env.LLM_MAX_TOKENS_PER_TENANT_PER_DAY || 100000),
    maxMessagesPerTenantPerDay: Number(process.env.LLM_MAX_MESSAGES_PER_TENANT_PER_DAY || 500),
  },

  rateLimit: {
    chat: { max: Number(process.env.CHAT_RATE_LIMIT_MAX || 30), windowMs: Number(process.env.CHAT_RATE_LIMIT_WINDOW_MS || 3600000) },
    lead: { max: Number(process.env.LEAD_RATE_LIMIT_MAX || 5), windowMs: Number(process.env.LEAD_RATE_LIMIT_WINDOW_MS || 3600000) },
    leads: { max: Number(process.env.LEADS_RATE_LIMIT_MAX || 60), windowMs: Number(process.env.LEADS_RATE_LIMIT_WINDOW_MS || 60000) },
    adminLogin: { max: Number(process.env.ADMIN_LOGIN_RATE_LIMIT_MAX || 5), windowMs: Number(process.env.ADMIN_LOGIN_RATE_LIMIT_WINDOW_MS || 60000) },
    portalLogin: { max: Number(process.env.PORTAL_LOGIN_RATE_LIMIT_MAX || 5), windowMs: Number(process.env.PORTAL_LOGIN_RATE_LIMIT_WINDOW_MS || 900000) },
    landing: { max: Number(process.env.LANDING_RATE_LIMIT_MAX || 30), windowMs: Number(process.env.LANDING_RATE_LIMIT_WINDOW_MS || 60000) },
  },
};

/**
 * Report configuration problems without taking the process down.
 * Admin credentials are mandatory; there are no insecure development defaults.
 * In production, also requires DATABASE_URL, RATE_LIMIT_REDIS_URL, and RATE_LIMIT_REDIS_TOKEN.
 *
 * @returns {{ok: boolean, warnings: string[]}}
 */
export function validateEnv() {
  const warnings = [];
  if (!process.env.ADMIN_PASSWORD) {
    warnings.push("ADMIN_PASSWORD is not set.");
  }
  if (!process.env.ADMIN_SESSION_SECRET) {
    warnings.push("ADMIN_SESSION_SECRET is not set.");
  }
  if (warnings.length > 0) {
    console.warn(`Configuration warnings:\n- ${warnings.join("\n- ")}`);
  }

  if (process.env.NODE_ENV === "production") {
    const missing = [];
    if (!process.env.ADMIN_PASSWORD) missing.push("ADMIN_PASSWORD");
    if (!process.env.ADMIN_SESSION_SECRET) missing.push("ADMIN_SESSION_SECRET");
    if (!process.env.DATABASE_URL) missing.push("DATABASE_URL");
    if (!process.env.RATE_LIMIT_REDIS_URL) missing.push("RATE_LIMIT_REDIS_URL");
    if (!process.env.RATE_LIMIT_REDIS_TOKEN) missing.push("RATE_LIMIT_REDIS_TOKEN");

    if (missing.length > 0) {
      throw new Error(`Production requires: ${missing.join(", ")}`);
    }

    // Credentials must be strong, not just present. Documented placeholders
    // are rejected even when they are long enough.
    const weak = [];
    const adminPassword = String(process.env.ADMIN_PASSWORD || "");
    if (adminPassword.length < ADMIN_PASSWORD_MIN_LENGTH) {
      weak.push(`ADMIN_PASSWORD must be at least ${ADMIN_PASSWORD_MIN_LENGTH} characters`);
    }
    if (ENV_PLACEHOLDER_VALUES.includes(adminPassword)) {
      weak.push("ADMIN_PASSWORD must not be a placeholder value from .env.example");
    }
    const sessionSecret = String(process.env.ADMIN_SESSION_SECRET || "");
    if (sessionSecret.length < ADMIN_SESSION_SECRET_MIN_LENGTH) {
      weak.push(`ADMIN_SESSION_SECRET must be at least ${ADMIN_SESSION_SECRET_MIN_LENGTH} characters`);
    }
    if (ENV_PLACEHOLDER_VALUES.includes(sessionSecret)) {
      weak.push("ADMIN_SESSION_SECRET must not be a placeholder value from .env.example");
    }
    if (!validateEncryptionKey(process.env.AI_PROVIDER_ENCRYPTION_KEY)) {
      weak.push("AI_PROVIDER_ENCRYPTION_KEY must be a 32-byte hex key");
    }
    if (!validateEncryptionKeyRing(process.env.AI_PROVIDER_ENCRYPTION_KEYRING)) {
      weak.push("AI_PROVIDER_ENCRYPTION_KEYRING must be a JSON object of key id to 32-byte hex key");
    }

    if (weak.length > 0) {
      throw new Error(`Production requires: ${weak.join("; ")}`);
    }

    // Validate Redis URL is parseable HTTPS
    try {
      const redisUrl = new URL(process.env.RATE_LIMIT_REDIS_URL);
      if (redisUrl.protocol !== "https:") {
        throw new Error("RATE_LIMIT_REDIS_URL must use HTTPS");
      }
    } catch {
      throw new Error("RATE_LIMIT_REDIS_URL must be a valid HTTPS URL");
    }
  }

  return { ok: true, warnings };
}
