// LLM Provider Interface — unified contract for all LLM providers.
// All providers must implement this interface for plug-and-play fallback.

/**
 * @typedef {Object} ChatMessage
 * @property {"system"|"user"|"assistant"|"tool"} role
 * @property {string} content
 * @property {string} [tool_call_id]
 * @property {string} [name]
 */

/**
 * @typedef {Object} ChatOptions
 * @property {number} [maxTokens]
 * @property {number} [temperature]
 * @property {Object[]} [tools]
 * @property {Function} [executeTool]
 */

/**
 * @typedef {Object} ChatResult
 * @property {string} reply
 * @property {Object} [extracted]
 * @property {boolean} [isComplete]
 * @property {Object} [usage] - { promptTokens, completionTokens, totalTokens }
 */

/**
 * @typedef {Object} ExtractionSchema
 * @property {string[]} fields - Fields to extract (name, budget, location, etc.)
 * @property {Object} [context] - Current conversation context
 */

/**
 * @typedef {Object} ExtractionResult
 * @property {Object} data - Extracted key-value pairs
 * @property {Object} [usage]
 */

/**
 * Base interface that all LLM providers must implement.
 * Provides chat, structured extraction, and summarization capabilities.
 */
export class LLMProviderInterface {
  /**
   * @param {Object} config
   * @param {string} config.apiKey
   * @param {string} config.model
   * @param {string} [config.baseUrl]
   * @param {number} [config.timeout=10000] - Request timeout in ms
   * @param {number} [config.maxRetries=3] - Max retry attempts
   */
  constructor(config) {
    this.apiKey = config.apiKey;
    this.model = config.model;
    this.baseUrl = config.baseUrl;
    this.timeout = config.timeout || 10000;
    this.maxRetries = config.maxRetries || 3;
  }

  /**
   * Chat completion with optional tool calling.
   * @param {ChatMessage[]} messages
   * @param {ChatOptions} options
   * @returns {Promise<ChatResult>}
   */
  async chat(messages, options = {}) {
    throw new Error("chat() must be implemented by provider");
  }

  /**
   * Structured data extraction from free text.
   * @param {string} text - User input text
   * @param {ExtractionSchema} schema - Fields to extract
   * @returns {Promise<ExtractionResult>}
   */
  async extractData(text, schema) {
    throw new Error("extractData() must be implemented by provider");
  }

  /**
   * Summarize conversation for handoff/followup.
   * @param {ChatMessage[]} messages - Conversation history
   * @returns {Promise<{summary: string, usage?: Object}>}
   */
  async summarize(messages) {
    throw new Error("summarize() must be implemented by provider");
  }

  /**
   * Check if provider is available (has valid API key).
   * @returns {boolean}
   */
  isAvailable() {
    return Boolean(this.apiKey);
  }

  /**
   * Get provider name for logging.
   * @returns {string}
   */
  getName() {
    return this.constructor.name.replace("Provider", "").toLowerCase();
  }

  /**
   * Execute with retry and exponential backoff.
   * @template T
   * @param {() => Promise<T>} fn
   * @returns {Promise<T>}
   */
  async withRetry(fn) {
    let lastError;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        return await fn();
      } catch (error) {
        lastError = error;
        const isLastAttempt = attempt === this.maxRetries;
        const isRetryable = this.isRetryableError(error);
        if (isLastAttempt || !isRetryable) {
          throw error;
        }
        // Exponential backoff: 1s, 2s, 4s...
        const delay = Math.min(1000 * Math.pow(2, attempt), 10000);
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
    throw lastError;
  }

  /**
   * Determine if an error is retryable.
   * @param {Error} error
   * @returns {boolean}
   */
  isRetryableError(error) {
    // Network errors, timeouts, 5xx, 429 are retryable
    if (error.name === "AbortError" || error.code === "ECONNRESET" || error.code === "ETIMEDOUT") {
      return true;
    }
    if (error.status) {
      return error.status >= 500 || error.status === 429;
    }
    return false;
  }

  /**
   * Make HTTP request with timeout.
   * @param {string} url
   * @param {RequestInit} init
   * @returns {Promise<Response>}
   */
  async fetchWithTimeout(url, init) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.timeout);
    try {
      const response = await fetch(url, { ...init, signal: controller.signal });
      return response;
    } finally {
      clearTimeout(timeoutId);
    }
  }
}