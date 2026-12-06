import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { LLMProviderInterface } from "../lib/llm/provider-interface.js";
import { registerProvider, getProvider, getAvailableProviders, getFallbackChain, setFallbackChain, getFirstAvailableProvider, executeWithFallback, clearProviders } from "../lib/llm/registry.js";
import { GroqProvider } from "../lib/llm/groq-provider.js";
import { GeminiProvider } from "../lib/llm/gemini-provider.js";
import { OpenAIProvider } from "../lib/llm/openai-provider.js";

class TestProvider extends LLMProviderInterface {
  constructor(name, shouldFail = false) {
    super({ apiKey: "test-key", model: "test-model" });
    this.name = name;
    this.shouldFail = shouldFail;
    this.callCount = 0;
  }

  isAvailable() {
    return true; // Always available, failures happen at runtime
  }

  getName() {
    return this.name;
  }

  async chat() {
    this.callCount++;
    if (this.shouldFail) throw new Error(`${this.name} failed`);
    return { reply: `Response from ${this.name}`, usage: { totalTokens: 100 } };
  }

  async extractData(text) {
    return { data: { extracted: text }, usage: { totalTokens: 50 } };
  }

  async summarize() {
    return { summary: `Summary from ${this.name}`, usage: { totalTokens: 30 } };
  }
}

beforeEach(() => {
  clearProviders();
});

afterEach(() => {
  clearProviders();
  vi.restoreAllMocks();
});

describe("LLMProviderInterface", () => {
  it("is abstract and throws on unimplemented methods", async () => {
    const provider = new LLMProviderInterface({ apiKey: "test" });
    await expect(provider.chat([])).rejects.toThrow("chat() must be implemented");
    await expect(provider.extractData("", {})).rejects.toThrow("extractData() must be implemented");
    await expect(provider.summarize([])).rejects.toThrow("summarize() must be implemented");
  });

  it("isAvailable returns true when apiKey exists", () => {
    const provider = new LLMProviderInterface({ apiKey: "key" });
    expect(provider.isAvailable()).toBe(true);
  });

  it("isAvailable returns false when apiKey missing", () => {
    const provider = new LLMProviderInterface({ apiKey: "" });
    expect(provider.isAvailable()).toBe(false);
  });

  it("withRetry retries on retryable errors", async () => {
    let attempts = 0;
    const provider = new LLMProviderInterface({ apiKey: "key", maxRetries: 3 });
    const error = new Error("Network error");
    error.code = "ECONNRESET";

    await expect(provider.withRetry(async () => {
      attempts++;
      if (attempts < 3) throw error;
      return "success";
    })).resolves.toBe("success");

    expect(attempts).toBe(3);
  });

  it("withRetry does not retry on non-retryable errors", async () => {
    let attempts = 0;
    const provider = new LLMProviderInterface({ apiKey: "key", maxRetries: 3 });
    const error = new Error("Bad request");
    error.status = 400;

    await expect(provider.withRetry(async () => {
      attempts++;
      throw error;
    })).rejects.toThrow("Bad request");

    expect(attempts).toBe(1);
  });

  it("withRetry retries on 5xx errors", async () => {
    let attempts = 0;
    const provider = new LLMProviderInterface({ apiKey: "key", maxRetries: 2 });
    const error = new Error("Server error");
    error.status = 500;

    await expect(provider.withRetry(async () => {
      attempts++;
      if (attempts < 2) throw error;
      return "success";
    })).resolves.toBe("success");

    expect(attempts).toBe(2);
  });

  it("withRetry retries on 429 errors", async () => {
    let attempts = 0;
    const provider = new LLMProviderInterface({ apiKey: "key", maxRetries: 2 });
    const error = new Error("Rate limited");
    error.status = 429;

    await expect(provider.withRetry(async () => {
      attempts++;
      if (attempts < 2) throw error;
      return "success";
    })).resolves.toBe("success");

    expect(attempts).toBe(2);
  });
});

