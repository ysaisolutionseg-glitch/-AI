// LLM Module Entry Point — initialize providers from config.

import { config } from "../config.js";
import { registerProvider, setFallbackChain, getFirstAvailableProvider, getAvailableProviders } from "./registry.js";
import { GroqProvider } from "./groq-provider.js";
import { GeminiProvider } from "./gemini-provider.js";
import { OpenAIProvider } from "./openai-provider.js";

let initialized = false;

/**
 * Initialize all LLM providers from environment configuration.
 * Called once at startup.
 */
export function initializeLLMProviders() {
  if (initialized) return;

  // Groq (free, fast) - First priority
  if (config.ai.groqApiKey) {
    registerProvider("groq", new GroqProvider({
      apiKey: config.ai.groqApiKey,
      model: config.ai.groqModel || "llama-3.1-70b-versatile",
    }));
  }

  // Gemini (free tier: 1M tokens/day) - Second priority
  if (config.ai.geminiApiKey) {
    registerProvider("gemini", new GeminiProvider({
      apiKey: config.ai.geminiApiKey,
      model: config.ai.geminiModel || "gemini-1.5-flash",
    }));
  }

  // OpenAI (paid) - Third priority
  if (config.ai.openaiApiKey) {
    registerProvider("openai", new OpenAIProvider({
      apiKey: config.ai.openaiApiKey,
      model: config.ai.openaiModel || "gpt-4o-mini",
    }));
  }

  // Set fallback chain from config or use default
  const chain = config.ai.llmFallbackChain || ["groq", "gemini", "openai"];
  setFallbackChain(chain);

  initialized = true;
}

/**
 * Get the primary available provider.
 * @returns {import("./provider-interface.js").LLMProviderInterface|null}
 */
export function getPrimaryProvider() {
  if (!initialized) initializeLLMProviders();
  return getFirstAvailableProvider();
}

/**
 * Check if any LLM provider is available.
 * @returns {boolean}
 */
export function hasLLMProvider() {
  if (!initialized) initializeLLMProviders();
  return getAvailableProviders().length > 0;
}

/**
 * Get list of configured provider names.
 * @returns {string[]}
 */
export function getConfiguredProviders() {
  if (!initialized) initializeLLMProviders();
  return getAvailableProviders();
}

/**
 * Execute a function with automatic provider fallback.
 * @template T
 * @param {(provider: import("./provider-interface.js").LLMProviderInterface) => Promise<T>} fn
 * @returns {Promise<{result: T, providerName: string}>}
 */
export async function executeWithFallback(fn) {
  if (!initialized) initializeLLMProviders();
  const { executeWithFallback: exec } = await import("./registry.js");
  return exec(fn);
}

/**
 * Reset initialization state (for testing).
 */
export function resetLLMProviders() {
  const { clearProviders } = require("./registry.js");
  clearProviders();
  initialized = false;
}

export { LLMProviderInterface } from "./provider-interface.js";
export { GroqProvider } from "./groq-provider.js";
export { GeminiProvider } from "./gemini-provider.js";
export { OpenAIProvider } from "./openai-provider.js";