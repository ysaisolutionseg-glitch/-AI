// Phase 1 minimal env config — backend modules will consume these in later phases.

export const config = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || "development",
  appUrl: process.env.APP_URL || `http://localhost:${Number(process.env.PORT || 3000)}`,

  admin: {
    password: process.env.ADMIN_PASSWORD || "admin",
    sessionSecret: process.env.ADMIN_SESSION_SECRET || "dev-only-insecure-secret-change-me",
    sessionMaxAgeMs: 7 * 24 * 60 * 60 * 1000, // 7 days
  },

  google: {
    clientEmail: process.env.GOOGLE_SERVICE_ACCOUNT_CLIENT_EMAIL || "",
    privateKey: process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY || "",
    spreadsheetId: process.env.GOOGLE_SHEETS_ID || "",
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

export function validateEnv() {
  const isProduction = config.nodeEnv === "production";
  if (!isProduction) {
    return;
  }
  const required = [
    { key: "PORT", value: process.env.PORT },
    { key: "ADMIN_PASSWORD", value: process.env.ADMIN_PASSWORD },
    { key: "ADMIN_SESSION_SECRET", value: process.env.ADMIN_SESSION_SECRET },
    { key: "GOOGLE_SHEETS_CLIENT_EMAIL", value: process.env.GOOGLE_SHEETS_CLIENT_EMAIL || process.env.GOOGLE_SERVICE_ACCOUNT_CLIENT_EMAIL },
    { key: "GOOGLE_SHEETS_PRIVATE_KEY", value: process.env.GOOGLE_SHEETS_PRIVATE_KEY || process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY },
  ];
  const missing = required.filter((entry) => !entry.value).map((entry) => entry.key);
  if (missing.length > 0) {
    console.error(`CRITICAL: Missing required environment variables for production: ${missing.join(", ")}`);
    process.exit(1);
  }
}
