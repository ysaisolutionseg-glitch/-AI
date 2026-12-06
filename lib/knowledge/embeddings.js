// Embeddings via Neon AI Gateway.
// Provides a unified interface for generating embeddings from text.

import { config } from "../config.js";

const DEFAULT_EMBEDDING_MODEL = "text-embedding-3-small";
const DEFAULT_DIMENSION = 1536;
const DEFAULT_BASE_URL = "https://ai-gateway.neon.tech/v1";
const MAX_BATCH_SIZE = 100; // Respect gateway limits

/**
 * Get embedding configuration from environment.
 * @returns {{model: string, dimension: number, baseUrl: string}}
 */
export function getEmbeddingConfig() {
  return {
    model: process.env.EMBEDDING_MODEL || DEFAULT_EMBEDDING_MODEL,
    dimension: Number(process.env.EMBEDDING_DIMENSION) || DEFAULT_DIMENSION,
    baseUrl: process.env.NEON_AI_GATEWAY_URL || DEFAULT_BASE_URL,
  };
}

/**
 * Generate embeddings for an array of texts via Neon AI Gateway.
 * Batches requests to respect gateway limits.
 *
 * @param {Object} params
 * @param {string[]} params.texts - Array of texts to embed
 * @param {string} [params.model] - Override model (default from config)
 * @returns {Promise<{embeddings: number[][], model: string, dimension: number, usage: {promptTokens: number, totalTokens: number}}>}
 */
export async function embedTexts({ texts, model }) {
  const cfg = getEmbeddingConfig();
  const embeddingModel = model || cfg.model;
  const baseUrl = cfg.baseUrl;
  const dimension = cfg.dimension;

  if (!texts || texts.length === 0) {
    return { embeddings: [], model: embeddingModel, dimension, usage: { promptTokens: 0, totalTokens: 0 } };
  }

  // Get API key - try NEON_API_KEY first, then fall back to DATABASE_URL OIDC
  const apiKey = process.env.NEON_API_KEY;
  if (!apiKey) {
    throw new Error("NEON_API_KEY not configured. Set NEON_API_KEY for embedding generation.");
  }

  const allEmbeddings = [];
  let totalPromptTokens = 0;

  // Process in batches
  for (let i = 0; i < texts.length; i += MAX_BATCH_SIZE) {
    const batch = texts.slice(i, i + MAX_BATCH_SIZE);

    const response = await fetch(`${baseUrl}/embeddings`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: embeddingModel,
        input: batch,
      }),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const error = new Error(`Neon AI Gateway embedding failed: ${response.status} ${response.statusText}`);
      error.code = "EMBEDDING_FAILED";
      error.status = response.status;
      error.details = errorData;
      throw error;
    }

    const data = await response.json();

    if (!data.data || !Array.isArray(data.data)) {
      throw new Error("Invalid response from Neon AI Gateway: missing data array");
    }

    // Sort by index to maintain order (API should return in order but be safe)
    const sortedData = [...data.data].sort((a, b) => (a.index || 0) - (b.index || 0));
    const batchEmbeddings = sortedData.map((item) => item.embedding);

    // Validate dimensions
    for (const emb of batchEmbeddings) {
      if (!Array.isArray(emb) || emb.length !== dimension) {
        throw new Error(`Embedding dimension mismatch: expected ${dimension}, got ${emb?.length}`);
      }
    }

    allEmbeddings.push(...batchEmbeddings);

    // Track usage
    if (data.usage) {
      totalPromptTokens += data.usage.prompt_tokens || 0;
    }
  }

  return {
    embeddings: allEmbeddings,
    model: embeddingModel,
    dimension,
    usage: {
      promptTokens: totalPromptTokens,
      totalTokens: totalPromptTokens, // Embeddings only have prompt tokens
    },
  };
}

/**
 * Generate embedding for a single text (convenience wrapper).
 * @param {string} text
 * @param {string} [model]
 * @returns {Promise<number[]>}
 */
export async function embedText(text, model) {
  const result = await embedTexts({ texts: [text], model });
  return result.embeddings[0] || [];
}