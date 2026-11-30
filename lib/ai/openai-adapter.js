// OpenAI-compatible AI adapter (fetch-based). Works with any OpenAI-compatible
// endpoint (OpenAI, OpenRouter, Groq, Together, local servers, etc.).

import { emptyExtracted } from "./types.js";

export class OpenAiCompatibleAdapter {
  constructor({ apiKey, baseUrl, model } = {}) {
    this.apiKey = apiKey;
    this.baseUrl = baseUrl;
    this.model = model;
  }

  async generateReply({ systemPrompt, messages = [], state, quickReply } = {}) {
    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        temperature: 0.7,
        messages: [
          { role: "system", content: systemPrompt },
          ...messages.map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content })),
        ],
      }),
    });

    if (!response.ok) {
      throw new Error(`OpenAI-compatible request failed with status ${response.status}`);
    }

    const json = await response.json();
    const content = json?.choices?.[0]?.message?.content || "{}";
    let parsed = {};
    try {
      parsed = typeof content === "string" ? JSON.parse(content) : content;
    } catch (e) {
      parsed = { reply: content };
    }

    const reply = typeof parsed.reply === "string" ? parsed.reply : "حاورنا معاك، خلينا نكمل.";
    const extracted = { ...emptyExtracted(), ...(parsed.extracted || {}) };

    return {
      reply,
      extracted,
      quickReplies: Array.isArray(parsed.quickReplies) ? parsed.quickReplies : [],
      state: state || null,
      isComplete: Boolean(parsed.isComplete),
    };
  }
}
