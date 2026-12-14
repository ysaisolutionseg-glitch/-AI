// AI Provider Registry — database-backed provider management with encryption.
// Dependency-injected for testability: createProviderRegistry({ query, validateBaseUrl, fetchImpl })

import { v4 as uuidv4 } from "uuid";
import { encryptSecret, decryptSecret } from "./provider-secrets.js";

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
      baseUrl: row.base_url,
      model: row.model || '',
      enabled: row.enabled,
      priority: row.priority,
      rateLimitRpm: row.rate_limit_rpm,
      rateLimitTpm: row.rate_limit_tpm,
      monthlyBudgetUsd: Number(row.monthly_budget_usd),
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
   * @returns {Promise<Object>} Created provider (without apiKey)
   */
  async function create({ tenantId, name, baseUrl, model, apiKey, enabled = true, priority = 100, rateLimitRpm = 60, rateLimitTpm = 100000, monthlyBudgetUsd = 0 }) {
    // Validate required fields
    if (!tenantId && tenantId !== "") throw new Error("tenantId is required (use empty string for global)");
    if (!name) throw new Error("name is required");
    if (!baseUrl) throw new Error("baseUrl is required");
    if (!model) throw new Error("model is required");
    if (!apiKey) throw new Error("apiKey is required");

    // Validate baseUrl (SSRF protection)
    if (!validateBaseUrl(baseUrl)) {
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
        created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
      RETURNING id, tenant_id, name, base_url, model, enabled, priority,
                rate_limit_rpm, rate_limit_tpm, monthly_budget_usd,
                created_at, updated_at`,
      [id, tenantId, name, baseUrl, model, apiKeyEncrypted, enabled, priority, rateLimitRpm, rateLimitTpm, monthlyBudgetUsd, now, now]
    );

    return mapRow(result.rows[0], false);
  }

  /**
   * Updates a provider by ID.
   * @param {string} id - Provider ID
   * @param {Object} updates - Fields to update (apiKey, enabled, priority, rateLimitRpm, rateLimitTpm, monthlyBudgetUsd, baseUrl)
   * @returns {Promise<Object>} Updated provider (without apiKey)
   */
  async function update(id, updates) {
    // Check provider exists
    const existing = await query(
      `SELECT id, tenant_id, name FROM ai_providers WHERE id = $1`,
      [id]
    );
    if (existing.rows.length === 0) {
      throw new Error("Provider not found");
    }
    const { tenant_id: tenantId, name } = existing.rows[0];

    const allowedFields = [
      "enabled",
      "priority",
      "rateLimitRpm",
      "rateLimitTpm",
      "monthlyBudgetUsd",
      "baseUrl",
      "apiKey",
      "model",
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
      }

      if (key === "baseUrl") {
        if (!validateBaseUrl(value)) {
          throw new Error("Invalid baseUrl: must be HTTPS and not point to localhost/private IPs");
        }
        setClauses.push(`${column} = $${paramIndex++}`);
        params.push(value);
      } else if (key === "apiKey") {
        if (!value) throw new Error("apiKey cannot be empty");
        setClauses.push(`${column} = $${paramIndex++}`);
        params.push(encryptSecret(value));
      } else if (key === "model") {
        if (!value) throw new Error("model cannot be empty");
        setClauses.push(`${column} = $${paramIndex++}`);
        params.push(value);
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
       RETURNING id, tenant_id, name, base_url, enabled, priority,
                 rate_limit_rpm, rate_limit_tpm, monthly_budget_usd,
                 created_at, updated_at`,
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
              created_at, updated_at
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
                 created_at, updated_at`,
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
    // Get enabled tenant providers
    const tenantResult = await query(
      `SELECT id, tenant_id, name, base_url, model, enabled, priority,
              rate_limit_rpm, rate_limit_tpm, monthly_budget_usd,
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
  }

  /**
   * Tests connection to a provider's API.
   * @param {string} id - Provider ID
   * @returns {Promise<Object>} { success, providerId, latencyMs, error? }
   */
  async function testConnection(id) {
    const result = await query(
      `SELECT id, tenant_id, name, base_url, model, enabled, api_key_encrypted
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

    // Default to /v1/models endpoint for OpenAI-compatible APIs
    const testUrl = `${provider.base_url.replace(/\/$/, "")}/v1/models`;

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

  return {
    list,
    create,
    update,
    setEnabled,
    remove,
    getChain,
    testConnection,
  };
}