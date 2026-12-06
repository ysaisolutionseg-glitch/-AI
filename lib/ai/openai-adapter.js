// OpenAI-compatible AI adapter (fetch-based). Works with any OpenAI-compatible
// endpoint (OpenAI, OpenRouter, Groq, Together, local servers, etc.).
//
// When the caller supplies `tools` and `executeTool`, the adapter performs one
// tool round: the model may request tools, the adapter runs only declared tools,
// appends a `role: "tool"` message, and asks the model for the final JSON reply.

import { emptyExtracted } from "./types.js";

const REQUEST_TIMEOUT_MS = 30_000;

export class OpenAiCompatibleAdapter {
  constructor({ apiKey, baseUrl, model } = {}) {
    this.apiKey = apiKey;
    this.baseUrl = baseUrl;
    this.model = model;
  }

  async requestCompletion({ messages, tools, signal }) {
    const body = {
      model: this.model,
      temperature: 0.7,
      messages,
    };
    if (Array.isArray(tools) && tools.length > 0) {
      body.tools = tools;
      body.tool_choice = "auto";
    }
    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      signal,
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      throw new Error(`OpenAI-compatible request failed with status ${response.status}`);
    }
    const json = await response.json();
    return json?.choices?.[0]?.message || {};
  }

  async generateReply({
    systemPrompt,
    message,
    messages = [],
    state,
    quickReply,
    tools,
    executeTool,
  } = {}) {
    const conversation = messages.map((m) => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: m.content,
    }));
    const currentTurn = quickReply ? String(quickReply) : message ? String(message) : "";
    if (currentTurn) {
      conversation.push({ role: "user", content: currentTurn });
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let assistantMessage;
    try {
      const requestMessages = [{ role: "system", content: systemPrompt }, ...conversation];
      assistantMessage = await this.requestCompletion({
        messages: requestMessages,
        tools,
        signal: controller.signal,
      });

      const toolCalls = Array.isArray(assistantMessage?.tool_calls)
        ? assistantMessage.tool_calls
        : [];
      if (toolCalls.length > 0 && typeof executeTool === "function") {
        const declared = new Set(
          (Array.isArray(tools) ? tools : [])
            .map((tool) => tool?.function?.name)
            .filter(Boolean),
        );
        requestMessages.push({
          role: "assistant",
          content: assistantMessage.content ?? null,
          tool_calls: toolCalls,
        });
        for (const call of toolCalls) {
          const name = call?.function?.name;
          let args = {};
          try {
            args = JSON.parse(call?.function?.arguments || "{}");
          } catch {
            args = {};
          }
          let result;
          if (!declared.has(name)) {
            result = { error: "unknown_tool", name };
          } else {
            try {
              result = await executeTool(name, args);
            } catch {
              result = { error: "tool_failed", name };
            }
          }
          requestMessages.push({
            role: "tool",
            tool_call_id: call?.id || "",
            content: JSON.stringify(result ?? null),
          });
        }
        assistantMessage = await this.requestCompletion({
          messages: requestMessages,
          tools,
          signal: controller.signal,
        });
      }
    } finally {
      clearTimeout(timeoutId);
    }

    const content = assistantMessage?.content || "{}";
    let parsed = {};
    try {
      parsed = typeof content === "string" ? JSON.parse(content) : content;
    } catch (e) {
      parsed = { reply: content };
    }

    const reply =
      typeof parsed.reply === "string" && parsed.reply.trim()
        ? parsed.reply
        : "معلش، ممكن تعيد اللي قلته تاني؟";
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
