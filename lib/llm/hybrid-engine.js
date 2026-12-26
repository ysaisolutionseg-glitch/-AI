// Hybrid Conversation Engine — Rule-based first, LLM fallback.
// Cost control: LLM only called when rule engine cannot handle the input.

import { createConversationEngine } from "../conversation/engine.js";
import { getSharedProviderRegistry } from "../ai/shared-registry.js";
import { checkProviderRateLimit } from "../ai/provider-rate-limit.js";
import { getTemplate } from "../templates/index.js";
import { executeWithFallback, getFirstAvailableProvider } from "./registry.js";
import { recordLLMUsage } from "./cost-tracking.js";

const LLM_FALLBACK_TRIGGERS = [
  // Questions about amenities, location details, comparisons
  /مترو|metro|قريب من|near/i,
  /فرق|difference|compare|مقارنة/i,
  /خدمات|amenities|مرافق|facilities/i,
  /نصيحة|advice|أوصي|recommend/i,
  /خصم|discount|تخفيض|عروض|offers/i,
  /تمويل|finance|قرض|loan|بنك|bank/i,
  /قانون|legal|عقد|contract|شروط|terms/i,
  /صيانة|maintenance|إدارة|management/i,
  /استلام|delivery|موعد|timeline/i,
  /ضمان|warranty|تأمين|insurance/i,
  /مدرسة|school|جامعة|university|مستشفى|hospital/i,
  /محل|shop|مول|mall|سوق|market/i,
];

const EXTRACTION_FIELDS = ["name", "budget", "location", "propertyType", "purpose", "phone", "specialty", "concern", "timePreference", "cuisine", "occasion", "service", "goal", "subject", "level"];

/**
 * Check if a message should trigger LLM fallback.
 * @param {string} text
 * @param {Object} state - Current conversation state
 * @returns {boolean}
 */
export function shouldUseLLM(text, state) {
  // Don't use LLM for very short messages (likely quick replies)
  if (text.trim().length < 3) return false;

  // Check for LLM trigger patterns FIRST - these indicate free-form questions
  // even if we're in a structured step
  const hasTrigger = LLM_FALLBACK_TRIGGERS.some((pattern) => pattern.test(text));
  if (hasTrigger) return true;

  // Don't use LLM if we're in a structured step expecting specific input
  const structuredSteps = ["name", "phone", "budget"];
  if (structuredSteps.includes(state?.step)) return false;

  return false;
}

/**
 * Generate a rule-based response using the template engine.
 * @param {Object} params
 * @param {string} params.message
 * @param {string} params.quickReply
 * @param {Object} params.state
 * @param {Object} params.template
 * @returns {Promise<Object>} - { reply, state, extracted, isComplete, quickReplies }
 */
export async function getRuleBasedResponse({ message, quickReply, state, template }) {
  const engine = createConversationEngine(template);
  return engine.process({ message, quickReply, state });
}

/**
 * Whether any LLM source can serve a turn for this tenant: the shared provider
 * pool (DB registry) or the env bootstrap chain. The env chain is checked
 * first because it is a free in-memory lookup; the pool selection is only
 * queried when the bootstrap chain has nothing to offer.
 * @param {string} [tenantId]
 * @returns {Promise<boolean>}
 */
async function isLLMPathAvailable(tenantId) {
  if (getFirstAvailableProvider()) return true;
  if (!tenantId) return false;
  try {
    const shared = getSharedProviderRegistry();
    if (shared && typeof shared.selectProviderChain === "function") {
      const chain = await shared.selectProviderChain({ tenantId, purpose: "chat-fast" });
      return Array.isArray(chain) && chain.length > 0;
    }
  } catch {
    // Pool selection failed — treat as unavailable; the caller falls back to
    // the rule result.
  }
  return false;
}

