// Pure helpers for tenant onboarding: slug derivation, branding validation,
// config merging and the embed snippet. The module has no dependencies and no
// I/O, so both the API layer and the storage layer can use it safely.

export const MAX_TENANT_NAME_LENGTH = 120;
export const MAX_SLUG_LENGTH = 60;
export const BRANDING_CONFIG_KEYS = [
  "primaryColor",
  "accentColor",
  "greeting",
  "logo",
  "phone",
  "email",
];

// Branding value limits (mirrors the white-label design spec).
const MAX_GREETING_LENGTH = 300;
const MAX_PHONE_LENGTH = 40;
const MAX_EMAIL_LENGTH = 120;

// A slug is lowercase, alphanumeric and dash separated — no leading, trailing
// or repeated dashes.
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HEX_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const ORIGIN_PATTERN = /^https?:\/\/\S+$/i;

const TENANT_STATUSES = ["active", "suspended"];
const DEFAULT_TENANT_TEMPLATE_ID = "realestate";
const DEFAULT_TENANT_STATUS = "active";

/**
 * Derive a URL-safe slug from a tenant name.
 *
 * Lowercase, whitespace runs become dashes, everything outside [a-z0-9-] is
 * dropped, repeated dashes collapse, leading/trailing dashes are trimmed and
 * the result is truncated to the slug limit. A name without any Latin
 * character (a pure-Arabic name, for example) falls back to "client".
 *
 * @param {string} name
 * @returns {string}
 */
export function deriveSlug(name) {
  const slug = String(name ?? "")
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG_LENGTH)
    // Truncation can cut a word in half and leave a dangling dash.
    .replace(/-+$/g, "");
  return slug || "client";
}

/**
 * Return `base` when it is free, otherwise the first free `base-2`, `base-3`, …
 *
 * The returned slug is never longer than MAX_SLUG_LENGTH, never empty and never
 * begins or ends with a dash. When a suffix has to be appended, the stem is
 * shortened to reserve room for the suffix, so a name that already fills the
 * 60-character budget still yields a valid slug.
 *
 * @param {string} base
 * @param {string[] | Set<string>} taken
 * @returns {string}
 */
export function findAvailableSlug(base, taken) {
  const used = taken instanceof Set ? taken : new Set(Array.isArray(taken) ? taken : []);
  // Normalize arbitrary input the same way deriveSlug does: lowercase, whitespace
  // to dashes, strip non-[a-z0-9-], collapse dashes, trim, truncate, fallback.
  const stem = deriveSlug(base);

  if (!used.has(stem)) return stem;

  // Every iteration builds a distinct candidate, so at most `used.size` of them
  // can be taken and the next one is free.
  for (let suffix = 2; suffix <= used.size + 2; suffix += 1) {
    const suffixText = `-${suffix}`;
    const room = MAX_SLUG_LENGTH - suffixText.length;
    const head = room > 0 ? trimDashes(stem.slice(0, room)) : "";
    const candidate = `${head || "client"}${suffixText}`;
    if (candidate.length <= MAX_SLUG_LENGTH && !used.has(candidate)) return candidate;
  }
  return "client";
}

/**
 * Accept only #rgb and #rrggbb colours.
 *
 * Surrounding whitespace is insignificant — the value is trimmed before it is
 * written into a CSS custom property.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidHexColor(value) {
  if (typeof value !== "string") return false;
  return HEX_COLOR_PATTERN.test(value.trim());
}

/**
 * Accept an empty string or an absolute http(s) URL.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidLogoUrl(value) {
  if (typeof value !== "string") return false;
  const candidate = value.trim();
  if (!candidate) return true;
  try {
    const url = new URL(candidate);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Accept only http(s) origins.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidOrigin(value) {
  if (typeof value !== "string") return false;
  return ORIGIN_PATTERN.test(value.trim());
}

/**
 * Validate a branding config object.
 *
 * Unknown keys and out-of-range values are both reported by key name, so the
 * caller can turn them into a 400 without leaking the submitted value.
 *
 * @param {unknown} config
 * @returns {{ valid: boolean, invalid: string[] }}
 */
