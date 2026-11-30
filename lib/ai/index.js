// AI provider adapter factory.

import { config } from "../config.js";
import { MockAiAdapter } from "./mock-adapter.js";
import { OpenAiCompatibleAdapter } from "./openai-adapter.js";

export function createAiAdapter() {
  const provider = config.ai.provider;
  if (provider === "mock") {
    return new MockAiAdapter();
  }
  if (provider === "openai") {
    const adapter = new OpenAiCompatibleAdapter({
      apiKey: config.ai.apiKey,
      baseUrl: config.ai.baseUrl,
      model: config.ai.model,
    });
    return adapter;
  }
  throw new Error(`AI provider not supported: ${provider}`);
}
