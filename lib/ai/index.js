// AI provider adapter factory.

import { config } from "../config.js";
import { MockAiAdapter } from "./mock-adapter.js";
import { OpenAiCompatibleAdapter } from "./openai-adapter.js";
import { buildSystemPrompt } from "../conversation/system-prompt.js";
import { getTemplate } from "../templates/index.js";

export function createAiAdapter(template) {
  const resolvedTemplate = template || getTemplate("realestate");
  const provider = config.ai.provider;
  if (provider === "mock") {
    return new MockAiAdapter(resolvedTemplate);
  }
  if (provider === "openai") {
    const adapter = new OpenAiCompatibleAdapter({
      apiKey: config.ai.apiKey,
      baseUrl: config.ai.baseUrl,
      model: config.ai.model,
    });
    // The openai adapter sends the resolved system prompt per call; the
    // concrete provider call is prepared here so chat handlers stay thin.
    return {
      generateReply: async (args) => {
        const { message, quickReply, state, messages, tools, executeTool } = args || {};
        return adapter.generateReply({
          systemPrompt: buildSystemPrompt(resolvedTemplate),
          message,
          messages,
          quickReply,
          state,
          tools,
          executeTool,
        });
      },
    };
  }
  throw new Error(`AI provider not supported: ${provider}`);
}
