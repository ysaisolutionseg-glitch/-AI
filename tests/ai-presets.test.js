import { describe, it, expect } from "vitest";
import {
  PROVIDER_PRESETS,
  getPreset,
  normalizeBaseUrl,
  buildProviderUrl,
  defaultPurposeForModel,
  STRONG_MODEL_HINTS,
  FAST_MODEL_HINTS,
} from "../lib/ai/presets.js";

describe("provider presets", () => {
  describe("PROVIDER_PRESETS map", () => {
    it("contains exactly the five presets in order", () => {
      expect(Object.keys(PROVIDER_PRESETS)).toEqual(["nvidia", "deepseek", "google", "openai", "custom"]);
    });

    it("pins each preset's baseUrl and apiPrefix", () => {
      expect(PROVIDER_PRESETS.nvidia).toMatchObject({
        baseUrl: "https://integrate.api.nvidia.com",
        apiPrefix: "/v1",
      });
      expect(PROVIDER_PRESETS.deepseek).toMatchObject({
        baseUrl: "https://api.deepseek.com",
        apiPrefix: "/v1",
      });
      expect(PROVIDER_PRESETS.google).toMatchObject({
        baseUrl: "https://generativelanguage.googleapis.com",
        apiPrefix: "/v1beta/openai",
      });
      expect(PROVIDER_PRESETS.openai).toMatchObject({
        baseUrl: "https://api.openai.com",
        apiPrefix: "/v1",
      });
      expect(PROVIDER_PRESETS.custom).toMatchObject({
        baseUrl: "",
        apiPrefix: "/v1",
      });
    });

    it("every preset carries the shared defaults", () => {
      for (const preset of Object.values(PROVIDER_PRESETS)) {
        expect(preset.defaults).toEqual({
          rateLimitRpm: 60,
          rateLimitTpm: 100000,
          monthlyBudgetUsd: 0,
        });
      }
    });

    it("presets do not share the same defaults object reference", () => {
      const presets = Object.values(PROVIDER_PRESETS);
      for (let i = 0; i < presets.length; i++) {
        for (let j = i + 1; j < presets.length; j++) {
          expect(presets[i].defaults).not.toBe(presets[j].defaults);
        }
      }
    });
  });

  describe("getPreset", () => {
    it("returns the preset for a known id", () => {
      expect(getPreset("nvidia")).toBe(PROVIDER_PRESETS.nvidia);
      expect(getPreset("google")).toBe(PROVIDER_PRESETS.google);
    });

    it("falls back to custom for unknown, empty, or missing ids", () => {
      expect(getPreset("nope")).toBe(PROVIDER_PRESETS.custom);
      expect(getPreset("")).toBe(PROVIDER_PRESETS.custom);
      expect(getPreset(undefined)).toBe(PROVIDER_PRESETS.custom);
      expect(getPreset(null)).toBe(PROVIDER_PRESETS.custom);
    });

    it("does not resolve prototype properties to presets", () => {
      expect(getPreset("constructor")).toBe(PROVIDER_PRESETS.custom);
      expect(getPreset("toString")).toBe(PROVIDER_PRESETS.custom);
    });
  });

  describe("normalizeBaseUrl", () => {
    it("strips a trailing /v1 segment (with trailing slash)", () => {
      expect(normalizeBaseUrl("https://x.com/v1/", "nvidia")).toBe("https://x.com");
    });

    it("strips a trailing /v1 segment", () => {
      expect(normalizeBaseUrl("https://x.com/v1", "nvidia")).toBe("https://x.com");
      expect(normalizeBaseUrl("https://x.com/V1", "openai")).toBe("https://x.com");
    });

    it("strips Google's /v1beta/openai prefix", () => {
      expect(normalizeBaseUrl("https://generativelanguage.googleapis.com/v1beta/openai", "google")).toBe(
        "https://generativelanguage.googleapis.com",
      );
      expect(normalizeBaseUrl("https://generativelanguage.googleapis.com/v1beta/openai/", "google")).toBe(
        "https://generativelanguage.googleapis.com",
      );
    });

    it("strips trailing slashes and surrounding whitespace", () => {
      expect(normalizeBaseUrl("  https://x.com///  ", "custom")).toBe("https://x.com");
      expect(normalizeBaseUrl("https://x.com/", "custom")).toBe("https://x.com");
    });

    it("returns empty string for empty input", () => {
      expect(normalizeBaseUrl("", "custom")).toBe("");
      expect(normalizeBaseUrl("   ", "custom")).toBe("");
      expect(normalizeBaseUrl(undefined, "custom")).toBe("");
      expect(normalizeBaseUrl(null)).toBe("");
    });

    it("defaults to the custom preset (only /v1 convention)", () => {
      expect(normalizeBaseUrl("https://x.com/v1")).toBe("https://x.com");
      // Non-google presets do not strip /v1beta/openai
      expect(normalizeBaseUrl("https://x.com/v1beta/openai", "custom")).toBe("https://x.com/v1beta/openai");
    });
  });

  describe("buildProviderUrl", () => {
    it("builds /v1 URLs for nvidia", () => {
      expect(buildProviderUrl({ baseUrl: "https://x.com", preset: "nvidia" }, "/chat/completions")).toBe(
        "https://x.com/v1/chat/completions",
      );
      expect(buildProviderUrl({ baseUrl: "https://x.com", preset: "nvidia" }, "/models")).toBe(
        "https://x.com/v1/models",
      );
    });

    it("builds /v1beta/openai URLs for google", () => {
      expect(
        buildProviderUrl({ baseUrl: "https://generativelanguage.googleapis.com", preset: "google" }, "/chat/completions"),
      ).toBe("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
    });

    it("defaults to the custom preset (/v1)", () => {
      expect(buildProviderUrl({ baseUrl: "https://x.com" }, "/chat/completions")).toBe(
        "https://x.com/v1/chat/completions",
      );
    });

    it("normalizes a /v1-inclusive base URL before appending the prefix", () => {
      expect(buildProviderUrl({ baseUrl: "https://x.com/v1", preset: "openai" }, "/models")).toBe(
        "https://x.com/v1/models",
      );
      expect(
        buildProviderUrl({ baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", preset: "google" }, "/models"),
      ).toBe("https://generativelanguage.googleapis.com/v1beta/openai/models");
    });
  });

  describe("defaultPurposeForModel", () => {
    it("pins small/fast models to chat-fast", () => {
      expect(defaultPurposeForModel("meta/llama-3.1-8b-instruct")).toBe("chat-fast");
    });

    it("pins deepseek-r1 to chat-strong", () => {
      expect(defaultPurposeForModel("deepseek-ai/deepseek-r1")).toBe("chat-strong");
    });

    it("pins parameter-size tokens >= ~60B to chat-strong", () => {
      expect(defaultPurposeForModel("qwen/qwen3-235b-a22b")).toBe("chat-strong");
      expect(defaultPurposeForModel("meta-llama/Llama-3.3-70B-Instruct")).toBe("chat-strong");
      expect(defaultPurposeForModel("deepseek-ai/DeepSeek-V3")).toBe("chat-strong");
    });

    it("pins flagship names to chat-strong", () => {
      expect(defaultPurposeForModel("openai/gpt-5")).toBe("chat-strong");
      expect(defaultPurposeForModel("openai/o3")).toBe("chat-strong");
      expect(defaultPurposeForModel("claude-3-5-opus")).toBe("chat-strong");
    });

    it("unknown models default to chat-fast", () => {
      expect(defaultPurposeForModel("some-unknown-model")).toBe("chat-fast");
      expect(defaultPurposeForModel("")).toBe("chat-fast");
      expect(defaultPurposeForModel(undefined)).toBe("chat-fast");
    });

    it("accepts a preset id argument (heuristic is preset-agnostic today)", () => {
      expect(defaultPurposeForModel("qwen/qwen3-235b-a22b", "nvidia")).toBe("chat-strong");
      expect(defaultPurposeForModel("meta/llama-3.1-8b-instruct", "custom")).toBe("chat-fast");
    });

    it("pins fast hints over strong hints when both match (gpt-4o-mini)", () => {
      // "gpt-4o-mini" matches the strong hint "gpt-4" AND the fast hint
      // "mini": the fast verdict must win — a mini model is not chat-strong.
      expect(defaultPurposeForModel("gpt-4o-mini", "openai")).toBe("chat-fast");
      // The non-mini sibling keeps the strong verdict.
      expect(defaultPurposeForModel("gpt-4o", "openai")).toBe("chat-strong");
    });

    it("pins fast-family models to chat-fast regardless of preset", () => {
      expect(defaultPurposeForModel("gemini-2.0-flash", "google")).toBe("chat-fast");
      expect(defaultPurposeForModel("claude-3-5-haiku", "custom")).toBe("chat-fast");
      expect(defaultPurposeForModel("mistral-small", "custom")).toBe("chat-fast");
    });
  });

  describe("STRONG_MODEL_HINTS", () => {
    it("is exported and pins the hint list", () => {
      expect(Array.isArray(STRONG_MODEL_HINTS)).toBe(true);
      for (const hint of [
        "70b", "72b", "90b", "235b", "253b", "340b", "405b", "550b", "671b",
        "deepseek-r1", "deepseek-chat", "deepseek-v3", "gpt-4", "gpt-5", "o1", "o3", "ultra", "opus", "reasoning",
      ]) {
        expect(STRONG_MODEL_HINTS).toContain(hint);
      }
    });
  });

  describe("FAST_MODEL_HINTS", () => {
    it("is exported and pins the fast hint list", () => {
      expect(Array.isArray(FAST_MODEL_HINTS)).toBe(true);
      for (const hint of ["mini", "nano", "flash", "lite", "small", "instant", "haiku", "8b", "7b", "6b", "4b", "3b", "1b"]) {
        expect(FAST_MODEL_HINTS).toContain(hint);
      }
    });
  });
});