export function validateBrandingConfig(config) {
  if (config === undefined || config === null) return { valid: true, invalid: [] };
  if (!isPlainObject(config)) return { valid: false, invalid: ["config"] };

  const invalid = [];
  for (const [key, value] of Object.entries(config)) {
    if (!BRANDING_CONFIG_KEYS.includes(key)) {
      invalid.push(key);
      continue;
    }
    if (!isValidBrandingValue(key, typeof value === "string" ? value.trim() : value)) {
      invalid.push(key);
    }
  }
  return { valid: invalid.length === 0, invalid };
}

/**
 * Validate a list of allowed origins. The offending origin is reported so the
 * operator can see which entry to fix.
 *
 * @param {unknown} origins
 * @returns {{ valid: boolean, invalid: string[] }}
 */
export function validateAllowedOrigins(origins) {
  if (!Array.isArray(origins)) return { valid: false, invalid: ["allowedOrigins"] };
  const invalid = [];
  for (const origin of origins) {
    const candidate = typeof origin === "string" ? origin.trim() : origin;
    if (!isValidOrigin(candidate)) {
      invalid.push(typeof candidate === "string" ? candidate : String(candidate));
    }
  }
  return { valid: invalid.length === 0, invalid };
}

/**
 * Merge an incoming branding patch into the stored tenant config.
 *
 * The allowlist filters the *incoming* keys only: every key already stored
 * (webhookUrl, webhookSecret, googleSheetId, …) survives untouched, while a
 * typo in the incoming patch can never land in the JSONB.
 *
 * @param {object} current
 * @param {object} incoming
 * @returns {object}
 */
export function mergeBrandingConfig(current, incoming) {
  const stored = isPlainObject(current) ? current : {};
  const patch = isPlainObject(incoming) ? incoming : {};
  const merged = { ...stored };
  for (const key of BRANDING_CONFIG_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(patch, key)) continue;
    if (patch[key] === undefined) continue;
    merged[key] = patch[key];
  }
  return merged;
}

/**
 * Build the widget embed snippet for a tenant slug.
 *
 * The snippet carries no brand attributes — the dashboard reads the branding
 * from the tenant config at runtime, so the snippet never goes stale.
 *
 * @param {{ slug: string, baseUrl: string }} params
 * @returns {string}
 */
export function buildEmbedCode({ slug, baseUrl } = {}) {
  return `<script src="${baseUrl}/widget/embed.js" data-bot-id="${slug}"></script>`;
}

/**
 * Normalise and validate a tenant creation payload.
 *
 * Validation and storage are separate concerns: the config is validated as
 * submitted, so an unknown key is reported instead of being dropped, while
 * only the branding keys are kept for storage.
 *
 * @param {object} body
 * @returns {{ ok: true, value: object } | { ok: false, errors: { missing: string[], invalid: string[] } }}
 */
export function normalizeCreateTenantInput(body) {
  const input = isPlainObject(body) ? body : {};
  const missing = [];
  const invalid = [];

  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (input.name === undefined || input.name === null || (typeof input.name === "string" && name === "")) {
    missing.push("name");
  } else if (typeof input.name !== "string" || name.length > MAX_TENANT_NAME_LENGTH) {
    invalid.push("name");
  }

  let slug;
  if (input.slug !== undefined && input.slug !== null) {
    // Slugs are always lowercase in this system (deriveSlug guarantees it), so
    // an operator-supplied slug is normalised rather than rejected for case.
    // Whitespace-only or empty slug is treated as omitted (auto-derivation).
    const candidate = typeof input.slug === "string" ? input.slug.trim().toLowerCase() : "";
    if (!candidate) {
      // Empty/whitespace slug -> treat as if not provided; deriveSlug will run in the API.
      slug = undefined;
    } else if (candidate.length > MAX_SLUG_LENGTH || !SLUG_PATTERN.test(candidate)) {
      invalid.push("slug");
    } else {
      slug = candidate;
    }
  }

  let templateId = DEFAULT_TENANT_TEMPLATE_ID;
  if (input.templateId !== undefined && input.templateId !== null) {
    const candidate = typeof input.templateId === "string" ? input.templateId.trim() : "";
    if (!candidate) invalid.push("templateId");
    else templateId = candidate;
  }

  const config = filterBrandingConfig(input.config);
  if (input.config !== undefined && input.config !== null) {
    if (!isPlainObject(input.config)) invalid.push("config");
    else invalid.push(...validateBrandingConfig(input.config).invalid);
  }

  let allowedOrigins = [];
  if (input.allowedOrigins !== undefined && input.allowedOrigins !== null) {
    if (!Array.isArray(input.allowedOrigins)) {
      invalid.push("allowedOrigins");
    } else {
      allowedOrigins = input.allowedOrigins
        .filter((origin) => !(typeof origin === "string" && origin.trim() === ""))
        .map((origin) => (typeof origin === "string" ? origin.trim() : origin));
      invalid.push(...validateAllowedOrigins(allowedOrigins).invalid);
    }
  }

  let status = DEFAULT_TENANT_STATUS;
  if (input.status !== undefined && input.status !== null) {
    const candidate = typeof input.status === "string" ? input.status.trim() : "";
    if (!TENANT_STATUSES.includes(candidate)) invalid.push("status");
    else status = candidate;
  }

  if (missing.length || invalid.length) {
    return { ok: false, errors: { missing, invalid } };
  }

  const value = {
    name,
    ...(slug ? { slug } : {}),
    templateId,
    config,
    allowedOrigins,
    status,
  };
  return { ok: true, value };
}

