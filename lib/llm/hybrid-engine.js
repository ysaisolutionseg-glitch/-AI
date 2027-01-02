// Hybrid Conversation Engine — Rule-based first, LLM fallback.
// Cost control: LLM only called when rule engine cannot handle the input.

import { createConversationEngine } from "../conversation/engine.js";
import { getSharedProviderRegistry } from "../ai/shared-registry.js";
import { checkProviderRateLimit } from "../ai/provider-rate-limit.js";
import { getTemplate, resolveChatBrandName } from "../templates/index.js";
import {
  buildGuardrailSystemPrompt,
  evaluateGuardrails,
  injectTenantContext,
  recordGuardrailViolation,
  renderKnownSlotsGrounding,
} from "./guardrails.js";
import { executeWithFallback, getFirstAvailableProvider } from "./registry.js";
import { recordLLMUsage } from "./cost-tracking.js";

/**
 * Internal signal: an LLM source answered, but the reply failed the
 * guardrail post-checks (ungrounded / off-topic / non-Arabic). getLLMResponse
 * throws it instead of returning a violating reply; hybridProcess catches it
 * and serves the rule result. The guardrail_violation event is recorded
 * exactly once per throw: the shared pool names no provider, so hybridProcess
 * records it there (`recorded` stays false); the env bootstrap path knows the
 * winning provider, records the event itself and sets `recorded` so
 * hybridProcess does not record the same violation a second time.
 * Exported for tests.
 */
