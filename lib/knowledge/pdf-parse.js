// PDF validation, parsing, and chunking for knowledge base.
// Uses pdf-parse for text extraction (no OCR, no images).
// Chunks text into overlapping token windows for embedding.

import pdfParse from "pdf-parse";
import { encode, decode } from "gpt-tokenizer";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const ALLOWED_EXTENSIONS = [".pdf"];

const PDF_MAGIC = Buffer.from("%PDF-");

/**
 * Sanitize filename for safe display (no path traversal).
 * @param {string} name
 * @returns {string}
 */
export function sanitizeFilename(name) {
  if (!name) return "file.pdf";
  // Remove directory components, keep only basename
  const basename = name.split(/[\\/]/).pop() || "file.pdf";
  // Remove any non-printable characters
  return basename.replace(/[^\x20-\x7E\u0600-\u06FF]/g, "_").slice(0, 255);
}

/**
 * Validate PDF upload: extension, MIME type, magic bytes, size.
 * @param {Object} params
 * @param {Buffer} params.buffer
 * @param {string} params.filename
 * @param {string} params.mimetype
 * @returns {{ok: boolean, error?: {code: string, message: string}}}
 */
export function validateUpload({ buffer, filename, mimetype }) {
  // Size check
  if (!buffer || buffer.length === 0) {
    return { ok: false, error: { code: "EMPTY_FILE", message: "File is empty" } };
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    return { ok: false, error: { code: "TOO_LARGE", message: `File exceeds ${MAX_UPLOAD_BYTES / 1024 / 1024} MB limit` } };
  }

  // Extension check
  const ext = (filename || "").toLowerCase().split(".").pop();
  if (!ext || !ALLOWED_EXTENSIONS.includes("." + ext)) {
    return { ok: false, error: { code: "UNSUPPORTED_TYPE", message: "Only .pdf files are allowed" } };
  }

  // MIME type check
  if (mimetype && mimetype !== "application/pdf") {
    return { ok: false, error: { code: "INVALID_MIME", message: "Invalid MIME type for PDF" } };
  }

  // Magic bytes check (%PDF-)
  if (buffer.length < 5 || !buffer.subarray(0, 5).equals(PDF_MAGIC)) {
    return { ok: false, error: { code: "INVALID_CONTENT", message: "File is not a valid PDF (magic bytes mismatch)" } };
  }

  return { ok: true };
}

/**
 * Extract text from PDF page by page.
 * @param {Object} params
 * @param {Buffer} params.buffer
 * @param {number} [params.maxPages=200]
 * @returns {Promise<{pages: Array<{pageNumber: number, text: string}>, totalPages: number, truncated: boolean}>}
 */
export async function extractPdfText({ buffer, maxPages = 200 }) {
  let data;
  try {
    data = await pdfParse(buffer, {
      max: maxPages,
      // Disable worker threads for serverless compatibility
      // pdf-parse uses a worker by default in some versions
    });
  } catch (error) {
    // Invalid PDF structure - return empty pages gracefully
    return { pages: [], totalPages: 0, truncated: false };
  }

  const pages = [];
  let totalText = "";

  // pdf-parse returns text and numpages
  // For page-by-page, we need to handle the case where it returns combined text
  // pdf-parse v1.1.1 returns combined text in data.text
  // We'll split by form feed or estimate pages
  const fullText = data.text || "";
  totalText = fullText;

  if (fullText.trim().length === 0) {
    return { pages: [], totalPages: data.numpages || 0, truncated: false };
  }

  // Try to split by form feed (common page delimiter in PDF text extraction)
  const pageTexts = fullText.split(/\f/);

  // If only one "page" but multiple numpages, split by estimated chars per page
  if (pageTexts.length === 1 && data.numpages > 1) {
    const avgPerPage = Math.ceil(fullText.length / data.numpages);
    for (let i = 0; i < data.numpages; i++) {
      const start = i * avgPerPage;
      const end = Math.min(start + avgPerPage, fullText.length);
      pages.push({
        pageNumber: i + 1,
        text: fullText.slice(start, end).trim(),
      });
    }
  } else {
    pageTexts.forEach((text, i) => {
      if (i >= maxPages) return;
      const trimmed = text.trim();
      if (trimmed.length > 0) {
        pages.push({ pageNumber: i + 1, text: trimmed });
      }
    });
  }

  return {
    pages,
    totalPages: data.numpages || pages.length,
    truncated: pages.length < (data.numpages || pages.length),
  };
}

