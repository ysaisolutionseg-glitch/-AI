// Phase 2 real AI chat endpoint handler.

import { createAiAdapter } from "../lib/ai/index.js";
import { createProviderRegistry } from "../lib/ai/provider-registry.js";
import { query } from "../lib/database.js";
import { validateBaseUrl } from "./ai-providers.js";
import { buildSystemPrompt } from "../lib/conversation/system-prompt.js";
import { evaluatePrompt, INJECTION_REPLY } from "../lib/prompt-guard.js";
import { getTenantConfig } from "../lib/tenant.js";
import { getTemplate } from "../lib/templates/index.js";
import { DEFAULT_TENANT_ID } from "../lib/tenant-defaults.js";
import {
  KNOWLEDGE_TOOL,
  executeKnowledgeTool,
  maybeAnswerKnowledge,
} from "../lib/knowledge/answer.js";
import { countKnowledgeFilesForTenant } from "../lib/knowledge/service.js";
import { logError } from "../lib/monitoring.js";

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
    providerRegistry = createProviderRegistry({
      query,
      validateBaseUrl,
      fetchImpl: (...args) => globalThis.fetch(...args),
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
 * Chat handler — prompt guard, knowledge grounding, AI adapter, qualification.
 *
 * @param {object} req
 * @param {object} res
 * @returns Promise<void>
 */
export async function chatHandler(req, res) {
  const { message, state, quickReply } = req.body || {};
  const promptText = quickReply ? String(quickReply) : String(message || "");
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
  const clientId = String(req.body?.clientId || "");
  const tenantId = String(req.body?.tenantId || clientId || "").trim() || DEFAULT_TENANT_ID;
  const tenantConfig = clientId ? await getTenantConfig(clientId) : null;
  const template = getTemplate(tenantConfig?.templateId) || getTemplate("realestate");

  // Answer catalogue questions from stored rows before calling the model. The
  // qualification state is deliberately not advanced.
  let knowledgeReply = null;
  try {
    knowledgeReply = await maybeAnswerKnowledge({ tenantId, text: promptText });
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
    const knowledgeCount = await countKnowledgeFilesForTenant(tenantId);
    if (knowledgeCount > 0) {
      tools = [KNOWLEDGE_TOOL];
      executeTool = async (name, args) => {
        if (name !== KNOWLEDGE_TOOL.function.name) {
          return { error: "unknown_tool", name };
        }
        return executeKnowledgeTool({ tenantId, query: args?.query });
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
    tenantId,
    args: aiArgs,
    checkRateLimit: (provider) => checkProviderRateLimit(provider, tenantId),
  });

  // Fall back to default adapter if no configured providers or all failed
  if (!aiResult) {
    const adapter = createAiAdapter();
    aiResult = await adapter.generateReply({
      message,
      quickReply,
      state,
      systemPrompt: buildSystemPrompt(template),
      tenantConfig,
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
