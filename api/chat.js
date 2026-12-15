// Phase 2 real AI chat endpoint handler.

import { createAiAdapter } from "../lib/ai/index.js";
import { createProviderRegistry } from "../lib/ai/provider-registry.js";
import { query } from "../lib/database.js";
import { validateBaseUrl } from "./ai-providers.js";
import { createSafeFetch } from "../lib/url-safety.js";
import { buildSystemPrompt } from "../lib/conversation/system-prompt.js";
import { evaluatePrompt, INJECTION_REPLY } from "../lib/prompt-guard.js";
import {
  getTenantConfig,
  getTenantByClientId,
  getTenantById,
  getTenantBySlug,
} from "../lib/tenant.js";
import { getTemplate } from "../lib/templates/index.js";
import { DEFAULT_TENANT_ID } from "../lib/tenant-defaults.js";
import {
  KNOWLEDGE_TOOL,
  executeKnowledgeTool,
  maybeAnswerKnowledge,
} from "../lib/knowledge/answer.js";
import { countKnowledgeFilesForTenant } from "../lib/knowledge/service.js";
import { logError } from "../lib/monitoring.js";
import { isOriginAllowed, isTenantOriginAllowedForClient } from "../lib/security.js";

// Provider registry instance (lazy-initialized)
let providerRegistry = null;
let providerRegistryError = null;
function getProviderRegistry() {
  if (providerRegistry) return providerRegistry;
  if (providerRegistryError) {
    // Return a mock registry that returns empty chains
    return {
      generateReplyWithProviders: async () => null,
    };
  }
  try {
    const safeFetch = createSafeFetch();
    providerRegistry = createProviderRegistry({
      query,
      validateBaseUrl,
      fetchImpl: (...args) => safeFetch(...args),
    });
  } catch (err) {
    // Database not configured or other error - use mock registry
    providerRegistryError = err;
    providerRegistry = {
      generateReplyWithProviders: async () => null,
    };
  }
  return providerRegistry;
}

// Simple in-memory rate limit tracker for provider RPM limits, isolated by tenant
// Key format: `${tenantId}:${providerId}` - ensures one tenant's rate limit doesn't block another
const providerRateLimitState = new Map();

/**
 * Checks if a provider is rate limited based on its RPM limit.
 * @param {Object} provider - Provider with id and rateLimitRpm
 * @param {string} tenantId - Tenant ID for isolation
 * @returns {Promise<{allowed: boolean, reason?: string}>}
 */
async function checkProviderRateLimit(provider, tenantId) {
  const now = Date.now();
  const windowMs = 60 * 1000; // 1 minute window
  const limit = provider.rateLimitRpm || 60;

  // Use composite key for tenant isolation
  const key = `${tenantId}:${provider.id}`;
  const state = providerRateLimitState.get(key) || { count: 0, windowStart: now };

  // Reset window if expired
  if (now - state.windowStart >= windowMs) {
    state.count = 0;
    state.windowStart = now;
  }

  if (state.count >= limit) {
    return { allowed: false, reason: "rate_limit_exceeded" };
  }

  state.count++;
  providerRateLimitState.set(key, state);
  return { allowed: true };
}

/**
 * Resolve a tenant identifier (ID or slug) to its canonical tenant ID.
 * Returns null if not found or inactive.
 */
async function resolveTenantId(identifier) {
  if (!identifier) return null;
  let tenant = await getTenantById(identifier);
  if (!tenant) {
    tenant = await getTenantBySlug(identifier);
  }
  if (!tenant || tenant.status !== "active") {
    return null;
  }
  return tenant.id;
}

/**
 * Resolve tenant config from clientId (authoritative) or tenantId (fallback).
 * Canonicalizes both clientId and bodyTenantId through the resolver.
 * Returns { config, canonicalTenantId } or throws with { status, error }.
 */
async function resolveTenantConfig(clientId, bodyTenantId) {
  // Resolve clientId to canonical tenant ID
  let canonicalClientId = null;
  if (clientId) {
    canonicalClientId = await resolveTenantId(clientId);
    if (!canonicalClientId) {
      throw { status: 404, error: "TENANT_NOT_FOUND" };
    }
  }

  // Resolve bodyTenantId to canonical tenant ID (if provided)
  let canonicalBodyTenantId = null;
  if (bodyTenantId) {
    canonicalBodyTenantId = await resolveTenantId(bodyTenantId);
    if (!canonicalBodyTenantId) {
      throw { status: 404, error: "TENANT_NOT_FOUND" };
    }
  }

  // If both provided, they must resolve to the same canonical tenant
  if (canonicalClientId && canonicalBodyTenantId && canonicalClientId !== canonicalBodyTenantId) {
    throw { status: 400, error: "TENANT_MISMATCH" };
  }

  // Determine the authoritative canonical tenant ID
  const canonicalTenantId = canonicalClientId || canonicalBodyTenantId || DEFAULT_TENANT_ID;

  // Get config for the canonical tenant
  const config = await getTenantConfig(canonicalTenantId);
  if (!config) {
    throw { status: 404, error: "TENANT_NOT_FOUND" };
  }

  return { config, canonicalTenantId };
}

