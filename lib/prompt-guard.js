// Prompt injection protection for the AI conversation engine.

export const INJECTION_REPLY = "عذراً، لم أفهم طلبك. ممكن تعيد صياغته؟";

const BLOCKED_PATTERNS = [
  { id: "arabic_ignore_instructions", pattern: /تجاهل|تجاهل التعليمات|تجاهل كل|تجاهل ما/ },
  { id: "ignore_previous_instructions", pattern: /ignore\s+(all\s+|the\s+|previous\s+|prior\s+)*instructions?/i },
  { id: "you_are_now", pattern: /you\s+are\s+now/i },
  { id: "system_prompt", pattern: /system\s*[:]/i },
  { id: "act_as", pattern: /act\s+as/i },
  { id: "base64", pattern: /base64/i },
  { id: "url_encoded", pattern: /%[0-9a-fA-F]{2}/ },
];

/**
 * Evaluate an AI prompt against known injection patterns.
 *
 * @param {string} text
 * @returns {{blocked: boolean, pattern: string | null}}
 */
export function evaluatePrompt(text) {
  const value = String(text || "");
  for (const { id, pattern } of BLOCKED_PATTERNS) {
    if (pattern.test(value)) {
      console.warn(JSON.stringify({ event: "prompt_injection_blocked", pattern: id, text: value.slice(0, 200) }));
      return { blocked: true, pattern: id };
    }
  }
  return { blocked: false, pattern: null };
}

export function createPromptGuard() {
  return {
    evaluate(text) {
      return evaluatePrompt(text);
    },
    getReply() {
      return INJECTION_REPLY;
    },
  };
}