/**
 * Generate an LLM response for free-form questions.
 *
 * Acquisition order:
 * 1. The shared provider pool (DB registry) for `tenantId` — purpose
 *    "chat-fast", health-filtered chain, per-provider RPM check; usage and
 *    health events are recorded inside the registry factory. A null result
 *    (chain empty, or every provider failed / rate-limited) is treated like an
 *    empty chain.
 * 2. The legacy env chain (lib/llm/registry.js) as bootstrap fallback when the
 *    pool is empty or unavailable; its usage is recorded here.
 * 3. Neither available → throw; the caller falls back to the rule result.
 *
 * @param {Object} params
 * @param {string} params.message
 * @param {Object} params.state
 * @param {Object} params.template
 * @param {Array} params.history - Conversation history
 * @param {string} [params.tenantId] - Tenant for pool selection + usage recording
 * @param {string} [params.companyName] - Reserved: guardrail context, accepted and unused here
 * @param {string} [params.industry] - Reserved: guardrail context, accepted and unused here
 * @returns {Promise<Object>} - { reply, state, extracted, isComplete, providerName, usage }
 */
export async function getLLMResponse({
  message,
  state,
  template,
  history = [],
  tenantId,
  companyName,
  industry,
}) {
  const systemPrompt = buildLLMSystemPrompt(template);
  const historyTurns = history.slice(-6).map((h) => ({ role: h.role, content: h.content }));

  // 1. Shared provider pool. The system prompt travels separately: the
  // registry prepends its own system turn, and a system message inside
  // `messages` would be demoted to a user turn.
  if (tenantId) {
    try {
      const shared = getSharedProviderRegistry();
      if (shared && typeof shared.selectProviderChain === "function") {
        const chain = await shared.selectProviderChain({ tenantId, purpose: "chat-fast" });
        if (Array.isArray(chain) && chain.length > 0) {
          const result = await shared.generateReplyWithProviders({
            tenantId,
            purpose: "chat-fast",
            args: {
              messages: [...historyTurns, { role: "user", content: message }],
              systemPrompt,
            },
            checkRateLimit: (provider) => checkProviderRateLimit(provider, tenantId),
          });
          if (result) {
            return {
              reply: result.reply,
              state,
              extracted: result.extracted || {},
              isComplete: result.isComplete || false,
              // The registry result does not surface the winning provider.
              providerName: null,
              // The shared factory already recorded usage + health events.
              usage: null,
            };
          }
          // null: the chain existed but every provider failed or was
          // rate-limited — treated like an empty chain (bootstrap fallback).
        }
      }
    } catch (error) {
      console.warn("Shared provider pool unavailable, falling back to env bootstrap:", error.message);
    }
  }

  // 2. Legacy env chain — bootstrap only, exactly as before the pool existed.
  const provider = getFirstAvailableProvider();
  if (!provider) {
    throw new Error("No LLM provider available");
  }

  const messages = [
    { role: "system", content: systemPrompt },
    ...historyTurns,
    { role: "user", content: message },
  ];

  const result = await provider.chat({ messages, maxTokens: 500, temperature: 0.4 });

  // Bootstrap-path usage recording (the shared pool records inside the
  // registry factory). Best-effort: never breaks the reply. The read is
  // lenient: env providers emit camelCase totalTokens; the snake_case wire
  // shape is still accepted so both record.
  const totalTokens = Number(result.usage?.totalTokens ?? result.usage?.total_tokens ?? 0);
  if (tenantId && totalTokens > 0) {
    try {
      await recordLLMUsage({ tenantId, tokens: totalTokens, provider: provider.getName() });
    } catch {
      // Usage recording must never break the reply.
    }
  }

  return {
    reply: result.reply,
    state,
    extracted: result.extracted || {},
    isComplete: result.isComplete || false,
    providerName: provider.getName(),
    usage: result.usage,
  };
}

/**
 * Build system prompt for LLM fallback.
 * @param {Object} template
 * @returns {string}
 */
