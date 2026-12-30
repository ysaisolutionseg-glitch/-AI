// AI Provider Registry — database-backed provider management with encryption.
// Dependency-injected for testability:
// createProviderRegistry({ query, validateBaseUrl, fetchImpl, recordEvent, onUsage })
//
// This module NEVER imports db-service/cost-tracking: the health-event sink
// (recordEvent) and the usage hook (onUsage) arrive as optional factory deps,
// wired to the real implementations only in lib/ai/shared-registry.js.

import { v4 as uuidv4 } from "uuid";
import { encryptSecret, decryptSecret } from "./provider-secrets.js";
import {
  PROVIDER_PRESETS,
  normalizeBaseUrl,
  buildProviderUrl,
  defaultPurposeForModel,
} from "./presets.js";

// Purpose values accepted on write paths (and mapped on read).
const VALID_PURPOSES = ["chat-fast", "chat-strong"];

// A provider marked `down` stays out of the chain for these milliseconds; the
// probe cron and an expired cooldown are the two ways back in.
export const PROVIDER_COOLDOWN_MS = 5 * 60 * 1000;

// Whole-request budget for one provider call (prompt upload + model
// generation + response body). LLM generation routinely takes longer than the
// SSRF-safe fetch's 5s default, so provider calls carry their own, larger
// timeout; without it every real LLM reply slower than 5s is aborted and
// recorded as a provider failure. Override with AI_PROVIDER_TIMEOUT_MS.
export const PROVIDER_TIMEOUT_MS = Number(process.env.AI_PROVIDER_TIMEOUT_MS || 60000);

/**
 * Sanitizes a provider error before it is stored in `last_error` or an
 * llm_events detail: collapses whitespace, strips key-like tokens
 * (`sk-…`, `api_key…`, `bearer …`), and truncates to 200 chars. Thrown
 * (network) errors carry no safe text and always become "Connection failed" —
 * raw upstream bodies and key material never reach the database.
 * @param {*} error - Error instance, message, or status string (e.g. "HTTP 500")
 * @returns {string} Sanitized error text ("" for empty input)
 */
export function sanitizeProviderError(error) {
  if (error instanceof Error) return "Connection failed";
  let text = String(error ?? "").replace(/\s+/g, " ").trim();
  text = text.replace(/(sk-|api[_-]?key|bearer)\S*/gi, "").replace(/\s+/g, " ").trim();
  return text.slice(0, 200);
}

/**
 * Normalizes an injectable clock value (Date, ms number, or absent) to an ISO
 * timestamp string.
 * @param {Date|number|string|undefined} [now]
 * @returns {string} ISO timestamp
 */
function toNowIso(now) {
  if (now instanceof Date) return now.toISOString();
  if (now !== undefined && now !== null) return new Date(Number(now)).toISOString();
  return new Date().toISOString();
}

/**
 * Normalizes an injectable clock value (Date, ms number, or absent) to epoch
 * milliseconds for comparisons.
 * @param {Date|number|string|undefined} [now]
 * @returns {number} Epoch milliseconds
 */
function toNowMs(now) {
  if (now instanceof Date) return now.getTime();
  if (now !== undefined && now !== null) return Number(now);
  return Date.now();
}

/**
 * Validates a preset id for write paths. Empty/missing → "custom"; unknown
 * ids are rejected (getPreset's custom fallback is for reads only).
 * @param {string} presetId
 * @returns {string} Validated preset id
 * @throws {Error} "Invalid preset" for unknown ids
 */
function validatePresetId(presetId) {
  const key = String(presetId ?? "").trim();
  if (!key) return "custom";
  if (!Object.prototype.hasOwnProperty.call(PROVIDER_PRESETS, key)) {
    throw new Error("Invalid preset");
  }
  return key;
}

/**
 * Validates a purpose value for write paths.
 * @param {string} purpose
 * @returns {"chat-fast"|"chat-strong"} Validated purpose
 * @throws {Error} "Invalid purpose" for values outside the allowed set
 */
function validatePurpose(purpose) {
  const value = String(purpose ?? "").trim();
  if (!VALID_PURPOSES.includes(value)) {
    throw new Error("Invalid purpose");
  }
  return value;
}

/**
 * Creates a provider registry instance.
 * @param {Object} deps - Dependencies
 * @param {Function} deps.query - Async function(sql, params) returning { rows: [] }
 * @param {Function} deps.validateBaseUrl - Function(url) => boolean (SSRF protection)
 * @param {Function} deps.fetchImpl - Fetch implementation for testConnection
 * @param {Function} [deps.recordEvent] - Optional async sink for model events
 *   ({ tenantId, providerId, providerName, model, eventType, detail }).
 *   Failures are swallowed and logged — health bookkeeping never breaks a call.
 * @param {Function} [deps.onUsage] - Optional factory-level usage hook
 *   ({ tenantId, providerId, providerName, model, totalTokens }) awaited after
 *   a successful provider call. A per-call `onUsage` argument overrides it.
 * @returns {Object} Registry with list, create, update, setEnabled, getChain,
 *   testConnection, generateReplyWithProviders, recordProviderSuccess,
 *   recordProviderFailure, selectProviderChain, probeProvider, listUnhealthy
 */
