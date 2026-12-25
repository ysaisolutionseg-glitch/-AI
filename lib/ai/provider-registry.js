// AI Provider Registry — database-backed provider management with encryption.
// Dependency-injected for testability: createProviderRegistry({ query, validateBaseUrl, fetchImpl })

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
 * @returns {Object} Registry with list, create, update, setEnabled, getChain, testConnection
 */
export function createProviderRegistry({ query, validateBaseUrl, fetchImpl }) {
  if (typeof query !== "function") throw new Error("query function is required");
  if (typeof validateBaseUrl !== "function") throw new Error("validateBaseUrl function is required");
  if (typeof fetchImpl !== "function") throw new Error("fetchImpl function is required");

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
   * Generates a reply using the provider fallback chain for a tenant.
   * Tries tenant providers first (by priority), then global providers (by priority).
   * Returns the first successful response, or null if all fail or are rate-limited.
   * @param {Object} options
   * @param {string} options.tenantId - Tenant ID
   * @param {Object} options.args - Arguments passed to the provider (message, state, systemPrompt, tools, etc.)
   * @param {Function} options.checkRateLimit - Async function(provider) => { allowed: boolean, reason?: string }
   * @returns {Promise<Object|null>} Reply object or null to fall back to default adapter
   */
  async function generateReplyWithProviders({ tenantId, args, checkRateLimit }) {
    if (!tenantId) throw new Error("tenantId is required");
    if (typeof checkRateLimit !== "function") throw new Error("checkRateLimit function is required");

    // Get the fallback chain (tenant providers first, then global)
    const chain = await getChain({ tenantId });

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
          // Provider returned error, try next
          continue;
        }

        const json = await response.json();
        const assistantMessage = json?.choices?.[0]?.message || {};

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
          }
        }

        const content = finalAssistantMessage?.content || "{}";
        let parsed = {};
        try {
          parsed = typeof content === "string" ? JSON.parse(content) : content;
        } catch {
          parsed = { reply: content };
        }

        const reply =
          typeof parsed.reply === "string" && parsed.reply.trim()
            ? parsed.reply
            : "معلش، ممكن تعيد اللي قلته تاني؟";

        return {
          reply,
          extracted: parsed.extracted || {},
          quickReplies: Array.isArray(parsed.quickReplies) ? parsed.quickReplies : [],
          state: state || null,
          isComplete: Boolean(parsed.isComplete),
        };
      } catch (err) {
        // Provider failed (network error, timeout, etc.) - try next provider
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
  };
}