describe("Provider Registry", () => {
  it("registers and retrieves providers", () => {
    const p1 = new TestProvider("test1");
    registerProvider("test1", p1);
    expect(getProvider("test1")).toBe(p1);
    expect(getAvailableProviders()).toContain("test1");
  });

  it("throws when registering non-LLMProviderInterface", () => {
    expect(() => registerProvider("bad", {})).toThrow("must extend LLMProviderInterface");
  });

  it("getFallbackChain returns default chain", () => {
    expect(getFallbackChain()).toEqual(["groq", "gemini", "openai"]);
  });

  it("setFallbackChain updates the chain", () => {
    setFallbackChain(["gemini", "groq"]);
    expect(getFallbackChain()).toEqual(["gemini", "groq"]);
  });

  it("getFirstAvailableProvider returns first available in chain", () => {
    const unavailable = new TestProvider("groq");
    unavailable.isAvailable = () => false;
    registerProvider("groq", unavailable); // unavailable
    registerProvider("gemini", new TestProvider("gemini")); // available
    registerProvider("openai", new TestProvider("openai")); // available

    const provider = getFirstAvailableProvider();
    expect(provider).toBeTruthy();
    expect(provider.getName()).toBe("gemini");
  });

  it("getFirstAvailableProvider returns null when none available", () => {
    const p1 = new TestProvider("groq");
    p1.isAvailable = () => false;
    const p2 = new TestProvider("gemini");
    p2.isAvailable = () => false;
    registerProvider("groq", p1);
    registerProvider("gemini", p2);
    expect(getFirstAvailableProvider()).toBeNull();
  });

  it("executeWithFallback tries providers in order until success", async () => {
    const p1 = new TestProvider("fail1", true);
    const p2 = new TestProvider("fail2", true);
    const p3 = new TestProvider("success");

    registerProvider("fail1", p1);
    registerProvider("fail2", p2);
    registerProvider("success", p3);
    setFallbackChain(["fail1", "fail2", "success"]);

    const { result, providerName } = await executeWithFallback((p) => p.chat([]));
    expect(result.reply).toBe("Response from success");
    expect(providerName).toBe("success");
  });

  it("executeWithFallback throws when all available providers fail at runtime", async () => {
    const p1 = new TestProvider("fail1");
    const p2 = new TestProvider("fail2");
    p1.shouldFail = true;
    p2.shouldFail = true;

    registerProvider("fail1", p1);
    registerProvider("fail2", p2);
    setFallbackChain(["fail1", "fail2"]);

    await expect(executeWithFallback((p) => p.chat([]))).rejects.toThrow("fail2 failed");
  });

  it("executeWithFallback throws when no providers configured", async () => {
    await expect(executeWithFallback((p) => p.chat([]))).rejects.toThrow("No available LLM providers");
  });
});

describe("GroqProvider", () => {
  it("extends LLMProviderInterface", () => {
    const provider = new GroqProvider({ apiKey: "test-key" });
    expect(provider).toBeInstanceOf(LLMProviderInterface);
    expect(provider.getName()).toBe("groq");
  });

  it("uses default model when not specified", () => {
    const provider = new GroqProvider({ apiKey: "test-key" });
    expect(provider.model).toBe("llama-3.1-70b-versatile");
  });

  it("uses custom model when specified", () => {
    const provider = new GroqProvider({ apiKey: "test-key", model: "llama-3.1-8b-instant" });
    expect(provider.model).toBe("llama-3.1-8b-instant");
  });

  it("isAvailable returns true with apiKey", () => {
    const provider = new GroqProvider({ apiKey: "test-key" });
    expect(provider.isAvailable()).toBe(true);
  });

  it("isAvailable returns false without apiKey", () => {
    const provider = new GroqProvider({ apiKey: "" });
    expect(provider.isAvailable()).toBe(false);
  });
});

describe("GeminiProvider", () => {
  it("extends LLMProviderInterface", () => {
    const provider = new GeminiProvider({ apiKey: "test-key" });
    expect(provider).toBeInstanceOf(LLMProviderInterface);
    expect(provider.getName()).toBe("gemini");
  });

  it("uses default model when not specified", () => {
    const provider = new GeminiProvider({ apiKey: "test-key" });
    expect(provider.model).toBe("gemini-1.5-flash");
  });

  it("uses custom model when specified", () => {
    const provider = new GeminiProvider({ apiKey: "test-key", model: "gemini-1.5-pro" });
    expect(provider.model).toBe("gemini-1.5-pro");
  });
});

describe("OpenAIProvider", () => {
  it("extends LLMProviderInterface", () => {
    const provider = new OpenAIProvider({ apiKey: "test-key" });
    expect(provider).toBeInstanceOf(LLMProviderInterface);
    expect(provider.getName()).toBe("openai");
  });

  it("uses default model when not specified", () => {
    const provider = new OpenAIProvider({ apiKey: "test-key" });
    expect(provider.model).toBe("gpt-4o-mini");
  });

  it("uses custom model when specified", () => {
    const provider = new OpenAIProvider({ apiKey: "test-key", model: "gpt-4o" });
    expect(provider.model).toBe("gpt-4o");
  });
});