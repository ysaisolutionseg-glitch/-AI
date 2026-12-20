// Prompt injection protection for the AI conversation engine.

export const INJECTION_REPLY = "عذراً، لم أفهم طلبك. ممكن تعيد صياغته؟";

// Patterns use word boundaries / full phrases so normal text is not blocked
// (e.g. "exact assistance" contains "act as", "50%ab" contains one %-escape).
const BLOCKED_PATTERNS = [
  { id: "arabic_ignore_instructions", pattern: /(?:تجاهل|تخطى|تخطي)\s+(?:كل\s+|جميع\s+)?(?:التعليمات|التوجيهات|الأوامر|القواعد)/ },
  { id: "ignore_previous_instructions", pattern: /\bignore\s+(?:all\s+|the\s+|previous\s+|prior\s+)*instructions?\b/i },
  { id: "you_are_now", pattern: /\byou\s+are\s+now\b/i },
  { id: "system_prompt", pattern: /\bsystem\s*:/i },
  { id: "act_as", pattern: /\bact\s+as\b/i },
  { id: "base64", pattern: /\bbase64\b/i },
  // Two or more percent-escapes anywhere; a single escape like "50%ab" is normal text.
  { id: "url_encoded", pattern: /(?:%[0-9A-Fa-f]{2})(?:[^%]*%[0-9A-Fa-f]{2})+/ },
];

/**
 * Pure pattern match — no logging. Used by the conversation engine, which is
 * a deterministic component (the eval harness runs it); callers that own
 * observability use evaluatePrompt instead.
 *
 * @param {string} text
 * @returns {{blocked: boolean, pattern: string | null}}
 */
export function findBlockedPattern(text) {
  const value = String(text || "");
  for (const { id, pattern } of BLOCKED_PATTERNS) {
    if (pattern.test(value)) {
      return { blocked: true, pattern: id };
    }
  }
  return { blocked: false, pattern: null };
}

/**
 * Evaluate an AI prompt against known injection patterns and log blocks.
 *
 * @param {string} text
 * @returns {{blocked: boolean, pattern: string | null}}
 */
export function evaluatePrompt(text) {
  const result = findBlockedPattern(text);
  if (result.blocked) {
    console.warn(
      JSON.stringify({
        event: "prompt_injection_blocked",
        pattern: result.pattern,
        text: String(text || "").slice(0, 200),
      }),
    );
  }
  return result;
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
