import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { OpenAiCompatibleAdapter } from "../lib/ai/openai-adapter.js";

function makeAdapter() {
  return new OpenAiCompatibleAdapter({ apiKey: "test-key", baseUrl: "https://api.example.test/v1", model: "test-model" });
}

describe("lib/ai/openai-adapter — real model calls", () => {
  let captured;

  beforeEach(() => {
    captured = null;
    global.fetch = vi.fn(async (url, init) => {
      captured = { url: String(url), init };
      return {
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  reply: "أهلاً بيك! تحب شقة ولا فيلا؟",
                  extracted: { name: "Ahmed" },
                  quickReplies: ["شقة", "فيلا"],
                  isComplete: false,
                }),
              },
            },
          ],
        }),
      };
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("sends the current user message to the model", async () => {
    const adapter = makeAdapter();
    await adapter.generateReply({ systemPrompt: "sys", message: "عايز شقة في التجمع", messages: [], state: {} });
    const body = JSON.parse(captured.init.body);
    expect(body.messages).toContainEqual({ role: "user", content: "عايز شقة في التجمع" });
  });

  it("keeps prior conversation turns before the new user message", async () => {
    const adapter = makeAdapter();
    await adapter.generateReply({
      systemPrompt: "sys",
      message: "وميزانيتي 3 مليون",
      messages: [
        { role: "assistant", content: "أهلاً" },
        { role: "user", content: "عايز شقة" },
      ],
      state: {},
    });
    const body = JSON.parse(captured.init.body);
    expect(body.messages[0]).toEqual({ role: "system", content: "sys" });
    expect(body.messages).toContainEqual({ role: "user", content: "عايز شقة" });
    expect(body.messages[body.messages.length - 1]).toEqual({ role: "user", content: "وميزانيتي 3 مليون" });
  });

  it("aborts the request after 30 seconds", async () => {
    vi.useFakeTimers();
    let signal;
    global.fetch = vi.fn((url, init) => {
      signal = init.signal;
      return new Promise((_, reject) => {
        init.signal.addEventListener("abort", () => reject(new Error("aborted")));
      });
    });
    const adapter = makeAdapter();
    const promise = adapter.generateReply({ systemPrompt: "sys", message: "hello", messages: [], state: {} });
    expect(signal).toBeTruthy();
    const assertion = expect(promise).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(30000);
    await assertion;
  });
});