/**
 * Check origin authorization for the resolved tenant.
 * Returns true if allowed, false if forbidden.
 */
async function checkOriginAuthorization(req, canonicalTenantId) {
  const origin = req.headers?.origin;
  // Use req.host which honors X-Forwarded-Host under Express trust proxy
  const host = req.host;

  // Origin present: allow platform same-origin OR exact tenant origin
  if (origin) {
    if (isOriginAllowed(origin)) {
      return true; // Platform same-origin (APP_URL, ALLOWED_ORIGINS, localhost)
    }
    const tenantAllowed = await isTenantOriginAllowedForClient(origin, canonicalTenantId);
    if (tenantAllowed) {
      return true; // Exact match in tenant's allowed_origins
    }
    return false; // 403 ORIGIN_FORBIDDEN
  }

  // Origin absent: require trusted platform Host
  if (host) {
    // Check if host matches a configured platform origin
    const platformOrigins = [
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
    // Extract host from platform origins (remove protocol)
    const platformHosts = [...platformOrigins, ...extra].map((o) => {
      try {
        return new URL(o).host;
      } catch {
        return o;
      }
    });
    if (platformHosts.includes(host)) {
      return true; // Trusted platform host
    }
    return false; // 403 ORIGIN_FORBIDDEN - unknown host
  }

  // No Origin, no Host - reject for real HTTP requests
  return false;
}

/**
 * Chat handler — tenant/origin authorization, prompt guard, knowledge grounding, AI adapter, qualification.
 *
 * @param {object} req
 * @param {object} res
 * @returns Promise<void>
 */
export async function chatHandler(req, res) {
  const { message, state, quickReply } = req.body || {};
  const promptText = quickReply ? String(quickReply) : String(message || "");

  // Resolve authoritative tenant config BEFORE any knowledge/provider access
  const clientId = String(req.body?.clientId || "").trim();
  const bodyTenantId = String(req.body?.tenantId || "").trim();

  let config;
  let canonicalTenantId;
  try {
    const resolved = await resolveTenantConfig(clientId || null, bodyTenantId || null);
    config = resolved.config;
    canonicalTenantId = resolved.canonicalTenantId;
  } catch (err) {
    return res.status(err.status).json({ error: err.error });
  }

  // Origin authorization check
  const originAllowed = await checkOriginAuthorization(req, canonicalTenantId);
  if (!originAllowed) {
    return res.status(403).json({ error: "ORIGIN_FORBIDDEN" });
  }

  // Prompt guard runs AFTER tenant/origin authorization
  const guard = evaluatePrompt(promptText);
  if (guard.blocked) {
    return res.json({
      reply: INJECTION_REPLY,
      quickReplies: null,
      state: state || { step: "intro", data: {}, extractedData: {} },
      extracted: state?.extractedData || {},
      isComplete: false,
    });
  }

  const template = getTemplate(config?.templateId) || getTemplate("realestate");

  // Answer catalogue questions from stored rows before calling the model. The
  // qualification state is deliberately not advanced.
  let knowledgeReply = null;
  try {
    knowledgeReply = await maybeAnswerKnowledge({ tenantId: canonicalTenantId, text: promptText });
  } catch (error) {
    logError(error);
  }
  if (knowledgeReply) {
    return res.json({
      reply: knowledgeReply,
      quickReplies: null,
      state: state || { step: "intro", data: {}, extractedData: {} },
      extracted: state?.extractedData || {},
      isComplete: false,
      grounded: true,
    });
  }

  let tools;
  let executeTool;
  try {
    const knowledgeCount = await countKnowledgeFilesForTenant(canonicalTenantId);
    if (knowledgeCount > 0) {
      tools = [KNOWLEDGE_TOOL];
      executeTool = async (name, args) => {
        if (name !== KNOWLEDGE_TOOL.function.name) {
          return { error: "unknown_tool", name };
        }
        return executeKnowledgeTool({ tenantId: canonicalTenantId, query: args?.query });
      };
    }
  } catch (error) {
    logError(error);
  }

  // Try configured providers first (tenant-specific, then global)
  const registry = getProviderRegistry();
  const aiArgs = {
    message,
    quickReply,
    state,
    systemPrompt: buildSystemPrompt(template),
    tools,
    executeTool,
  };

  let aiResult = await registry.generateReplyWithProviders({
    tenantId: canonicalTenantId,
    args: aiArgs,
    checkRateLimit: (provider) => checkProviderRateLimit(provider, canonicalTenantId),
  });

  // Fall back to default adapter if no configured providers or all failed
  if (!aiResult) {
    const adapter = createAiAdapter();
    aiResult = await adapter.generateReply({
      message,
      quickReply,
      state,
      systemPrompt: buildSystemPrompt(template),
      tenantConfig: config,
      template,
      tools,
      executeTool,
    });
  }

  return res.json({
    reply: aiResult.reply,
    quickReplies: aiResult.quickReplies ?? null,
    state: aiResult.state,
    extracted: aiResult.extracted,
    isComplete: aiResult.isComplete,
  });
}
