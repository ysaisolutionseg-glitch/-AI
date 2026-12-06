// LLM Provider Registry — manages available providers and fallback chain.

import { LLMProviderInterface } from "./provider-interface.js";

/** @type {Map<string, LLMProviderInterface>} */
const providers = new Map();

/** @type {string[]} */
let fallbackChain = ["groq", "gemini", "openai"];

/**
 * Register a provider instance.
 * @param {string} name - Provider name (e.g., "groq", "gemini", "openai")
 * @param {LLMProviderInterface} provider - Provider instance
 */
export function registerProvider(name, provider) {
  if (!(provider instanceof LLMProviderInterface)) {
    throw new Error(`Provider ${name} must extend LLMProviderInterface`);
  }
  providers.set(name.toLowerCase(), provider);
}

/**
 * Get a provider by name.
 * @param {string} name
 * @returns {LLMProviderInterface|undefined}
 */
export function getProvider(name) {
  return providers.get(name.toLowerCase());
}

/**
 * Get all registered provider names.
 * @returns {string[]}
 */
export function getAvailableProviders() {
  return Array.from(providers.keys());
}

/**
 * Get the current fallback chain.
 * @returns {string[]}
 */
export function getFallbackChain() {
  return [...fallbackChain];
}

/**
 * Set the fallback chain order.
 * @param {string[]} chain - Ordered provider names
 */
export function setFallbackChain(chain) {
  fallbackChain = chain.map((name) => name.toLowerCase());
}

/**
 * Get the first available provider in the fallback chain.
 * @returns {LLMProviderInterface|null}
 */
export function getFirstAvailableProvider() {
  for (const name of fallbackChain) {
    const provider = providers.get(name);
    if (provider && provider.isAvailable()) {
      return provider;
    }
  }
  return null;
}

/**
 * Execute a function with automatic fallback across providers.
 * @template T
 * @param {(provider: LLMProviderInterface) => Promise<T>} fn
 * @returns {Promise<{result: T, providerName: string}>}
 */
export async function executeWithFallback(fn) {
  const availableProviders = fallbackChain
    .map((name) => providers.get(name))
    .filter((p) => p && p.isAvailable());

  if (availableProviders.length === 0) {
    throw new Error("No available LLM providers configured");
  }

  let lastError;
  for (const provider of availableProviders) {
    try {
      const result = await fn(provider);
      return { result, providerName: provider.getName() };
    } catch (error) {
      lastError = error;
      // Continue to next provider on failure
      continue;
    }
  }
  throw lastError;
}

/**
 * Clear all providers (mainly for testing).
 */
export function clearProviders() {
  providers.clear();
}