/**
 * Normalise and validate a tenant update payload.
 *
 * Only branding keys are accepted inside `config`; unknown top-level keys are
 * ignored so the route can keep its existing behaviour.
 *
 * @param {object} body
 * @returns {{ ok: true, value: object } | { ok: false, errors: { missing: string[], invalid: string[] } }}
 */
export function normalizeUpdateTenantInput(body) {
  const input = isPlainObject(body) ? body : {};
  const missing = [];
  const invalid = [];
  const value = {};

  if (input.name !== undefined && input.name !== null) {
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!name || name.length > MAX_TENANT_NAME_LENGTH) invalid.push("name");
    else value.name = name;
  }

  if (input.status !== undefined && input.status !== null) {
    const status = typeof input.status === "string" ? input.status.trim() : "";
    if (!TENANT_STATUSES.includes(status)) invalid.push("status");
    else value.status = status;
  }

  if (input.config !== undefined && input.config !== null) {
    if (!isPlainObject(input.config)) {
      invalid.push("config");
    } else {
      const branding = validateBrandingConfig(input.config);
      invalid.push(...branding.invalid);
      if (branding.valid) value.config = filterBrandingConfig(input.config);
    }
  }

  if (missing.length || invalid.length) {
    return { ok: false, errors: { missing, invalid } };
  }
  return { ok: true, value };
}

/**
 * Check a single branding value against its rule.
 *
 * @param {string} key
 * @param {unknown} value
 * @returns {boolean}
 */
function isValidBrandingValue(key, value) {
  if (typeof value !== "string") return false;
  switch (key) {
    case "primaryColor":
    case "accentColor":
      return isValidHexColor(value);
    case "greeting":
      return value.length <= MAX_GREETING_LENGTH;
    case "logo":
      return isValidLogoUrl(value);
    case "phone":
      return value.length <= MAX_PHONE_LENGTH;
    case "email":
      return value.length <= MAX_EMAIL_LENGTH;
    default:
      return false;
  }
}

/**
 * Keep only the branding keys of a config object and trim their string values,
 * so a stored colour is never padded with whitespace.
 *
 * @param {unknown} config
 * @returns {object}
 */
function filterBrandingConfig(config) {
  if (!isPlainObject(config)) return {};
  const filtered = {};
  for (const key of BRANDING_CONFIG_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(config, key)) continue;
    const value = config[key];
    if (value === undefined) continue;
    filtered[key] = typeof value === "string" ? value.trim() : value;
  }
  return filtered;
}

/**
 * Prepare a slug stem: trimmed, dash-free at both ends and within the length
 * limit. An empty stem falls back to "client", like `deriveSlug` does.
 *
 * @param {unknown} base
 * @returns {string}
 */
function normalizeSlugStem(base) {
  const stem = trimDashes(String(base ?? "").trim()).slice(0, MAX_SLUG_LENGTH);
  return trimDashes(stem) || "client";
}

/**
 * Strip the leading and trailing dashes of a slug fragment.
 *
 * @param {string} value
 * @returns {string}
 */
function trimDashes(value) {
  return value.replace(/^-+/, "").replace(/-+$/, "");
}

/**
 * Whether a value is a plain object (not null, not an array).
 *
 * @param {unknown} value
 * @returns {boolean}
 */
function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
