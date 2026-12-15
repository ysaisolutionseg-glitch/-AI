import { describe, it, expect, vi, afterEach } from "vitest";

// Mock the safe request for testing retries
const mockSafeRequest = vi.hoisted(() => vi.fn());

// Mock validatePublicUrl to do actual validation for SSRF tests
const validatePublicUrlMock = vi.hoisted(() => ({
  validatePublicUrl: vi.fn(async (url) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:") {
        throw new Error("URL must use HTTPS");
      }
      const hostname = parsed.hostname.toLowerCase();
      // Block private IPs and hostnames
      const blockedHostnames = ["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0"];
      if (blockedHostnames.includes(hostname)) {
        throw new Error("Hostname is blocked");
      }
      // Check for private IP ranges
      const privateRanges = [
        /^10\./, /^192\.168\./, /^172\.(1[6-9]|2[0-9]|3[0-1])\./, /^169\.254\./,
        /^127\./, /^100\.6[4-9]\./, /^100\.[7-9][0-9]\./, /^100\.1[0-9][0-9]\./, /^100\.1[0-9][0-9]\./,
        /^::1$/, /^fc/, /^fd/, /^fe80/, /^::ffff:127\./, /^::ffff:10\./, /^::ffff:192\.168\./
      ];
      if (privateRanges.some(r => r.test(hostname))) {
        throw new Error("Private IP blocked");
      }
      return { ok: true };
    } catch (e) {
      throw new Error(e.message || "Invalid URL");
    }
  }),
}));

vi.mock("../lib/url-safety.js", () => ({
  requestWithResolvedPublicUrl: mockSafeRequest,
  validatePublicUrl: validatePublicUrlMock.validatePublicUrl,
  redactUrlForLog: (url) => {
    try {
      const parsed = new URL(url);
      return `${parsed.origin}${parsed.pathname}`;
    } catch {
      return "[redacted-url]";
    }
  },
}));

import { sendLeadWebhook, WEBHOOK_TIMEOUT_MS, WEBHOOK_MAX_RETRIES, isWebhookUrlSafe } from "../lib/webhook.js";

afterEach(() => {
  vi.unstubAllGlobals();
  mockSafeRequest.mockReset();
  validatePublicUrlMock.validatePublicUrl.mockReset();
});

describe("lib/webhook — lead notifications", () => {
  it("skips sending when no webhook url is configured", async () => {
    const result = await sendLeadWebhook({ webhookUrl: "", webhookSecret: "", event: "lead.created", lead: {}, tenant: {} });
    expect(result.success).toBe(true);
    expect(result.skipped).toBe(true);
  });

  it("refuses non-https webhook urls before connecting", async () => {
    const result = await sendLeadWebhook({
      webhookUrl: "http://127.0.0.1:9/webhook",
      webhookSecret: "secret",
      event: "lead.created",
      lead: { name: "Ahmed" },
      tenant: { id: "demo" },
    });
    expect(result.success).toBe(false);
    expect(result.error).toBeTruthy();
  });

  it("uses a 5 second timeout and three attempts", () => {
    expect(WEBHOOK_TIMEOUT_MS).toBe(5000);
    expect(WEBHOOK_MAX_RETRIES).toBe(3);
  });

  it("retries failed webhook sends up to the max retries", async () => {
    mockSafeRequest.mockRejectedValue(new Error("network down"));

    const result = await sendLeadWebhook({
      webhookUrl: "https://93.184.216.34/webhook",
      webhookSecret: "secret",
      event: "lead.created",
      lead: { name: "Ahmed" },
      tenant: { id: "demo" },
      retryDelayMs: 1,
    });

    expect(result.success).toBe(false);
    expect(mockSafeRequest).toHaveBeenCalledTimes(WEBHOOK_MAX_RETRIES);
  });

  it("rejects private and loopback targets", async () => {
    expect((await isWebhookUrlSafe("https://localhost/hook")).ok).toBe(false);
    expect((await isWebhookUrlSafe("https://127.0.0.1/hook")).ok).toBe(false);
    expect((await isWebhookUrlSafe("https://192.168.1.5/hook")).ok).toBe(false);
    expect((await isWebhookUrlSafe("https://10.0.0.1/hook")).ok).toBe(false);
    expect((await isWebhookUrlSafe("https://172.20.0.1/hook")).ok).toBe(false);
  });
});
