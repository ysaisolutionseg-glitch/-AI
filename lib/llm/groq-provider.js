// Groq Provider — fast, free LLM inference via Groq API.
// Base URL: https://api.groq.com/openai/v1
// Models: llama-3.1-70b-versatile, llama-3.1-8b-instant

import { LLMProviderInterface } from "./provider-interface.js";

const DEFAULT_BASE_URL = "https://api.groq.com/openai/v1";
const DEFAULT_MODEL = "llama-3.1-70b-versatile";

const SYSTEM_PROMPT_EXTRACTION = `أنت مساعد ذكي لاستخراج البيانات من محادثات العملاء بالعربية المصرية.
استخرج المعلومات المطلوبة فقط، وأرجع JSON نظيف.
إذا لم تجد معلومة، لا تخترعها — ضع null.`;

const SYSTEM_PROMPT_SUMMARIZATION = `لخص المحادثة التالية في 3-5 جمل بالعربية المصرية.
ركز على: اسم العميل، نوع العقار، الميزانية، الموقع، رقم الهاتف، والقرار النهائي.
كن مختصراً ودقيقاً.`;

export class GroqProvider extends LLMProviderInterface {
  /**
   * @param {Object} config
   * @param {string} config.apiKey - GROQ_API_KEY
   * @param {string} [config.model=llama-3.1-70b-versatile]
   * @param {string} [config.baseUrl=https://api.groq.com/openai/v1]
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
   * @param {Object} options
   * @param {Array<{role:string, content:string}>} options.messages
   * @param {number} [options.maxTokens]
   * @param {number} [options.temperature]
   * @param {Array} [options.tools]
   * @param {Function} [options.executeTool]
   * @returns {Promise<{reply:string, extracted?:Object, isComplete?:boolean, usage?:Object}>}
   */
  async chat({ messages, maxTokens = 1000, temperature = 0.3, tools, executeTool } = {}) {
    return this.withRetry(async () => {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          messages,
          max_tokens: maxTokens,
          temperature,
          tools: tools || undefined,
          tool_choice: tools ? "auto" : undefined,
        }),
      });

      if (!response.ok) {
        const error = new Error(`Groq API error: ${response.status}`);
        error.status = response.status;
        const errorData = await response.json().catch(() => ({}));
        error.details = errorData;
        throw error;
      }

      const data = await response.json();
      const choice = data.choices?.[0];
      if (!choice?.message) {
        throw new Error("Invalid Groq response: no message");
      }

      // Handle tool calls if present
      if (choice.message.tool_calls && executeTool) {
        const toolResults = [];
        for (const toolCall of choice.message.tool_calls) {
          const name = toolCall.function.name;
          const args = JSON.parse(toolCall.function.arguments || "{}");
          const result = await executeTool(name, args);
          toolResults.push({
            role: "tool",
            tool_call_id: toolCall.id,
            content: JSON.stringify(result),
          });
        }

        // Second call with tool results
        const secondResponse = await this.fetchWithTimeout(`${this.baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.apiKey}`,
          },
          body: JSON.stringify({
            model: this.model,
            messages: [...messages, choice.message, ...toolResults],
            max_tokens: maxTokens,
            temperature,
          }),
        });

        if (!secondResponse.ok) {
          const error = new Error(`Groq API error (second call): ${secondResponse.status}`);
          error.status = secondResponse.status;
          throw error;
        }

        const secondData = await secondResponse.json();
        const secondChoice = secondData.choices?.[0];
        return this.parseResponse(secondChoice?.message?.content || "", secondData.usage);
      }

      return this.parseResponse(choice.message.content || "", data.usage);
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
        { role: "system", content: SYSTEM_PROMPT_EXTRACTION },
        { role: "user", content: prompt },
      ],
      maxTokens: 500,
      temperature: 0.1,
    });

    let extracted = {};
    try {
      extracted = JSON.parse(result.reply);
    } catch {
      // If parsing fails, try to extract from text
      extracted = this.parseExtractionFallback(result.reply, fields);
    }

    // Filter only requested fields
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

    const prompt = `لخص المحادثة التالية:\n\n${conversationText}\n\nالملخص:`;

    const result = await this.chat({
      messages: [
        { role: "system", content: SYSTEM_PROMPT_SUMMARIZATION },
        { role: "user", content: prompt },
      ],
      maxTokens: 300,
      temperature: 0.2,
    });

    return { summary: result.reply.trim(), usage: result.usage };
  }

  /**
   * Parse LLM response into structured format.
   * @param {string} content
   * @param {Object} usage
   * @returns {Object}
   */
  parseResponse(content, usage) {
    let reply = content.trim();
    let extracted = null;
    let isComplete = false;

    // Try to parse JSON response if it looks like one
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
      usage: usage
        ? {
            promptTokens: usage.prompt_tokens,
            completionTokens: usage.completion_tokens,
            totalTokens: usage.total_tokens,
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
    return "groq";
  }
}