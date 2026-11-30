// Security middleware — helmet configuration + CORS policy.

import helmet from "helmet";

/**
 * Create the helmet security middleware.
 *
 * @returns {import("helmet").HelmetOptions}
 */
export function securityMiddleware() {
  return helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "https://fonts.googleapis.com", "https://fonts.gstatic.com", "https://botpress.com"],
        styleSrc: ["'self'", "https://fonts.googleapis.com", "'unsafe-inline'"],
        fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
        imgSrc: ["'self'", "data:", "https:"],
        connectSrc: ["'self'"],
        frameAncestors: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
    hsts: process.env.NODE_ENV === "production" ? { maxAge: 31536000, includeSubDomains: true } : false,
    noSniff: true,
    ieNoOpen: true,
    dnsPrefetchControl: { allow: false },
  });
}

/**
 * Check whether an origin is allowed.
 *
 * @param {string} origin
 * @returns {boolean}
 */
export function isOriginAllowed(origin) {
  if (!origin) return true;
  const allowedOrigins = [
    `http://localhost:${process.env.PORT || 3000}`,
    "http://localhost:3000",
  ];
  const extra = String(process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  if (process.env.APP_URL) {
    extra.push(String(process.env.APP_URL).trim().replace(/\/+$/, ""));
  }
  const origins = [...allowedOrigins, ...extra];
  return origins.includes(origin);
}

export function corsOptions() {
  return {
    origin: (origin, callback) => {
      if (isOriginAllowed(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    methods: ["GET", "POST", "PATCH", "DELETE"],
    credentials: true,
  };
}