export class GuardrailViolationError extends Error {
  constructor(violations) {
    super("LLM reply failed the guardrail post-checks");
    this.name = "GuardrailViolationError";
    this.violations = Array.isArray(violations) ? violations : [];
    // True when the throwing layer already recorded the violation event.
    this.recorded = false;
  }
}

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
 * @param {string} [params.companyName] - Tenant company name for the guardrail
 *   prompt identity (shared path only)
 * @param {string} [params.industry] - Template industry for the guardrail
 *   refusal phrase (shared path only)
 * @returns {Promise<Object>} - { reply, state, extracted, isComplete, providerName, usage, cannotAnswer? }
 * @throws {GuardrailViolationError} when a reply from either LLM source
 *   (shared pool or env bootstrap) fails the guardrail post-checks (the
 *   caller serves the rule result instead)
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
          // Guardrail layer for the shared path: the tenant's knowledge for
          // this message rendered as a context block, then the strict prompt
          // contract. Context injection is best-effort — a failing search
          // degrades to an empty block, never kills the turn.
          let contextBlock = "";
          try {
            const context = await injectTenantContext({ tenantId, query: message });
            contextBlock = context?.block || "";
          } catch {
            contextBlock = "";
          }
          // Channel parity (Agent A): the same five-mode smart contract as the
          // web path — state + template feed the known/missing qualification
          // slots and the scope section, so channel messages never suffer the
          // old empty-context cannotAnswer mandate.
          const systemPrompt = buildGuardrailSystemPrompt({
            companyName,
            industry,
            contextBlock,
            state,
            template,
          });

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
            // The model said the answer is not in the tenant's context: hand
            // the turn back flagged cannotAnswer so the caller records the
            // knowledge gap (ask-and-learn).
            if (result.cannotAnswer === true) {
              return {
                reply: typeof result.reply === "string" ? result.reply : "",
                state,
                extracted: result.extracted || {},
                isComplete: result.isComplete || false,
                // The registry result does not surface the winning provider.
                providerName: null,
                // The shared factory already recorded usage + health events.
                usage: null,
                cannotAnswer: true,
              };
            }
            // Post-checks: an ungrounded / off-topic / non-Arabic reply is
            // discarded — the violation surfaces as GuardrailViolationError
            // and hybridProcess serves the rule result instead.
            const verdict = evaluateGuardrails({
              reply: result.reply,
              contextText: contextBlock,
              userText: message,
              knownSlotsText: renderKnownSlotsGrounding({ state, template }),
            });
            if (!verdict.ok) {
              throw new GuardrailViolationError(verdict.violations);
            }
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
      // The violation error is the signal, not a pool failure: it must reach
      // hybridProcess (which records it and serves the rule result).
      if (error instanceof GuardrailViolationError) throw error;
      console.warn("Shared provider pool unavailable, falling back to env bootstrap:", error.message);
    }
  }

  // 2. Legacy env chain — bootstrap only: the env prompt contract stays here
  // (no guardrail prompt, no cannotAnswer contract, per the Task 9 ruling),
  // but the guardrail post-checks gate this path too — a violating bootstrap
  // reply must never reach the customer either.
  const systemPrompt = buildLLMSystemPrompt(template);
  const provider = getFirstAvailableProvider();
  if (!provider) {
    throw new Error("No LLM provider available");
  }

  // Guardrail layer for the bootstrap path: the tenant's knowledge for this
  // message is injected best-effort — a failing search degrades to an empty
  // block, never kills the turn — and only feeds the post-checks below.
  let contextBlock = "";
  try {
    const context = await injectTenantContext({ tenantId, query: message });
    contextBlock = context?.block || "";
  } catch {
    contextBlock = "";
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

  // Post-checks: same contract as the shared path — an ungrounded / off-topic
  // / non-Arabic bootstrap reply is discarded. The engine knows the winning
  // env provider, so the violation event is recorded here (best-effort:
  // recordGuardrailViolation never throws) and the error is marked recorded
  // so hybridProcess serves the rule result without recording it twice.
  const verdict = evaluateGuardrails({
    reply: result.reply,
    contextText: contextBlock,
    userText: message,
    knownSlotsText: renderKnownSlotsGrounding({ state, template }),
  });
  if (!verdict.ok) {
    await recordGuardrailViolation({
      tenantId,
      providerName: provider.getName(),
      model: null,
      violations: verdict.violations,
    });
    const violation = new GuardrailViolationError(verdict.violations);
    violation.recorded = true;
    throw violation;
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
  // The product brand, never the vendor placeholder (live defect: buyers were
  // greeted as "مساعد YS AI Solutions Demo").
  const brand = resolveChatBrandName(null, template);

  return `أنت مساعد ذكي لـ ${brand} في مجال ${industryScope}.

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
 * @param {string} [params.companyName] - Tenant company name for the
 *   guardrail prompt identity (LLM branch only)
 * @param {string} [params.industry] - Template industry for the guardrail
 *   refusal phrase (LLM branch only)
 * @returns {Promise<Object>}
 */
export async function hybridProcess({
  message,
  quickReply,
  state,
  template,
  history = [],
  tenantId,
  companyName,
  industry,
}) {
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
      const llmResult = await getLLMResponse({
        message,
        state,
        template,
        history,
        tenantId,
        companyName,
        industry,
      });
      // cannotAnswer: the model could not answer from the tenant's context.
      // The rule result is served (flagged cannotAnswer + the question) and
      // the caller records the knowledge gap — the engine never writes gaps.
      if (llmResult?.cannotAnswer === true) {
        return { ...ruleResult, source: "rule", cannotAnswer: true, question: message };
      }
      return { ...llmResult, source: "llm" };
    } catch (error) {
      // Guardrail violation: the LLM reply failed the post-checks. Record the
      // violation best-effort (this layer holds the tenantId) and serve the
      // rule result instead — the customer never sees an error and the
      // handler needs no special-case branch.
      if (error instanceof GuardrailViolationError) {
        // The shared pool names no provider, so this layer records its
        // violations. The env bootstrap path records them itself (it knows
        // the winning provider) and marks the error — never record one
        // violation twice.
        if (!error.recorded) {
          await recordGuardrailViolation({
            tenantId,
            providerName: null,
            model: null,
            violations: error.violations,
          });
        }
        return { ...ruleResult, source: "rule", guardrailViolation: true };
      }
      console.warn("LLM fallback failed:", error.message);
      // Fall through to rule-based response
    }
  }

  // Return rule-based response even if it's a clarification
  return { ...ruleResult, source: "rule" };
}