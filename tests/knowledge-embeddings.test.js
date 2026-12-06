import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

describe("getEmbeddingConfig", () => {
  it("returns default config when env vars not set", async () => {
    vi.stubEnv("EMBEDDING_MODEL", "");
    vi.stubEnv("EMBEDDING_DIMENSION", "");
    vi.stubEnv("NEON_AI_GATEWAY_URL", "");
    vi.resetModules();

    // Re-import after env changes
    const { getEmbeddingConfig } = await import("../lib/knowledge/embeddings.js");
    const cfg = getEmbeddingConfig();
    expect(cfg.model).toBe("text-embedding-3-small");
    expect(cfg.dimension).toBe(1536);
    expect(cfg.baseUrl).toBe("https://ai-gateway.neon.tech/v1");
  });

  it("uses custom model from env", async () => {
    vi.stubEnv("EMBEDDING_MODEL", "custom-model");
    vi.stubEnv("EMBEDDING_DIMENSION", "1024");
    vi.stubEnv("NEON_AI_GATEWAY_URL", "https://custom.gateway/v1");
    vi.resetModules();

    const { getEmbeddingConfig } = await import("../lib/knowledge/embeddings.js");
    const cfg = getEmbeddingConfig();
    expect(cfg.model).toBe("custom-model");
    expect(cfg.dimension).toBe(1024);
    expect(cfg.baseUrl).toBe("https://custom.gateway/v1");
  });
});

describe("embedTexts", () => {
  beforeEach(() => {
    vi.stubEnv("NEON_API_KEY", "test-api-key");
    vi.stubEnv("EMBEDDING_MODEL", "text-embedding-3-small");
    vi.stubEnv("EMBEDDING_DIMENSION", "1536");
    vi.stubEnv("NEON_AI_GATEWAY_URL", "https://test-gateway.example.com/v1");
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("returns empty array for empty input", async () => {
    const { embedTexts } = await import("../lib/knowledge/embeddings.js");
    const result = await embedTexts({ texts: [] });
    expect(result.embeddings).toEqual([]);
    expect(result.model).toBe("text-embedding-3-small");
    expect(result.dimension).toBe(1536);
    expect(result.usage.promptTokens).toBe(0);
  });

  it("generates embeddings for single text", async () => {
    const mockEmbedding = new Array(1536).fill(0.1);
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [{ index: 0, embedding: mockEmbedding }],
        usage: { prompt_tokens: 50, total_tokens: 50 },
      }),
    });

    const { embedTexts } = await import("../lib/knowledge/embeddings.js");
    const result = await embedTexts({ texts: ["test text"] });

    expect(result.embeddings).toHaveLength(1);
    expect(result.embeddings[0]).toHaveLength(1536);
    expect(result.usage.promptTokens).toBe(50);
  });

  it("generates embeddings for multiple texts", async () => {
    const mockEmbedding = new Array(1536).fill(0.1);
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [
          { index: 0, embedding: mockEmbedding },
          { index: 1, embedding: mockEmbedding },
        ],
        usage: { prompt_tokens: 100, total_tokens: 100 },
      }),
    });

    const { embedTexts } = await import("../lib/knowledge/embeddings.js");
    const result = await embedTexts({ texts: ["text 1", "text 2"] });

    expect(result.embeddings).toHaveLength(2);
    expect(result.usage.promptTokens).toBe(100);
  });

  it("batches requests larger than MAX_BATCH_SIZE", async () => {
    const mockEmbedding = new Array(1536).fill(0.1);
    let callCount = 0;
    global.fetch = vi.fn().mockImplementation(() => {
      callCount++;
      return Promise.resolve({
        ok: true,
        json: async () => ({
          data: [{ index: 0, embedding: mockEmbedding }],
          usage: { prompt_tokens: 10, total_tokens: 10 },
        }),
      });
    });

    const { embedTexts } = await import("../lib/knowledge/embeddings.js");
    const texts = Array(250).fill("test"); // > MAX_BATCH_SIZE (100)
    await embedTexts({ texts });

    // Should make 3 calls (100 + 100 + 50)
    expect(callCount).toBe(3);
  });

  it("throws on gateway error", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      statusText: "Internal Server Error",
      json: async () => ({ error: "server error" }),
    });

    const { embedTexts } = await import("../lib/knowledge/embeddings.js");
    await expect(embedTexts({ texts: ["test"] })).rejects.toMatchObject({ code: "EMBEDDING_FAILED" });
  });

  it("throws on dimension mismatch", async () => {
    const wrongDimEmbedding = new Array(1024).fill(0.1); // Wrong dimension
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [{ index: 0, embedding: wrongDimEmbedding }],
        usage: { prompt_tokens: 50, total_tokens: 50 },
      }),
    });

    const { embedTexts } = await import("../lib/knowledge/embeddings.js");
    await expect(embedTexts({ texts: ["test"] })).rejects.toThrow("Embedding dimension mismatch");
  });

  it("throws when NEON_API_KEY not configured", async () => {
    vi.unstubAllEnvs(); // Remove NEON_API_KEY
    vi.resetModules();

    const { embedTexts } = await import("../lib/knowledge/embeddings.js");
    await expect(embedTexts({ texts: ["test"] })).rejects.toThrow("NEON_API_KEY not configured");
  });
});

describe("embedText", () => {
  beforeEach(() => {
    vi.stubEnv("NEON_API_KEY", "test-api-key");
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("returns embedding for single text", async () => {
    const mockEmbedding = new Array(1536).fill(0.1);
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [{ index: 0, embedding: mockEmbedding }],
        usage: { prompt_tokens: 50, total_tokens: 50 },
      }),
    });

    const { embedText } = await import("../lib/knowledge/embeddings.js");
    const embedding = await embedText("single text");

    expect(embedding).toHaveLength(1536);
  });
});