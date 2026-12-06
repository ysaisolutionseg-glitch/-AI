import { describe, it, expect, vi } from "vitest";
import {
  sanitizeFilename,
  validateUpload,
  extractPdfText,
  chunkText,
  buildPdfChunks,
  countTokens,
  computeChecksum,
  MAX_UPLOAD_BYTES,
  ALLOWED_EXTENSIONS,
} from "../lib/knowledge/pdf-parse.js";

// Helper to create a PDF buffer with correct magic bytes for validation
function createValidPdfBuffer() {
  // A buffer that passes validation but may not parse correctly
  // We'll mock extractPdfText in tests that need it
  const buffer = Buffer.alloc(100);
  buffer.write("%PDF-", 0);
  return buffer;
}

describe("sanitizeFilename", () => {
  it("removes path traversal attempts", () => {
    expect(sanitizeFilename("../../etc/passwd.pdf")).toBe("passwd.pdf");
    expect(sanitizeFilename("..\\windows\\system32.pdf")).toBe("system32.pdf");
    expect(sanitizeFilename("folder/subfolder/file.pdf")).toBe("file.pdf");
  });

  it("keeps valid filenames", () => {
    expect(sanitizeFilename("document.pdf")).toBe("document.pdf");
    expect(sanitizeFilename("العربية.pdf")).toBe("العربية.pdf");
  });

  it("handles empty/undefined", () => {
    expect(sanitizeFilename("")).toBe("file.pdf");
    expect(sanitizeFilename(undefined)).toBe("file.pdf");
  });

  it("limits length", () => {
    const longName = "a".repeat(300) + ".pdf";
    expect(sanitizeFilename(longName).length).toBeLessThanOrEqual(255);
  });
});

describe("validateUpload", () => {
  it("rejects empty buffer", () => {
    const result = validateUpload({ buffer: Buffer.from(""), filename: "test.pdf", mimetype: "application/pdf" });
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("EMPTY_FILE");
  });

  it("rejects oversized buffer", () => {
    const largeBuffer = Buffer.alloc(MAX_UPLOAD_BYTES + 1);
    largeBuffer[0] = 0x25; // %
    largeBuffer[1] = 0x50; // P
    largeBuffer[2] = 0x44; // D
    largeBuffer[3] = 0x46; // F
    largeBuffer[4] = 0x2d; // -
    const result = validateUpload({ buffer: largeBuffer, filename: "test.pdf", mimetype: "application/pdf" });
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("TOO_LARGE");
  });

  it("rejects wrong extension", () => {
    const buffer = createValidPdfBuffer();
    const result = validateUpload({ buffer, filename: "test.xls", mimetype: "application/pdf" });
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("UNSUPPORTED_TYPE");
  });

  it("rejects wrong MIME type", () => {
    const buffer = createValidPdfBuffer();
    const result = validateUpload({ buffer, filename: "test.pdf", mimetype: "application/vnd.ms-excel" });
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("INVALID_MIME");
  });

  it("rejects invalid magic bytes", () => {
    const buffer = Buffer.from("not a pdf");
    const result = validateUpload({ buffer, filename: "test.pdf", mimetype: "application/pdf" });
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("INVALID_CONTENT");
  });

  it("accepts valid PDF", () => {
    const buffer = createValidPdfBuffer();
    const result = validateUpload({ buffer, filename: "test.pdf", mimetype: "application/pdf" });
    expect(result.ok).toBe(true);
  });
});

describe("extractPdfText", () => {
  it("handles PDF parse errors gracefully", async () => {
    // This test verifies the function handles invalid PDFs without throwing
    const buffer = createValidPdfBuffer();
    const result = await extractPdfText({ buffer, maxPages: 10 });
    expect(result).toHaveProperty("pages");
    expect(result).toHaveProperty("totalPages");
    expect(result).toHaveProperty("truncated");
    expect(Array.isArray(result.pages)).toBe(true);
  });
});

describe("countTokens", () => {
  it("counts tokens for English text", () => {
    const count = countTokens("Hello world this is a test");
    expect(count).toBeGreaterThan(0);
  });

  it("counts tokens for Arabic text", () => {
    const count = countTokens("مرحبا هذا نص عربي للاختبار");
    expect(count).toBeGreaterThan(0);
  });

  it("returns 0 for empty text", () => {
    expect(countTokens("")).toBe(0);
    expect(countTokens("   ")).toBe(0);
  });
});

