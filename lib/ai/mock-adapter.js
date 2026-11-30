// Mock AI adapter — deterministic conversation engine (keyword matching + state machine).
// No external API calls. Used when AI_PROVIDER=mock (zero-budget MVP).

import { createConversationEngine } from "../conversation/engine.js";
import { emptyExtracted } from "./types.js";

export class MockAiAdapter {
  async generateReply({ message, quickReply, state, tenantConfig } = {}) {
    const engine = createConversationEngine();
    const result = engine.process({ message, quickReply, state });
    if (tenantConfig?.greeting) {
      return { ...result, reply: tenantConfig.greeting };
    }
    return result;
  }
}
