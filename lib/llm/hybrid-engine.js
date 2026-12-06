// Hybrid Conversation Engine — Rule-based first, LLM fallback.
// Cost control: LLM only called when rule engine cannot handle the input.

import { createConversationEngine } from "../conversation/engine.js";
import { getTemplate } from "../templates/index.js";
import { executeWithFallback, getFirstAvailableProvider } from "./registry.js";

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
 * Generate an LLM response for free-form questions.
 * @param {Object} params
 * @param {string} params.message
 * @param {Object} params.state
 * @param {Object} params.template
 * @param {Array} params.history - Conversation history
 * @returns {Promise<Object>} - { reply, state, extracted, isComplete, providerName }
 */
export async function getLLMResponse({ message, state, template, history = [] }) {
  const provider = getFirstAvailableProvider();
  if (!provider) {
    throw new Error("No LLM provider available");
  }

  const systemPrompt = buildLLMSystemPrompt(template);
  const messages = [
    { role: "system", content: systemPrompt },
    ...history.slice(-6).map((h) => ({ role: h.role, content: h.content })),
    { role: "user", content: message },
  ];

  const result = await provider.chat({ messages, maxTokens: 500, temperature: 0.4 });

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
 * @returns {Promise<Object>}
 */
export async function hybridProcess({ message, quickReply, state, template, history = [] }) {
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

  // Check if we should use LLM fallback
  if (shouldUseLLM(message, state) && getFirstAvailableProvider()) {
    try {
      const llmResult = await getLLMResponse({ message, state, template, history });
      return { ...llmResult, source: "llm" };
    } catch (error) {
      console.warn("LLM fallback failed:", error.message);
      // Fall through to rule-based response
    }
  }

  // Return rule-based response even if it's a clarification
  return { ...ruleResult, source: "rule" };
}