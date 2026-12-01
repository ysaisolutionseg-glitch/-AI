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
        // Kept in sync with vercel.json so edge-served HTML and function
        // responses enforce the same policy (see the route headers there).
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        scriptSrcAttr: ["'none'"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com"],
        imgSrc: ["'self'", "data:"],
        connectSrc: ["'self'", "https://*.neon.tech"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: [],
      },
    },
    crossOriginEmbedderPolicy: false,
    frameguard: { action: "deny" },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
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
