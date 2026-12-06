// Gemini Provider — Google's Generative AI via Gemini API.
// Base URL: https://generativelanguage.googleapis.com/v1beta/models
// Models: gemini-1.5-flash, gemini-1.5-pro
// Free tier: 1M tokens/day

import { LLMProviderInterface } from "./provider-interface.js";

const DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models";
const DEFAULT_MODEL = "gemini-1.5-flash";

const SYSTEM_PROMPT_EXTRACTION = `أنت مساعد ذكي لاستخراج البيانات من محادثات العملاء بالعربية المصرية.
استخرج المعلومات المطلوبة فقط، وأرجع JSON نظيف.
إذا لم تجد معلومة، لا تخترعها — ضع null.`;

const SYSTEM_PROMPT_SUMMARIZATION = `لخص المحادثة التالية في 3-5 جمل بالعربية المصرية.
ركز على: اسم العميل، نوع العقار، الميزانية، الموقع، رقم الهاتف، والقرار النهائي.
كن مختصراً ودقيقاً.`;

export class GeminiProvider extends LLMProviderInterface {
  /**
   * @param {Object} config
   * @param {string} config.apiKey - GEMINI_API_KEY
   * @param {string} [config.model=gemini-1.5-flash]
   * @param {string} [config.baseUrl=https://generativelanguage.googleapis.com/v1beta/models]
   * @param {number} [config.timeout=10000]
   * @param {number} [config.maxRetries=3]
   */
  constructor(config = {}) {
    super({
      apiKey: config.apiKey,
      model: config.model || DEFAULT_MODEL,
      baseUrl: config.baseUrl || DEFAULT_BASE_URL,
      timeout: config.timeout,
      maxRetries: config.maxRetries,
    });
  }

  /**
   * Build the full API URL for a given endpoint.
   * @param {string} endpoint - "generateContent" or "streamGenerateContent"
   * @returns {string}
   */
  getApiUrl(endpoint = "generateContent") {
    return `${this.baseUrl}/${this.model}:${endpoint}?key=${this.apiKey}`;
  }

  /**
   * Convert standard messages to Gemini format.
   * @param {Array<{role:string, content:string}>} messages
   * @returns {Array<{role:string, parts:Array<{text:string}>>}
   */
  convertMessages(messages) {
    return messages.map((msg) => ({
      role: msg.role === "assistant" ? "model" : "user",
      parts: [{ text: msg.content }],
    }));
  }

  /**
   * Chat completion via Gemini API.
   * @param {Object} options
   * @param {Array<{role:string, content:string}>} options.messages
   * @param {number} [options.maxTokens]
   * @param {number} [options.temperature]
   * @returns {Promise<{reply:string, extracted?:Object, isComplete?:boolean, usage?:Object}>}
   */
  async chat({ messages, maxTokens = 1000, temperature = 0.3 } = {}) {
    return this.withRetry(async () => {
      const geminiMessages = this.convertMessages(messages);

      const response = await this.fetchWithTimeout(this.getApiUrl(), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          contents: geminiMessages,
          generationConfig: {
            maxOutputTokens: maxTokens,
            temperature,
            topP: 0.95,
            topK: 40,
          },
          safetySettings: [
            { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_MEDIUM_AND_ABOVE" },
            { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_MEDIUM_AND_ABOVE" },
            { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_MEDIUM_AND_ABOVE" },
            { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_MEDIUM_AND_ABOVE" },
          ],
        }),
      });

      if (!response.ok) {
        const error = new Error(`Gemini API error: ${response.status}`);
        error.status = response.status;
        const errorData = await response.json().catch(() => ({}));
        error.details = errorData;
        throw error;
      }

      const data = await response.json();
      const candidate = data.candidates?.[0];
      if (!candidate?.content?.parts?.[0]?.text) {
        throw new Error("Invalid Gemini response: no content");
      }

      const content = candidate.content.parts[0].text;
      return this.parseResponse(content, data.usageMetadata);
    });
  }

  /**
   * Extract structured data from user text.
   * @param {string} text
   * @param {Object} schema - { fields: string[], context?: Object }
   * @returns {Promise<{data: Object, usage?: Object}>}
   */
  async extractData(text, schema) {
    const fields = schema?.fields || ["name", "budget", "location", "propertyType", "purpose", "phone"];
    const context = schema?.context || {};

    const prompt = `استخرج المعلومات التالية من نص العميل: ${fields.join(", ")}.

نص العميل: "${text}"

السياق الحالي: ${JSON.stringify(context, null, 2)}

أرجع JSON فقط بالشكل:
{
  "field1": "value أو null",
  "field2": "value أو null"
}`;

    const result = await this.chat({
      messages: [
        { role: "user", content: `${SYSTEM_PROMPT_EXTRACTION}\n\n${prompt}` },
      ],
      maxTokens: 500,
      temperature: 0.1,
    });

    let extracted = {};
    try {
      extracted = JSON.parse(result.reply);
    } catch {
      extracted = this.parseExtractionFallback(result.reply, fields);
    }

    const filtered = {};
    for (const field of fields) {
      if (extracted[field] !== undefined && extracted[field] !== null && extracted[field] !== "") {
        filtered[field] = extracted[field];
      }
    }

    return { data: filtered, usage: result.usage };
  }

  /**
   * Summarize conversation history.
   * @param {Array<{role:string, content:string}>} messages
   * @returns {Promise<{summary: string, usage?: Object}>}
   */
  async summarize(messages) {
    const conversationText = messages
      .filter((m) => m.role === "user" || m.role === "assistant")
      .map((m) => `${m.role === "user" ? "العميل" : "البوت"}: ${m.content}`)
      .join("\n");

    const prompt = `${SYSTEM_PROMPT_SUMMARIZATION}\n\nلخص المحادثة التالية:\n\n${conversationText}\n\nالملخص:`;

    const result = await this.chat({
      messages: [{ role: "user", content: prompt }],
      maxTokens: 300,
      temperature: 0.2,
    });

    return { summary: result.reply.trim(), usage: result.usage };
  }

  /**
   * Parse LLM response into structured format.
   * @param {string} content
   * @param {Object} usageMetadata
   * @returns {Object}
   */
  parseResponse(content, usageMetadata) {
    let reply = content.trim();
    let extracted = null;
    let isComplete = false;

    if (reply.startsWith("{") && reply.endsWith("}")) {
      try {
        const parsed = JSON.parse(reply);
        reply = parsed.reply || reply;
        extracted = parsed.extracted || null;
        isComplete = Boolean(parsed.isComplete);
      } catch {
        // Not JSON, use as-is
      }
    }

    return {
      reply,
      extracted,
      isComplete,
      usage: usageMetadata
        ? {
            promptTokens: usageMetadata.promptTokenCount || 0,
            completionTokens: usageMetadata.candidatesTokenCount || 0,
            totalTokens: usageMetadata.totalTokenCount || 0,
          }
        : undefined,
    };
  }

  /**
   * Fallback extraction when JSON parsing fails.
   * @param {string} text
   * @param {string[]} fields
   * @returns {Object}
   */
  parseExtractionFallback(text, fields) {
    const result = {};
    for (const field of fields) {
      const regex = new RegExp(`"${field}"\\s*:\\s*"([^"]+)"`, "i");
      const match = text.match(regex);
      if (match) result[field] = match[1];
    }
    return result;
  }

  getName() {
    return "gemini";
  }
}