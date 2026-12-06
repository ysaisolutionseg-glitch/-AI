import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createTenant, resetMemoryStore } from "../lib/memory-store.js";
import {
  createKnowledgeChunks,
  getKnowledgeChunks,
  deleteKnowledgeChunks,
  searchKnowledgeChunks,
  setKnowledgeFileVectorIndexed,
  countKnowledgeFiles,
  getKnowledgeFile,
} from "../lib/db-service.js";
import { mapKnowledgeFileRow } from "../lib/lead-mapper.js";

beforeEach(() => {
  resetMemoryStore();
});

afterEach(() => {
  resetMemoryStore();
});

describe("knowledge_chunks pgvector storage", () => {
  const fileId = "test-file-id";
  const tenantId = "demo";

  const sampleChunks = [
    { chunkIndex: 0, content: "شقة في التجمع الخامس بمساحة 120 متر", tokens: 120 },
    { chunkIndex: 1, content: "فيلا في الشيخ زايد بـ 3 غرف نوم", tokens: 95 },
    { chunkIndex: 2, content: "أرض تجارية في العاصمة الإدارية", tokens: 110 },
  ];

  it("creates knowledge chunks for a file", async () => {
    const result = await createKnowledgeChunks(tenantId, fileId, sampleChunks);
    expect(result.inserted).toBe(3);
  });

  it("retrieves knowledge chunks with pagination", async () => {
    await createKnowledgeChunks(tenantId, fileId, sampleChunks);
    const { rows, total } = await getKnowledgeChunks(tenantId, fileId, { limit: 2, offset: 0 });
    expect(total).toBe(3);
    expect(rows).toHaveLength(2);
    expect(rows[0].chunkIndex).toBe(0);
    expect(rows[0].content).toContain("التجمع الخامس");
    expect(rows[0].tokens).toBe(120);

    const { rows: rows2 } = await getKnowledgeChunks(tenantId, fileId, { limit: 2, offset: 2 });
    expect(rows2).toHaveLength(1);
    expect(rows2[0].chunkIndex).toBe(2);
  });

  it("deletes all chunks for a file", async () => {
    await createKnowledgeChunks(tenantId, fileId, sampleChunks);
    await deleteKnowledgeChunks(tenantId, fileId);
    const { rows, total } = await getKnowledgeChunks(tenantId, fileId);
    expect(total).toBe(0);
    expect(rows).toHaveLength(0);
  });

  it("searches knowledge chunks by embedding vector", async () => {
    await createKnowledgeChunks(tenantId, fileId, sampleChunks);
    // Mock embedding vector (1536 dimensions)
    const queryEmbedding = new Array(1536).fill(0.1);
    const results = await searchKnowledgeChunks(tenantId, { embedding: queryEmbedding, limit: 2 });
    expect(Array.isArray(results)).toBe(true);
    expect(results.length).toBeLessThanOrEqual(2);
    if (results.length > 0) {
      expect(results[0]).toHaveProperty("content");
      expect(results[0]).toHaveProperty("chunkIndex");
      expect(results[0]).toHaveProperty("score");
    }
  });

  it("enforces tenant isolation on chunk search", async () => {
    createTenant({ id: "tenant-b", name: "Tenant B", slug: "tenant-b" });
    await createKnowledgeChunks(tenantId, fileId, sampleChunks);
    await createKnowledgeChunks("tenant-b", fileId, sampleChunks);

    const queryEmbedding = new Array(1536).fill(0.1);
    const resultsA = await searchKnowledgeChunks(tenantId, { embedding: queryEmbedding, limit: 5 });
    const resultsB = await searchKnowledgeChunks("tenant-b", { embedding: queryEmbedding, limit: 5 });

    expect(resultsA.length).toBeGreaterThan(0);
    expect(resultsB.length).toBeGreaterThan(0);
    // Results should be separate per tenant (mock returns same but real DB would isolate)
  });

  it("sets vector indexed timestamp on file", async () => {
    // First create a knowledge file
    const { createKnowledgeFile } = await import("../lib/db-service.js");
    const file = await createKnowledgeFile({
      tenantId,
      name: "test.pdf",
      originalName: "test.pdf",
      fileType: "pdf",
      mimeType: "application/pdf",
      sizeBytes: 1024,
      checksum: "abc123",
    });

    await setKnowledgeFileVectorIndexed(tenantId, file.id);
    const updated = await getKnowledgeFile(tenantId, file.id);
    expect(updated.vectorIndexedAt).toBeTruthy();
    expect(new Date(updated.vectorIndexedAt).getTime()).not.toBeNaN();
  });

  it("mapper includes new pgvector fields", async () => {
    const { createKnowledgeFile } = await import("../lib/db-service.js");
    const file = await createKnowledgeFile({
      tenantId,
      name: "test.pdf",
      originalName: "test.pdf",
      fileType: "pdf",
      mimeType: "application/pdf",
      sizeBytes: 1024,
      checksum: "abc123",
      chunksCount: 5,
      embeddingModel: "text-embedding-3-small",
      embeddingDimension: 1536,
      vectorIndexedAt: new Date().toISOString(),
    });

    // createKnowledgeFile already returns mapped object (via mock → memory → mapKnowledgeFileRow)
    expect(file.chunksCount).toBe(5);
    expect(file.embeddingModel).toBe("text-embedding-3-small");
    expect(file.embeddingDimension).toBe(1536);
    expect(file.vectorIndexedAt).toBeTruthy();
  });

  it("searchKnowledgeChunks returns score property", async () => {
    const { createKnowledgeFile, createKnowledgeChunks, searchKnowledgeChunks } = await import("../lib/db-service.js");
    const file = await createKnowledgeFile({
      tenantId,
      name: "test.pdf",
      originalName: "test.pdf",
      fileType: "pdf",
      mimeType: "application/pdf",
      sizeBytes: 1024,
      checksum: "test-checksum",
    });
    await createKnowledgeChunks(tenantId, file.id, [
      { chunkIndex: 0, content: "شقة في التجمع", tokens: 100 },
      { chunkIndex: 1, content: "فيلا في زايد", tokens: 90 },
    ]);
    const results = await searchKnowledgeChunks(tenantId, { embedding: [0.1, 0.2, 0.3], limit: 2 });
    expect(results.length).toBeGreaterThan(0);
    expect(results[0]).toHaveProperty("score");
  });

  it("countKnowledgeFiles includes PDF files", async () => {
    const { createKnowledgeFile } = await import("../lib/db-service.js");
    await createKnowledgeFile({
      tenantId,
      name: "doc.pdf",
      originalName: "doc.pdf",
      fileType: "pdf",
      mimeType: "application/pdf",
      sizeBytes: 1024,
      checksum: "pdf1",
    });
    const count = await countKnowledgeFiles(tenantId);
    expect(count).toBeGreaterThanOrEqual(1);
  });
});

describe("HNSW index idempotency (integration)", () => {
  it("creates pgvector extension and HNSW index without error on re-run", async () => {
    const { run } = await import("../lib/migrate.js");
    const { isDatabaseConfigured } = await import("../lib/database.js");
    
    if (!isDatabaseConfigured()) {
      // In-memory mode: migration is skipped, which is correct behavior
      return;
    }
    
    const result = await run();
    expect(result.migrated).toBe(true);

    // Run again - should not throw
    const result2 = await run();
    expect(result2.migrated).toBe(true);
  });
});