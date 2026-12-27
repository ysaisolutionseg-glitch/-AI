// AI provider presets — the preset map and the base-URL convention.
//
// Base-URL convention: provider `base_url` values are stored WITHOUT a
// trailing `/v1` (or Google's `/v1beta/openai` prefix). Every call site
// (chat, models probe, discovery) goes through buildProviderUrl(), which
// appends the preset's versioned apiPrefix + endpoint. No hand-built fetch
// URLs to providers anywhere else.
//
// Pure module: no I/O, no imports.

/**
 * Preset definitions keyed by preset id (ordered for UI display).
 * - `baseUrl`: the provider's canonical base URL (stored WITHOUT /v1).
 * - `apiPrefix`: the versioned path prefix appended to every endpoint
 *   (OpenAI-compatible `/v1`; Google's OpenAI-compatible `/v1beta/openai`).
 * - `defaults`: default rate limits / budget applied when a provider row is
 *   created from this preset.
 * Each preset owns its `defaults` object (no shared references).
 */
export const PROVIDER_PRESETS = {
  nvidia: {
    baseUrl: "https://integrate.api.nvidia.com",
    apiPrefix: "/v1",
    defaults: { rateLimitRpm: 60, rateLimitTpm: 100000, monthlyBudgetUsd: 0 },
  },
  deepseek: {
    baseUrl: "https://api.deepseek.com",
    apiPrefix: "/v1",
    defaults: { rateLimitRpm: 60, rateLimitTpm: 100000, monthlyBudgetUsd: 0 },
  },
  google: {
    baseUrl: "https://generativelanguage.googleapis.com",
    apiPrefix: "/v1beta/openai",
    defaults: { rateLimitRpm: 60, rateLimitTpm: 100000, monthlyBudgetUsd: 0 },
  },
  openai: {
    baseUrl: "https://api.openai.com",
    apiPrefix: "/v1",
    defaults: { rateLimitRpm: 60, rateLimitTpm: 100000, monthlyBudgetUsd: 0 },
  },
  custom: {
    // Owner-typed base URL (validated by the existing SSRF guard).
    baseUrl: "",
    apiPrefix: "/v1",
    defaults: { rateLimitRpm: 60, rateLimitTpm: 100000, monthlyBudgetUsd: 0 },
  },
};

/**
 * Returns the preset for an id, falling back to `custom` for unknown/empty
 * ids. Prototype properties (constructor, toString, ...) never resolve.
 * @param {string} [presetId]
 * @returns {{ baseUrl: string, apiPrefix: string, defaults: { rateLimitRpm: number, rateLimitTpm: number, monthlyBudgetUsd: number } }}
 */
export function getPreset(presetId) {
  const key = String(presetId ?? "").trim();
  if (Object.prototype.hasOwnProperty.call(PROVIDER_PRESETS, key)) {
    return PROVIDER_PRESETS[key];
  }
  return PROVIDER_PRESETS.custom;
}

/**
 * Normalizes a base URL to the storage convention: trims, strips trailing
 * slashes, strips one trailing `/v1` segment (case-insensitive); for the
 * `google` preset also strips one trailing `/v1beta/openai`. Returns "" for
 * empty input. Idempotent — safe to apply on read and on write.
 * @param {string} baseUrl - Raw base URL as typed/stored
 * @param {string} [presetId="custom"] - Preset id (drives the google rule)
 * @returns {string} Normalized base URL ("" when empty)
 */
export function normalizeBaseUrl(baseUrl, presetId = "custom") {
  let url = String(baseUrl ?? "").trim();
  if (!url) return "";
  url = url.replace(/\/+$/, "");
  // One trailing /v1 segment (case-insensitive), e.g. "https://x.com/v1".
  if (url.toLowerCase().endsWith("/v1")) {
    url = url.slice(0, -"/v1".length);
  }
  // Google additionally stores without the /v1beta/openai prefix. Checked
  // after the /v1 strip so ".../v1beta/openai/v1" normalizes fully.
  if (getPreset(presetId).apiPrefix === "/v1beta/openai") {
    const suffix = "/v1beta/openai";
    if (url.toLowerCase().endsWith(suffix)) {
      url = url.slice(0, -suffix.length);
    }
  }
  return url.replace(/\/+$/, "");
}