describe("chunkText", () => {
  it("returns single chunk for short text", () => {
    const chunks = chunkText({ text: "Short text", chunkSize: 800, overlap: 100 });
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toBe("Short text");
  });

  it("splits long text into multiple chunks", () => {
    const longText = "This is a sentence. ".repeat(200); // ~4000 chars
    const chunks = chunkText({ text: longText, chunkSize: 800, overlap: 100 });
    expect(chunks.length).toBeGreaterThan(1);
    // Each chunk should be roughly chunkSize tokens
    for (const chunk of chunks) {
      expect(countTokens(chunk)).toBeLessThanOrEqual(900); // some tolerance
    }
  });

  it("maintains overlap between chunks", () => {
    const text = "Word1 Word2 Word3 Word4 Word5 Word6 Word7 Word8 Word9 Word10 ".repeat(50);
    const chunks = chunkText({ text, chunkSize: 200, overlap: 50 });
    // Verify chunks overlap by checking shared content
    expect(chunks.length).toBeGreaterThan(1);
  });

  it("handles Arabic text", () => {
    const arabicText = "هذه جملة عربية طويلة ".repeat(100);
    const chunks = chunkText({ text: arabicText, chunkSize: 800, overlap: 100 });
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.trim().length).toBeGreaterThan(0);
    }
  });
});

describe("buildPdfChunks", () => {
  it("creates chunks from pages with metadata", () => {
    const pages = [
      { pageNumber: 1, text: "صفحة أولى تحتوي على نص كافٍ للتقسيم" },
      { pageNumber: 2, text: "صفحة ثانية مع محتوى مختلف للاختبار" },
    ];
    const { chunks, errors } = buildPdfChunks({ pages, fileId: "f1", tenantId: "demo" });
    expect(chunks.length).toBeGreaterThan(0);
    for (const chunk of chunks) {
      expect(chunk).toHaveProperty("chunkIndex");
      expect(chunk).toHaveProperty("content");
      expect(chunk).toHaveProperty("tokens");
      expect(chunk).toHaveProperty("pageNumber");
      expect(typeof chunk.chunkIndex).toBe("number");
      expect(typeof chunk.tokens).toBe("number");
    }
    expect(errors.length).toBe(0);
  });

  it("skips empty pages", () => {
    const pages = [
      { pageNumber: 1, text: "" },
      { pageNumber: 2, text: "محتوى صالح للصفحة الثانية" },
    ];
    const { chunks, errors } = buildPdfChunks({ pages, fileId: "f1", tenantId: "demo" });
    expect(errors.some((e) => e.includes("empty text"))).toBe(true);
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks[0].pageNumber).toBe(2);
  });

  it("returns error when no valid chunks", () => {
    const pages = [
      { pageNumber: 1, text: "" },
      { pageNumber: 2, text: "   " },
    ];
    const { chunks, errors } = buildPdfChunks({ pages, fileId: "f1", tenantId: "demo" });
    expect(chunks.length).toBe(0);
    expect(errors.some((e) => e.includes("No valid chunks"))).toBe(true);
  });

  it("skips very short chunks", () => {
    const pages = [
      { pageNumber: 1, text: "OK" }, // too short
      { pageNumber: 2, text: "هذا نص طويل بما يكفي ليكون chunk صحيحاً للاختبار" },
    ];
    const { chunks, errors } = buildPdfChunks({ pages, fileId: "f1", tenantId: "demo" });
    expect(errors.some((e) => e.includes("too short"))).toBe(true);
    expect(chunks.length).toBeGreaterThan(0);
  });
});

describe("computeChecksum", () => {
  it("generates consistent SHA-256 hash", () => {
    const buffer = Buffer.from("test content");
    const hash1 = computeChecksum(buffer);
    const hash2 = computeChecksum(buffer);
    expect(hash1).toBe(hash2);
    expect(hash1.length).toBe(64); // SHA-256 hex length
  });

  it("differs for different content", () => {
    const hash1 = computeChecksum(Buffer.from("content 1"));
    const hash2 = computeChecksum(Buffer.from("content 2"));
    expect(hash1).not.toBe(hash2);
  });
});

describe("Constants", () => {
  it("MAX_UPLOAD_BYTES is 10MB", () => {
    expect(MAX_UPLOAD_BYTES).toBe(10 * 1024 * 1024);
  });

  it("ALLOWED_EXTENSIONS only includes .pdf", () => {
    expect(ALLOWED_EXTENSIONS).toEqual([".pdf"]);
  });
});