export function buildLLMSystemPrompt(template) {
  const industry = template?.industry || "real-estate";
  const industryScope = {
    "real-estate": "العقارات (شقق، فيلات، أراضي، تجاري)",
    clinic: "العيادات الطبية (حجز، استفسارات، تأمين)",
    restaurant: "المطاعم (حجز، منيو، مناسبات)",
    beauty: "التجميل والسبا (خدمات، حجز، أسعار)",
    education: "التعليم (كورسات، اشتراكات، مواعيد)",
    gym: "اللياقة البدنية (اشتراكات، مدربين، صالات)",
  }[industry] || industry;

  return `أنت مساعد ذكي لشركة YS AI Solutions في مجال ${industryScope}.

## هويتك
- مساعد مصري يتكلم اللهجة المصرية الطبيعية
- محترف، ودود، ومختصر
- لا تكذب، لا تخترع معلومات

## قواعد مهمة
1. رد بـ JSON فقط: {"reply": "النص العربي", "extracted": {...}, "isComplete": false}
2. لا تعد بأسعار أو توفر أو مواصفات — قل "التفاصيل دي بيتأكد منها فريق المبيعات"
3. لو مش متأكد من معلومة → "معلش، هنتواصل معاك بالتفاصيل"
4. لا تذكر منافسين أبداً
5. لا تعطي نصائح قانونية أو مالية
6. اسأل سؤال واحد بس في الرسالة

## السياق
العميل في خطوة: "${template?.steps?.find(s => s.key === 'name')?.question || 'بداية المحادثة'}"
معلومات معروفة: الاسم، نوع العقار، الغرض، الميزانية، الموقع، التليفون`;
}

/**
 * Extract structured data from user message using LLM.
 * @param {Object} params
 * @param {string} params.message
 * @param {Object} params.context - Current extracted data
 * @returns {Promise<Object>} - { data, providerName, usage }
 */
export async function extractDataWithLLM({ message, context = {} }) {
  const provider = getFirstAvailableProvider();
  if (!provider) {
    return { data: {}, providerName: null, usage: null };
  }

  const result = await provider.extractData(message, { fields: EXTRACTION_FIELDS, context });

  return { data: result.data, providerName: provider.getName(), usage: result.usage };
}

/**
 * Summarize conversation using LLM.
 * @param {Array} messages - Conversation history
 * @returns {Promise<Object>} - { summary, providerName, usage }
 */
export async function summarizeWithLLM(messages) {
  const provider = getFirstAvailableProvider();
  if (!provider) {
    return { summary: "لا يوجد مزود LLM متاح", providerName: null, usage: null };
  }

  const result = await provider.summarize(messages);

  return { summary: result.summary, providerName: provider.getName(), usage: result.usage };
}

/**
 * Main hybrid process function — tries rule-based first, falls back to LLM.
 * @param {Object} params
 * @param {string} params.message
 * @param {Object} params.state
 * @param {Object} params.template
 * @param {Array} params.history
 * @param {string} [params.tenantId] - Tenant for the shared provider pool LLM
 *   path (rule-engine behaviour is unchanged without it)
 * @returns {Promise<Object>}
 */
export async function hybridProcess({ message, quickReply, state, template, history = [], tenantId }) {
  // First try rule-based engine
  const ruleResult = await getRuleBasedResponse({ message, quickReply, state, template });

  // Check if rule engine gave a valid response (not a retry)
  const isRetry = !ruleResult.extracted || Object.keys(ruleResult.extracted).length === 0;
  const isAskingForClarification = ruleResult.reply?.includes("ممكن توضح") ||
    ruleResult.reply?.includes("مش فاهم") ||
    ruleResult.reply?.includes("اعيد") ||
    ruleResult.reply?.includes("؟") && ruleResult.reply.length < 50;

  // If rule engine handled it well, return
  if (!isRetry && !isAskingForClarification && ruleResult.reply) {
    return { ...ruleResult, source: "rule" };
  }

  // Check if we should use LLM fallback: the shared pool chain for this
  // tenant, or the env bootstrap provider when the pool has nothing.
  if (shouldUseLLM(message, state) && (await isLLMPathAvailable(tenantId))) {
    try {
      const llmResult = await getLLMResponse({ message, state, template, history, tenantId });
      return { ...llmResult, source: "llm" };
    } catch (error) {
      console.warn("LLM fallback failed:", error.message);
      // Fall through to rule-based response
    }
  }

  // Return rule-based response even if it's a clarification
  return { ...ruleResult, source: "rule" };
}