/**
 * Builds the full call URL for a provider endpoint:
 * `${normalizeBaseUrl(baseUrl, preset)}${apiPrefix}${endpoint}`.
 * Use for /chat/completions, /models, and every other provider call —
 * no hand-built URLs elsewhere.
 * @param {Object} provider
 * @param {string} provider.baseUrl - Stored base URL (with or without /v1)
 * @param {string} [provider.preset="custom"] - Preset id
 * @param {string} endpoint - Endpoint path (always starts with "/")
 * @returns {string} Full URL, e.g. "https://x.com/v1/chat/completions"
 */
export function buildProviderUrl({ baseUrl, preset = "custom" }, endpoint) {
  const { apiPrefix } = getPreset(preset);
  const base = normalizeBaseUrl(baseUrl, preset);
  const path = String(endpoint ?? "");
  const normalizedPath = path && !path.startsWith("/") ? `/${path}` : path;
  return `${base}${apiPrefix}${normalizedPath}`;
}

/**
 * Model-id hints that mark a model as strong/reasoning (vs fast/chat).
 * Parameter-size tokens >= ~60B, plus flagship model names. Matched
 * case-insensitively as substrings of the model id. Exported so tests pin
 * the list. Checked AFTER FAST_MODEL_HINTS: a fast-family model keeps the
 * fast verdict even when a strong hint also matches (e.g. "gpt-4o-mini"
 * matches both "gpt-4" and "mini" — mini wins).
 */
export const STRONG_MODEL_HINTS = [
  // Parameter-size tokens (>= ~60B).
  "70b", "72b", "90b", "235b", "253b", "340b", "405b", "550b", "671b",
  // Flagship / reasoning names.
  "deepseek-r1", "deepseek-chat", "deepseek-v3", "gpt-4", "gpt-5", "o1", "o3", "ultra", "opus", "reasoning",
];

/**
 * Model-id hints that mark a model as fast/lightweight (mini/nano/flash/
 * small families and small parameter counts). Matched case-insensitively as
 * substrings of the model id. Checked BEFORE STRONG_MODEL_HINTS so a fast
 * model is never mislabeled strong when both hint lists match (e.g.
 * "gpt-4o-mini" matches the strong hint "gpt-4" — the fast hint "mini"
 * wins and the model is tagged "chat-fast"). Exported so tests pin the list.
 */
export const FAST_MODEL_HINTS = [
  "mini", "nano", "flash", "lite", "small", "instant", "haiku",
  "8b", "7b", "6b", "4b", "3b", "1b",
];

/**
 * Heuristic purpose tag for a model id: "chat-fast" when the id matches a
 * fast hint (FAST_MODEL_HINTS, checked first so fast wins over strong), else
 * "chat-strong" when it matches a strong hint (STRONG_MODEL_HINTS), else
 * "chat-fast". Unknown models default to "chat-fast" and remain editable.
 * The presetId parameter is accepted for call-site symmetry; the heuristic
 * is preset-agnostic today.
 * @param {string} modelId - Model identifier (e.g. "qwen/qwen3-235b-a22b")
 * @param {string} [presetId="custom"] - Preset id (unused by the heuristic)
 * @returns {"chat-fast"|"chat-strong"}
 */
export function defaultPurposeForModel(modelId, presetId = "custom") {
  const id = String(modelId ?? "").toLowerCase();
  if (!id) return "chat-fast";
  if (FAST_MODEL_HINTS.some((hint) => id.includes(hint))) return "chat-fast";
  const strong = STRONG_MODEL_HINTS.some((hint) => id.includes(hint));
  return strong ? "chat-strong" : "chat-fast";
}