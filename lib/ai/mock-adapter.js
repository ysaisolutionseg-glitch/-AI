// Mock AI adapter — deterministic conversation engine (keyword matching + state machine).
// No external API calls. Used when AI_PROVIDER=mock (zero-budget MVP).

import { createConversationEngine } from "../conversation/engine.js";
import { getTemplate } from "../templates/index.js";
import { emptyExtracted } from "./types.js";

export class MockAiAdapter {
  constructor(template) {
    this.template = template || null;
  }

  async generateReply({ message, quickReply, state, tenantConfig, template } = {}) {
    const resolved =
      template || this.template || (tenantConfig?.templateId ? getTemplate(tenantConfig.templateId) : getTemplate("realestate"));
    const engine = createConversationEngine(resolved);
    const result = engine.process({ message, quickReply, state });
    const isIntro = !state || !state.step || state.step === "intro";
    if (isIntro && tenantConfig?.greeting) {
      return { ...result, reply: tenantConfig.greeting };
    }
    return result;
  }
}
