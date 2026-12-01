// Environment config. Google Sheets credentials were removed with the Neon
// PostgreSQL migration; the database layer handles persistence.

import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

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

  admin: {
    // No fallbacks: production refuses to boot without explicit credentials.
    password: process.env.ADMIN_PASSWORD || "",
    sessionSecret: process.env.ADMIN_SESSION_SECRET || "",
    sessionMaxAgeMs: 7 * 24 * 60 * 60 * 1000, // 7 days
  },

  ai: {
    provider: process.env.LLM_PROVIDER || process.env.AI_PROVIDER || "mock",
    apiKey: process.env.AI_API_KEY || "",
    baseUrl: process.env.AI_BASE_URL || "",
    model: process.env.AI_MODEL || "",
  },

  rateLimit: {
    chat: { max: Number(process.env.CHAT_RATE_LIMIT_MAX || 30), windowMs: Number(process.env.CHAT_RATE_LIMIT_WINDOW_MS || 3600000) },
    lead: { max: Number(process.env.LEAD_RATE_LIMIT_MAX || 5), windowMs: Number(process.env.LEAD_RATE_LIMIT_WINDOW_MS || 3600000) },
    leads: { max: Number(process.env.LEADS_RATE_LIMIT_MAX || 60), windowMs: Number(process.env.LEADS_RATE_LIMIT_WINDOW_MS || 60000) },
    adminLogin: { max: Number(process.env.ADMIN_LOGIN_RATE_LIMIT_MAX || 5), windowMs: Number(process.env.ADMIN_LOGIN_RATE_LIMIT_WINDOW_MS || 60000) },
  },
};

/**
 * Report configuration problems without taking the process down.
 * Admin credentials are mandatory; there are no insecure development defaults.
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
  if (process.env.NODE_ENV === "production" && (!process.env.ADMIN_PASSWORD || !process.env.ADMIN_SESSION_SECRET)) {
    throw new Error("ADMIN_PASSWORD and ADMIN_SESSION_SECRET are required");
  }
  return { ok: true, warnings };
}
