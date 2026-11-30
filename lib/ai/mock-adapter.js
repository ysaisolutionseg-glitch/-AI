// Mock AI adapter — deterministic conversation engine (keyword matching + state machine).
// No external API calls. Used when AI_PROVIDER=mock (zero-budget MVP).

import { createConversationEngine } from "../conversation/engine.js";
import { emptyExtracted } from "./types.js";

export class MockAiAdapter {
  async generateReply({ message, quickReply, state, tenantConfig } = {}) {
    const engine = createConversationEngine();
    const result = engine.process({ message, quickReply, state });
    const isIntro = !state || !state.step || state.step === "intro";
    if (isIntro && tenantConfig?.greeting) {
      return { ...result, reply: tenantConfig.greeting };
    }
    return result;
  }
}