/**
 * Count tokens in text using GPT tokenizer (with fallback heuristic).
 * @param {string} text
 * @returns {number}
 */
export function countTokens(text) {
  if (!text || text.trim().length === 0) return 0;
  try {
    const tokens = encode(text);
    return tokens.length;
  } catch {
    // Fallback: rough estimate ~1.3 tokens per word for Arabic/English mix
    const words = text.trim().split(/\s+/).filter(Boolean).length;
    return Math.ceil(words * 1.3);
  }
}

/**
 * Split text into overlapping chunks of ~chunkSize tokens.
 * @param {Object} params
 * @param {string} params.text
 * @param {number} [params.chunkSize=800]
 * @param {number} [params.overlap=100]
 * @returns {string[]}
 */
export function chunkText({ text, chunkSize = 800, overlap = 100 }) {
  if (!text || text.trim().length === 0) return [];

  let tokens;
  try {
    tokens = encode(text);
  } catch {
    // Fallback: split by sentences/paragraphs
    return simpleChunk(text, chunkSize, overlap);
  }

  if (tokens.length <= chunkSize) {
    return [text];
  }

  const chunks = [];
  let start = 0;

  while (start < tokens.length) {
    const end = Math.min(start + chunkSize, tokens.length);
    const chunkTokens = tokens.slice(start, end);
    let chunkTextStr;
    try {
      chunkTextStr = decode(chunkTokens);
    } catch {
      chunkTextStr = chunkTokens.join(" ");
    }
    chunks.push(chunkTextStr.trim());

    if (end >= tokens.length) break;
    start = end - overlap;
    if (start < 0) start = 0;
  }

  return chunks.filter((c) => c.trim().length > 0);
}

/**
 * Simple character-based chunking fallback.
 * @param {string} text
 * @param {number} chunkSize
 * @param {number} overlap
 * @returns {string[]}
 */
function simpleChunk(text, chunkSize, overlap) {
  const chars = text.length;
  const charChunkSize = chunkSize * 4; // rough char estimate
  const charOverlap = overlap * 4;

  const chunks = [];
  let start = 0;

  while (start < chars) {
    const end = Math.min(start + charChunkSize, chars);
    let chunk = text.slice(start, end);

    // Try to break at sentence boundary
    if (end < chars) {
      const lastPeriod = chunk.lastIndexOf(".");
      const lastArabicPeriod = chunk.lastIndexOf(".");
      const breakPoint = Math.max(lastPeriod, lastArabicPeriod);
      if (breakPoint > charChunkSize * 0.5) {
        chunk = chunk.slice(0, breakPoint + 1);
      }
    }

    chunks.push(chunk.trim());
    if (end >= chars) break;
    start = end - charOverlap;
    if (start < 0) start = 0;
  }

  return chunks.filter((c) => c.trim().length > 0);
}

/**
 * Build PDF chunks with metadata from extracted pages.
 * @param {Object} params
 * @param {Array<{pageNumber: number, text: string}>} params.pages
 * @param {string} params.fileId
 * @param {string} params.tenantId
 * @returns {{chunks: Array<{chunkIndex: number, content: string, tokens: number, pageNumber: number}>, errors: Array<string>}}
 */
export function buildPdfChunks({ pages, fileId, tenantId }) {
  const chunks = [];
  const errors = [];
  let chunkIndex = 0;

  for (const page of pages) {
    if (!page.text || page.text.trim().length === 0) {
      errors.push(`Page ${page.pageNumber}: empty text, skipped`);
      continue;
    }

    const pageChunks = chunkText({ text: page.text, chunkSize: 800, overlap: 100 });

    for (const content of pageChunks) {
      if (content.trim().length < 20) {
        errors.push(`Chunk ${chunkIndex} (page ${page.pageNumber}): too short, skipped`);
        continue;
      }
      const tokens = countTokens(content);
      chunks.push({
        chunkIndex,
        content: content.trim(),
        tokens,
        pageNumber: page.pageNumber,
      });
      chunkIndex++;
    }
  }

  if (chunks.length === 0) {
    errors.push("No valid chunks extracted from PDF");
  }

  return { chunks, errors };
}

/**
 * Compute SHA-256 checksum of buffer.
 * @param {Buffer} buffer
 * @returns {string}
 */
export function computeChecksum(buffer) {
  const crypto = require("node:crypto");
  return crypto.createHash("sha256").update(buffer).digest("hex");
}