export function createProviderRegistry({ query, validateBaseUrl, fetchImpl, recordEvent, onUsage: factoryOnUsage }) {
  if (typeof query !== "function") throw new Error("query function is required");
  if (typeof validateBaseUrl !== "function") throw new Error("validateBaseUrl function is required");
  if (typeof fetchImpl !== "function") throw new Error("fetchImpl function is required");

  /**
   * Emits one model event through the injected sink (no-op when absent).
   * Never throws: a failing sink is logged (event name only, no details) and
   * swallowed so health bookkeeping cannot break a chat turn or a probe.
   * @param {Object} event - { tenantId, providerId, providerName, model, eventType, detail }
   * @returns {Promise<void>}
   */
  async function emitEvent(event) {
    if (typeof recordEvent !== "function") return;
    try {
      await recordEvent(event);
    } catch {
      console.error("provider registry: recordEvent failed");
    }
  }

  /**
   * Maps database row to provider object (apiKey excluded by default).
   * @param {Object} row
   * @param {boolean} includeKey - Whether to include decrypted apiKey
   * @returns {Object}
   */
  function mapRow(row, includeKey = false) {
    const provider = {
      id: row.id,
      tenantId: row.tenant_id,
      name: row.name,
      // Stored /v1-free; normalized on read so old rows keep working.
      baseUrl: normalizeBaseUrl(row.base_url, row.preset),
      model: row.model || '',
      enabled: row.enabled,
      priority: row.priority,
      rateLimitRpm: row.rate_limit_rpm,
      rateLimitTpm: row.rate_limit_tpm,
      monthlyBudgetUsd: Number(row.monthly_budget_usd),
      // Milestone-2 columns (migration v7), with fallbacks for old rows.
      preset: row.preset || "custom",
      purpose: row.purpose === "chat-strong" ? "chat-strong" : "chat-fast",
      status:
        row.enabled === false
          ? "disabled"
          : row.status === "suspect" || row.status === "down"
            ? row.status
            : "healthy",
      lastError: row.last_error ?? null,
      consecutiveFailures: Number(row.consecutive_failures ?? 0),
      lastCheckedAt: row.last_checked_at ?? null,
      cooldownUntil: row.cooldown_until ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
    if (includeKey && row.api_key_encrypted) {
      try {
        provider.apiKey = decryptSecret(row.api_key_encrypted);
      } catch {
        provider.apiKey = null; // Decryption failed (key rotation, etc.)
      }
    }
    return provider;
  }

  /**
   * Lists providers for a tenant (and optionally global).
   * @param {Object} options
   * @param {string} options.tenantId - Tenant ID (empty string for global only)
   * @param {boolean} [options.enabled] - Filter by enabled status
   * @returns {Promise<Array>} Providers ordered by priority ASC, name ASC
   */
  async function list({ tenantId, enabled }) {
    let sql = `
      SELECT id, tenant_id, name, base_url, model, enabled, priority,
             rate_limit_rpm, rate_limit_tpm, monthly_budget_usd,
             preset, purpose, status, last_error, consecutive_failures,
             last_checked_at, cooldown_until,
             api_key_encrypted, created_at, updated_at
      FROM ai_providers
      WHERE tenant_id = $1
    `;
    const params = [tenantId];

    if (typeof enabled === "boolean") {
      sql += ` AND enabled = $${params.length + 1}`;
      params.push(enabled);
    }

    sql += ` ORDER BY priority ASC, name ASC`;

    const result = await query(sql, params);
    return result.rows.map((row) => mapRow(row, false));
  }

  /**
   * Creates a new provider.
   * @param {Object} input
   * @param {string} input.tenantId - Tenant ID (empty string for global)
   * @param {string} input.name - Provider name (unique per tenant)
   * @param {string} input.baseUrl - Base URL (validated via validateBaseUrl)
   * @param {string} input.apiKey - API key (will be encrypted)
   * @param {boolean} [input.enabled=true]
   * @param {number} [input.priority=100]
   * @param {number} [input.rateLimitRpm=60]
   * @param {number} [input.rateLimitTpm=100000]
   * @param {number} [input.monthlyBudgetUsd=0]
   * @param {string} [input.preset="custom"] - Preset id (unknown ids rejected)
   * @param {"chat-fast"|"chat-strong"} [input.purpose] - Defaults to defaultPurposeForModel(model, preset)
   * @returns {Promise<Object>} Created provider (without apiKey)
   */
  async function create({ tenantId, name, baseUrl, model, apiKey, enabled = true, priority = 100, rateLimitRpm = 60, rateLimitTpm = 100000, monthlyBudgetUsd = 0, preset = "custom", purpose }) {
    // Validate required fields
    if (!tenantId && tenantId !== "") throw new Error("tenantId is required (use empty string for global)");
    if (!name) throw new Error("name is required");
    if (!baseUrl) throw new Error("baseUrl is required");
    if (!model) throw new Error("model is required");
    if (!apiKey) throw new Error("apiKey is required");

    // Validate preset and purpose (write paths reject unknown values)
    const presetId = validatePresetId(preset);
    const purposeValue =
      purpose === undefined || purpose === ""
        ? defaultPurposeForModel(model, presetId)
        : validatePurpose(purpose);

    // Normalize baseUrl to the /v1-free convention BEFORE SSRF validation
    const normalizedBaseUrl = normalizeBaseUrl(baseUrl, presetId);
    if (!(await validateBaseUrl(normalizedBaseUrl))) {
      throw new Error("Invalid baseUrl: must be HTTPS and not point to localhost/private IPs");
    }

    // Check for duplicate (tenant_id, name)
    const existing = await query(
      `SELECT id FROM ai_providers WHERE tenant_id = $1 AND name = $2`,
      [tenantId, name]
    );
    if (existing.rows.length > 0) {
      throw new Error(`Provider '${name}' already exists for this tenant`);
    }

    // Encrypt apiKey
    const apiKeyEncrypted = encryptSecret(apiKey);

    const id = uuidv4();
    const now = new Date().toISOString();

    const result = await query(
      `INSERT INTO ai_providers (
        id, tenant_id, name, base_url, model, api_key_encrypted,
        enabled, priority, rate_limit_rpm, rate_limit_tpm, monthly_budget_usd,
        preset, purpose, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
      RETURNING id, tenant_id, name, base_url, model, enabled, priority,
                rate_limit_rpm, rate_limit_tpm, monthly_budget_usd,
                preset, purpose, status, last_error, consecutive_failures,
                last_checked_at, cooldown_until, created_at, updated_at`,
      [id, tenantId, name, normalizedBaseUrl, model, apiKeyEncrypted, enabled, priority, rateLimitRpm, rateLimitTpm, monthlyBudgetUsd, presetId, purposeValue, now, now]
    );

    return mapRow(result.rows[0], false);
  }

  /**
   * Updates a provider by ID.
   * @param {string} id - Provider ID
   * @param {Object} updates - Fields to update (apiKey, enabled, priority, rateLimitRpm, rateLimitTpm, monthlyBudgetUsd, baseUrl, preset, purpose, model)
   * @returns {Promise<Object>} Updated provider (without apiKey)
   */
  async function update(id, updates) {
    // Check provider exists (preset is needed to normalize baseUrl correctly)
    const existing = await query(
      `SELECT id, tenant_id, name, preset FROM ai_providers WHERE id = $1`,
      [id]
    );
    if (existing.rows.length === 0) {
      throw new Error("Provider not found");
    }
    const { tenant_id: tenantId, name, preset: existingPreset } = existing.rows[0];

    // Effective preset: the updated value when provided, else the stored one.
    // baseUrl is normalized with this preset (google strips /v1beta/openai).
    let effectivePreset = existingPreset || "custom";
    if (updates.preset !== undefined) {
      effectivePreset = validatePresetId(updates.preset);
    }

    const allowedFields = [
      "enabled",
      "priority",
      "rateLimitRpm",
      "rateLimitTpm",
      "monthlyBudgetUsd",
      "baseUrl",
      "apiKey",
      "model",
      "preset",
      "purpose",
    ];

    const setClauses = [];
    const params = [id];
    let paramIndex = 2;

    for (const [key, value] of Object.entries(updates)) {
      if (!allowedFields.includes(key)) continue; // Ignore tenantId, name, etc.
      if (value === undefined) continue;

      let column;
      switch (key) {
        case "enabled": column = "enabled"; break;
        case "priority": column = "priority"; break;
        case "rateLimitRpm": column = "rate_limit_rpm"; break;
        case "rateLimitTpm": column = "rate_limit_tpm"; break;
        case "monthlyBudgetUsd": column = "monthly_budget_usd"; break;
        case "baseUrl": column = "base_url"; break;
        case "apiKey": column = "api_key_encrypted"; break;
        case "model": column = "model"; break;
        case "preset": column = "preset"; break;
        case "purpose": column = "purpose"; break;
      }

      if (key === "baseUrl") {
        // Normalize to the /v1-free convention with the effective preset,
        // then apply SSRF protection.
        const normalized = normalizeBaseUrl(value, effectivePreset);
        if (!(await validateBaseUrl(normalized))) {
          throw new Error("Invalid baseUrl: must be HTTPS and not point to localhost/private IPs");
        }
        setClauses.push(`${column} = $${paramIndex++}`);
        params.push(normalized);
      } else if (key === "apiKey") {
        if (!value) throw new Error("apiKey cannot be empty");
        setClauses.push(`${column} = $${paramIndex++}`);
        params.push(encryptSecret(value));
      } else if (key === "model") {
        if (!value) throw new Error("model cannot be empty");
        setClauses.push(`${column} = $${paramIndex++}`);
        params.push(value);
      } else if (key === "purpose") {
        setClauses.push(`${column} = $${paramIndex++}`);
        params.push(validatePurpose(value));
      } else if (key === "preset") {
        setClauses.push(`${column} = $${paramIndex++}`);
        params.push(effectivePreset); // Already validated above
      } else {
        setClauses.push(`${column} = $${paramIndex++}`);
        params.push(value);
      }
    }

    if (setClauses.length === 0) {
      // No valid fields to update, return current
      return getById(id);
    }

    setClauses.push(`updated_at = $${paramIndex++}`);
    params.push(new Date().toISOString());

    const result = await query(
      `UPDATE ai_providers SET ${setClauses.join(", ")} WHERE id = $1
       RETURNING id, tenant_id, name, base_url, model, enabled, priority,
                 rate_limit_rpm, rate_limit_tpm, monthly_budget_usd,
                 preset, purpose, status, last_error, consecutive_failures,
                 last_checked_at, cooldown_until, created_at, updated_at`,
      params
    );

    return mapRow(result.rows[0], false);
  }

  /**
   * Gets a provider by ID (internal helper).
   * @param {string} id
   * @returns {Promise<Object|null>}
   */
  async function getById(id) {
    const result = await query(
      `SELECT id, tenant_id, name, base_url, model, enabled, priority,
              rate_limit_rpm, rate_limit_tpm, monthly_budget_usd,
              preset, purpose, status, last_error, consecutive_failures,
              last_checked_at, cooldown_until, created_at, updated_at
       FROM ai_providers WHERE id = $1`,
      [id]
    );
    return result.rows.length > 0 ? mapRow(result.rows[0], false) : null;
  }

  /**
   * Enables or disables a provider.
   * @param {string} id - Provider ID
   * @param {boolean} enabled - New enabled state
   * @returns {Promise<Object>} Updated provider
   */
  async function setEnabled(id, enabled) {
    const result = await query(
      `UPDATE ai_providers SET enabled = $1, updated_at = $2 WHERE id = $3
       RETURNING id, tenant_id, name, base_url, model, enabled, priority,
                 rate_limit_rpm, rate_limit_tpm, monthly_budget_usd,
                 preset, purpose, status, last_error, consecutive_failures,
                 last_checked_at, cooldown_until, created_at, updated_at`,
      [enabled, new Date().toISOString(), id]
    );
    if (result.rows.length === 0) {
      throw new Error("Provider not found");
    }
    return mapRow(result.rows[0], false);
  }

  /**
   * Deletes a provider by ID.
   * @param {string} id - Provider ID
   * @returns {Promise<void>}
   */
  async function remove(id) {
    const result = await query(`DELETE FROM ai_providers WHERE id = $1 RETURNING id`, [id]);
    if (result.rows.length === 0) {
      throw new Error("Provider not found");
    }
  }

  /**
   * Gets the fallback chain for a tenant: enabled tenant providers (by priority),
   * then enabled global providers (by priority). Includes decrypted apiKey.
   * @param {Object} options
   * @param {string} options.tenantId - Tenant ID
   * @returns {Promise<Array>} Ordered providers with apiKey
   */
  async function getChain({ tenantId }) {
    try {
      // Get enabled tenant providers
      const tenantResult = await query(
        `SELECT id, tenant_id, name, base_url, model, enabled, priority,
                rate_limit_rpm, rate_limit_tpm, monthly_budget_usd,
                preset, purpose, status, last_error, consecutive_failures,
                last_checked_at, cooldown_until,
                api_key_encrypted, created_at, updated_at
         FROM ai_providers
         WHERE tenant_id = $1 AND enabled = true
         ORDER BY priority ASC, name ASC`,
        [tenantId]
      );

      // Get enabled global providers
      const globalResult = await query(
        `SELECT id, tenant_id, name, base_url, model, enabled, priority,
                rate_limit_rpm, rate_limit_tpm, monthly_budget_usd,
                preset, purpose, status, last_error, consecutive_failures,
                last_checked_at, cooldown_until,
                api_key_encrypted, created_at, updated_at
         FROM ai_providers
         WHERE tenant_id = '' AND enabled = true
         ORDER BY priority ASC, name ASC`
      );

      const chain = [
        ...tenantResult.rows.map((row) => mapRow(row, true)),
        ...globalResult.rows.map((row) => mapRow(row, true)),
      ];

      return chain;
    } catch (err) {
      // Database not configured or other error - return empty chain
      // This allows fallback to default adapter
      // Log sanitized error (event name only, no sensitive details)
      console.error("getChain: provider chain unavailable");
      return [];
    }
  }

  /**
   * Records a successful call/probe for a provider: status back to healthy,
   * counters and last_error/cooldown cleared, last_checked_at stamped. When
   * the previous status was suspect or down, a `provider_restored` event is
   * emitted. Best-effort: failures are logged and swallowed, never thrown.
   * @param {string} providerId - Provider ID
   * @param {Object} [options]
   * @param {"call"|"probe"} [options.source="call"] - What succeeded (event detail context)
   * @param {Date|number} [options.now] - Injectable clock (Date or ms)
   * @returns {Promise<void>}
   */
  async function recordProviderSuccess(providerId, { source = "call", now } = {}) {
    try {
      const previous = await query(
        `SELECT id, tenant_id, name, model, status FROM ai_providers WHERE id = $1`,
        [providerId],
      );
      const row = previous?.rows?.[0];
      if (!row) return; // Nothing to record (removed between check and write)
      // Capture the transition state BEFORE the UPDATE overwrites it.
      const previousStatus = row.status;

      await query(
        `UPDATE ai_providers
         SET status = $2, consecutive_failures = $3, last_error = $4,
             cooldown_until = $5, last_checked_at = $6
         WHERE id = $1`,
        [providerId, "healthy", 0, null, null, toNowIso(now)],
      );

      if (previousStatus === "suspect" || previousStatus === "down") {
        await emitEvent({
          tenantId: row.tenant_id ?? null,
          providerId,
          providerName: row.name ?? null,
          model: row.model ?? null,
          eventType: "provider_restored",
          detail: source === "probe" ? "Recovered via health probe" : "Recovered after successful call",
        });
      }
    } catch {
      console.error("provider registry: recordProviderSuccess failed");
    }
  }

  /**
   * Records a failed call/probe for a provider: increments
   * consecutive_failures, stores the sanitized error and stamps
   * last_checked_at. 1 failure → status suspect + `provider_failure` event;
   * ≥ 2 → status down with cooldown_until = now + PROVIDER_COOLDOWN_MS and an
   * additional `provider_down` event (a failure while already down refreshes
   * the cooldown and emits only `provider_failure`). Best-effort: failures are
   * logged and swallowed, never thrown.
   * @param {string} providerId - Provider ID
   * @param {Object} [options]
   * @param {*} [options.error] - Error instance (→ "Connection failed"), message or status string
   * @param {"call"|"probe"} [options.source="call"] - What failed (event detail context)
   * @param {Date|number} [options.now] - Injectable clock (Date or ms)
   * @returns {Promise<void>}
   */
  async function recordProviderFailure(providerId, { error, source = "call", now } = {}) {
    try {
      const previous = await query(
        `SELECT id, tenant_id, name, model, status, consecutive_failures FROM ai_providers WHERE id = $1`,
        [providerId],
      );
      const row = previous?.rows?.[0];
      if (!row) return; // Nothing to record (removed between check and write)

      // No error text passed: fall back to a source-derived detail so
      // last_error/detail are never empty strings.
      const sanitized =
        error === undefined
          ? source === "probe"
            ? "Health probe failed"
            : "Call failed"
          : sanitizeProviderError(error);
      const failures = Number(row.consecutive_failures ?? 0) + 1;
      const wasDown = row.status === "down";
      const isDown = failures >= 2;
      const nowMs = toNowMs(now);
      const cooldownUntil = isDown ? new Date(nowMs + PROVIDER_COOLDOWN_MS).toISOString() : null;

      await query(
        `UPDATE ai_providers
         SET status = $2, consecutive_failures = $3, last_error = $4,
             last_checked_at = $5, cooldown_until = $6
         WHERE id = $1`,
        [providerId, isDown ? "down" : "suspect", failures, sanitized, toNowIso(now), cooldownUntil],
      );

      const eventBase = {
        tenantId: row.tenant_id ?? null,
        providerId,
        providerName: row.name ?? null,
        model: row.model ?? null,
        detail: sanitized,
      };
      await emitEvent({ ...eventBase, eventType: "provider_failure" });
      if (isDown && !wasDown) {
        await emitEvent({ ...eventBase, eventType: "provider_down" });
      }
    } catch {
      console.error("provider registry: recordProviderFailure failed");
    }
  }

  /**
   * Selects the effective call chain for a tenant: getChain rows filtered to
   * effectively-healthy providers (drop `disabled`; drop `down` while
   * cooldown_until is still in the future), then ordered: purpose match first,
   * tenant-before-global, priority ASC, name ASC. Keys stay decrypted for the
   * failover loop.
   * @param {Object} options
   * @param {string} options.tenantId - Tenant ID
   * @param {"chat-fast"|"chat-strong"} [options.purpose="chat-fast"] - Providers with this purpose sort first
   * @param {Date|number} [options.now] - Injectable clock (Date or ms) for the cooldown check
   * @returns {Promise<Array>} Ordered providers with decrypted apiKey
   */
  async function selectProviderChain({ tenantId, purpose = "chat-fast", now } = {}) {
    const chain = await getChain({ tenantId });
    const nowMs = toNowMs(now);
    const healthy = chain.filter((provider) => {
      if (provider.status === "disabled") return false;
      if (provider.status === "down") {
        const cooldownMs = provider.cooldownUntil ? new Date(provider.cooldownUntil).getTime() : NaN;
        if (!Number.isNaN(cooldownMs) && cooldownMs > nowMs) return false;
      }
      return true;
    });
    const purposeRank = (p) => (p.purpose === purpose ? 0 : 1);
    const scopeRank = (p) => (p.tenantId ? 0 : 1);
    return [...healthy].sort(
      (a, b) =>
        purposeRank(a) - purposeRank(b) ||
        scopeRank(a) - scopeRank(b) ||
        (a.priority ?? 0) - (b.priority ?? 0) ||
        String(a.name ?? "").localeCompare(String(b.name ?? "")),
    );
  }

  /**
   * Lists enabled providers whose health status is `down` or `suspect` — the
   * probe cron's work list. Ordered by priority ASC, name ASC; keys excluded.
   * @returns {Promise<Array>} Unhealthy providers (without apiKey)
   */
  async function listUnhealthy() {
    const result = await query(
      `SELECT id, tenant_id, name, base_url, model, enabled, priority,
              rate_limit_rpm, rate_limit_tpm, monthly_budget_usd,
              preset, purpose, status, last_error, consecutive_failures,
              last_checked_at, cooldown_until, created_at, updated_at
       FROM ai_providers
       WHERE status IN ('down', 'suspect') AND enabled = true
       ORDER BY priority ASC, name ASC`,
      [],
    );
    return result.rows.map((row) => mapRow(row, false));
  }

  /**
   * Probes a provider with a 1-token ping through the shared URL builder
   * (POST <base><apiPrefix>/chat/completions, max_tokens: 1). Success records
   * the provider healthy (provider_restored when it was suspect/down);
   * failure records it through the suspect/down ladder.
   * @param {string} id - Provider ID
   * @returns {Promise<Object>} { success, providerId, latencyMs, error? }
   */
  async function probeProvider(id) {
    const result = await query(
      `SELECT id, tenant_id, name, base_url, model, enabled, preset, api_key_encrypted
       FROM ai_providers WHERE id = $1`,
      [id],
    );
    if (result.rows.length === 0) {
      throw new Error("Provider not found");
    }
    const provider = result.rows[0];
    if (!provider.enabled) {
      throw new Error("Provider is disabled");
    }

    let apiKey;
    try {
      apiKey = decryptSecret(provider.api_key_encrypted);
    } catch {
      await recordProviderFailure(id, { error: "Failed to decrypt API key", source: "probe" });
      return { success: false, providerId: id, latencyMs: 0, error: "Connection failed" };
    }

    const probeUrl = buildProviderUrl({ baseUrl: provider.base_url, preset: provider.preset }, "/chat/completions");
    const start = Date.now();
    try {
      const response = await fetchImpl(probeUrl, {
        method: "POST",
        timeoutMs: PROVIDER_TIMEOUT_MS,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: provider.model,
          messages: [{ role: "user", content: "ping" }],
          max_tokens: 1,
        }),
      });
      const latencyMs = Date.now() - start;
      if (response.ok) {
        await recordProviderSuccess(id, { source: "probe" });
        return { success: true, providerId: id, latencyMs };
      }
      await recordProviderFailure(id, { error: `HTTP ${response.status}`, source: "probe" });
      return { success: false, providerId: id, latencyMs, error: "Connection failed" };
    } catch (err) {
      const latencyMs = Date.now() - start;
      // Thrown (network) errors sanitize to "Connection failed".
      await recordProviderFailure(id, { error: err, source: "probe" });
      return { success: false, providerId: id, latencyMs, error: "Connection failed" };
    }
  }

  /**
   * Tests connection to a provider's API.
   * @param {string} id - Provider ID
   * @returns {Promise<Object>} { success, providerId, latencyMs, error? }
   */
  async function testConnection(id) {
    const result = await query(
      `SELECT id, tenant_id, name, base_url, model, enabled, preset, api_key_encrypted
       FROM ai_providers WHERE id = $1`,
      [id]
    );

    if (result.rows.length === 0) {
      throw new Error("Provider not found");
    }

    const provider = result.rows[0];

    if (!provider.enabled) {
      throw new Error("Provider is disabled");
    }

    let apiKey;
    try {
      apiKey = decryptSecret(provider.api_key_encrypted);
    } catch {
      return {
        success: false,
        providerId: id,
        latencyMs: 0,
        error: "Failed to decrypt API key",
      };
    }

    // Probe the preset's models endpoint (e.g. /v1/models, or Google's
    // /v1beta/openai/models) via the shared URL builder.
    const testUrl = buildProviderUrl({ baseUrl: provider.base_url, preset: provider.preset }, "/models");

    const start = Date.now();
    try {
      const response = await fetchImpl(testUrl, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
      });
      const latencyMs = Date.now() - start;

      if (response.ok) {
        return { success: true, providerId: id, latencyMs };
      } else {
        return {
          success: false,
          providerId: id,
          latencyMs,
          // Sanitize upstream status/statusText so no upstream details leak.
          error: "Connection failed",
        };
      }
    } catch (err) {
      const latencyMs = Date.now() - start;
      // Sanitize network errors to avoid leaking internal details
      return {
        success: false,
        providerId: id,
        latencyMs,
        error: "Connection failed",
      };
    }
  }

  /**
   * Generates a reply using the effective provider chain for a tenant.
   * Selects via selectProviderChain (purpose match first, tenant-before-global,
   * health-filtered), tries each provider in order, and on any failure records
   * it (recordProviderFailure) and immediately continues — the failover keeps
   * the turn alive. Failures that fail over include: HTTP errors (429/5xx/…),
   * thrown network/timeout errors, JSON-shaped content that does not parse
   * ("Malformed JSON reply"), and empty replies without a cannotAnswer signal
   * ("Empty provider reply" — an empty bubble is never sent; if every provider
   * is empty the null result sends the turn to the deterministic engine).
   * Plain-text (non-JSON) provider content is tolerated as a plain reply.
   * On success the result object is fully constructed FIRST;
   * only then are the provider marked healthy (recordProviderSuccess) and,
   * when the response carries usage.total_tokens > 0, the usage hook (per-call
   * overriding the factory-level one) awaited — each inside its own try/catch
   * as the last actions before the return, so no bookkeeping step can break
   * the reply or flip the turn into a recorded failure.
   * @param {Object} options
   * @param {string} options.tenantId - Tenant ID
   * @param {Object} options.args - Arguments passed to the provider (message, state, systemPrompt, tools, etc.)
   * @param {Function} options.checkRateLimit - Async function(provider) => { allowed: boolean, reason?: string }
   * @param {"chat-fast"|"chat-strong"} [options.purpose="chat-fast"] - Purpose whose providers sort first
   * @param {Function} [options.onUsage] - Per-call usage hook, overrides the factory-level one
   * @returns {Promise<Object|null>} Reply object (with cannotAnswer) or null to fall back to default adapter
   */
  async function generateReplyWithProviders({ tenantId, args, checkRateLimit, purpose = "chat-fast", onUsage }) {
    if (!tenantId) throw new Error("tenantId is required");
    if (typeof checkRateLimit !== "function") throw new Error("checkRateLimit function is required");

    // Effective chain: purpose-matched, health-filtered, tenant-before-global
    const chain = await selectProviderChain({ tenantId, purpose });

    if (chain.length === 0) {
      return null; // No configured providers, fall back to default adapter
    }

    const {
      message,
      quickReply,
      state,
      systemPrompt,
      tools,
      executeTool,
      messages = [],
    } = args || {};

    const currentTurn = quickReply ? String(quickReply) : message ? String(message) : "";
    if (!currentTurn && messages.length === 0) {
      return null; // Nothing to process
    }

    // Build conversation messages
    const conversation = messages.map((m) => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: m.content,
    }));
    if (currentTurn) {
      conversation.push({ role: "user", content: currentTurn });
    }

    const requestMessages = [{ role: "system", content: systemPrompt || "" }, ...conversation];

    // Try each provider in order
    for (const provider of chain) {
      if (!provider.apiKey) {
        // Skip providers with missing/undecryptable keys
        continue;
      }

      // Check rate limit before attempting
      const rateLimitResult = await checkRateLimit(provider);
      if (rateLimitResult && rateLimitResult.allowed === false) {
        // Rate limited - skip this provider and try the next one
        continue;
      }

      // Chat URL via the shared builder (adds the preset's /v1 prefix —
      // previously missing here).
      const chatUrl = buildProviderUrl({ baseUrl: provider.baseUrl, preset: provider.preset }, "/chat/completions");

      try {
        const response = await fetchImpl(chatUrl, {
          method: "POST",
          timeoutMs: PROVIDER_TIMEOUT_MS,
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${provider.apiKey}`,
          },
          body: JSON.stringify({
            model: provider.model,
            temperature: 0.7,
            messages: requestMessages,
            tools: tools || undefined,
            tool_choice: tools && tools.length > 0 ? "auto" : undefined,
          }),
        });

        if (!response.ok) {
          // Provider returned an HTTP error: record it and fail over. The
          // status code is safe to store; upstream bodies never are.
          await recordProviderFailure(provider.id, { error: `HTTP ${response.status}`, source: "call" });
          continue;
        }

        const json = await response.json();
        const assistantMessage = json?.choices?.[0]?.message || {};
        // Usage is read from the response that produced the final message
        // (the tool round's response when one ran successfully).
        let usagePayload = json;

        // Handle tool calls if present
        const toolCalls = Array.isArray(assistantMessage?.tool_calls) ? assistantMessage.tool_calls : [];
        let finalAssistantMessage = assistantMessage;

        if (toolCalls.length > 0 && typeof executeTool === "function") {
          const declared = new Set(
            (Array.isArray(tools) ? tools : [])
              .map((tool) => tool?.function?.name)
              .filter(Boolean),
          );

          const toolMessages = [{ role: "assistant", content: assistantMessage.content ?? null, tool_calls: toolCalls }];

          for (const call of toolCalls) {
            const name = call?.function?.name;
            let callArgs = {};
            try {
              callArgs = JSON.parse(call?.function?.arguments || "{}");
            } catch {
              callArgs = {};
            }
            let result;
            if (!declared.has(name)) {
              result = { error: "unknown_tool", name };
            } else {
              try {
                result = await executeTool(name, callArgs);
              } catch {
                result = { error: "tool_failed", name };
              }
            }
            toolMessages.push({
              role: "tool",
              tool_call_id: call?.id || "",
              content: JSON.stringify(result ?? null),
            });
          }

          // Second request with tool results
          const toolResponse = await fetchImpl(chatUrl, {
            method: "POST",
            timeoutMs: PROVIDER_TIMEOUT_MS,
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${provider.apiKey}`,
            },
            body: JSON.stringify({
              model: provider.model,
              temperature: 0.7,
              messages: [...requestMessages, ...toolMessages],
              tools: tools || undefined,
              tool_choice: tools && tools.length > 0 ? "auto" : undefined,
            }),
          });

          if (toolResponse.ok) {
            const toolJson = await toolResponse.json();
            finalAssistantMessage = toolJson?.choices?.[0]?.message || {};
            usagePayload = toolJson;
          }
        }

        const content = finalAssistantMessage?.content || "{}";
        let parsed = null;
        let malformedJson = false;
        if (typeof content === "string") {
          const trimmed = content.trim();
          if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
            // JSON-shaped content that fails to parse is a malformed model
            // output: fail over to the next provider instead of serving the
            // broken text as a reply (Agent A chain hygiene).
            try {
              parsed = JSON.parse(trimmed);
            } catch {
              malformedJson = true;
            }
          } else {
            // Plain-text provider (no JSON contract): tolerate it as a plain
            // reply — the guardrail post-checks still gate it downstream.
            parsed = { reply: content };
          }
        } else if (content && typeof content === "object") {
          parsed = content;
        }
        if (malformedJson || parsed === null) {
          await recordProviderFailure(provider.id, { error: "Malformed JSON reply", source: "call" });
          continue;
        }

        const rawReply = typeof parsed.reply === "string" ? parsed.reply.trim() : "";
        if (!rawReply && !parsed.cannotAnswer) {
          // Empty-bubble guard: the provider answered with no content and no
          // cannotAnswer signal — never send an empty bubble. The attempt is
          // recorded as a failure and the next provider is tried; if every
          // provider comes back empty the null result sends the turn to the
          // deterministic engine (zero dead ends).
          await recordProviderFailure(provider.id, { error: "Empty provider reply", source: "call" });
          continue;
        }

        const reply = rawReply || (typeof parsed.reply === "string" ? parsed.reply : "");

        // Construct the full result object BEFORE any bookkeeping: nothing
        // between here and the return may throw after the provider has been
        // marked healthy (a throw would land in the failure recorder below
        // and record success + failure for the same turn).
        const result = {
          reply,
          extracted: parsed.extracted || {},
          quickReplies: Array.isArray(parsed.quickReplies) ? parsed.quickReplies : [],
          state: state || null,
          isComplete: Boolean(parsed.isComplete),
          cannotAnswer: Boolean(parsed.cannotAnswer),
        };
        // Optional model-declared intent (five-mode contract): tracked for
        // the knowledge-gap guard, never required.
        if (typeof parsed.intent === "string" && parsed.intent.trim()) {
          result.intent = parsed.intent.trim();
        }

        // Health: this provider answered — reset its failure ladder. Best-effort
        // and last: the call-site try/catch guarantees a throwing sink can
        // never break the reply (recordProviderSuccess also swallows internally).
        try {
          await recordProviderSuccess(provider.id, { source: "call" });
        } catch {
          console.error("provider registry: recordProviderSuccess failed");
        }

        // Usage: per-call hook overrides the factory-level one; a failing
        // hook is logged and swallowed, never breaks the reply.
        const usageHook = typeof onUsage === "function" ? onUsage : factoryOnUsage;
        const totalTokens = Number(usagePayload?.usage?.total_tokens ?? 0);
        if (totalTokens > 0 && typeof usageHook === "function") {
          try {
            await usageHook({
              tenantId,
              providerId: provider.id,
              providerName: provider.name,
              model: provider.model,
              totalTokens,
            });
          } catch {
            console.error("provider registry: onUsage failed");
          }
        }

        return result;
      } catch (err) {
        // Provider failed (network error, timeout, etc.): record it and fail
        // over to the next provider — the turn must not die with one model.
        await recordProviderFailure(provider.id, { error: err, source: "call" });
        continue;
      }
    }

    // All providers failed
    return null;
  }

  return {
    list,
    create,
    update,
    setEnabled,
    remove,
    getChain,
    testConnection,
    generateReplyWithProviders,
    recordProviderSuccess,
    recordProviderFailure,
    selectProviderChain,
    probeProvider,
    listUnhealthy,
  };
}