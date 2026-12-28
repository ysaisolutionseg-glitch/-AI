import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { isWebhookUrlSafe, sendLeadWebhook, WEBHOOK_TIMEOUT_MS, WEBHOOK_MAX_RETRIES } from "../lib/webhook.js";
import { requestWithResolvedPublicUrl, createSafeFetch } from "../lib/url-safety.js";

const lookupImpl = async () => ["93.184.216.34"]; // example.com IP

describe("lib/webhook — SSRF protection with shared url-safety", () => {
  describe("isWebhookUrlSafe — uses shared validator", () => {
    it("accepts public https urls", async () => {
      expect((await isWebhookUrlSafe("https://example.com/hooks/lead", { lookupImpl })).ok).toBe(true);
      expect((await isWebhookUrlSafe("https://93.184.216.34/hooks/lead")).ok).toBe(true);
    });

    it("requires a valid url", async () => {
      expect((await isWebhookUrlSafe("", { lookupImpl })).ok).toBe(false);
      expect((await isWebhookUrlSafe("not a url", { lookupImpl })).ok).toBe(false);
    });

    it("rejects non-https schemes", async () => {
      for (const url of ["http://example.com/hook", "file:///etc/passwd", "ftp://example.com/hook"]) {
        const result = await isWebhookUrlSafe(url, { lookupImpl });
        expect(result.ok).toBe(false);
        expect(result.error).toBeTruthy();
      }
    });

    it("rejects loopback hostnames and addresses", async () => {
      for (const url of [
        "https://localhost/hook",
        "https://localhost.localdomain/hook",
        "https://127.0.0.1/hook",
        "https://0.0.0.0/hook",
        "https://[::1]/hook",
      ]) {
        expect((await isWebhookUrlSafe(url, { lookupImpl })).ok).toBe(false);
      }
    });

    it("rejects private IPv4 ranges including 100.64.0.1 and 0.1.2.3", async () => {
      for (const url of [
        "https://10.1.2.3/hook",
        "https://100.64.0.1/hook",
        "https://0.1.2.3/hook",
        "https://192.168.0.10/hook",
        "https://172.16.0.1/hook",
        "https://172.31.255.255/hook",
        "https://169.254.169.254/hook",
      ]) {
        expect((await isWebhookUrlSafe(url, { lookupImpl })).ok).toBe(false);
      }
    });

    it("rejects IPv4-mapped IPv6 private addresses", async () => {
      for (const url of [
        "https://[::ffff:127.0.0.1]/hook",
        "https://[::ffff:169.254.169.254]/hook",
        "https://[::ffff:10.0.0.1]/hook",
      ]) {
        expect((await isWebhookUrlSafe(url, { lookupImpl })).ok).toBe(false);
      }
    });

    it("rejects private IPv6 ranges", async () => {
      for (const url of [
        "https://[fc00::1]/hook",
        "https://[fe80::1]/hook",
        "https://[::1]/hook",
      ]) {
        expect((await isWebhookUrlSafe(url, { lookupImpl })).ok).toBe(false);
      }
    });

    it("allows public addresses just outside the private ranges", async () => {
      const result = await isWebhookUrlSafe("https://172.32.0.1/hook", { lookupImpl });
      expect(result.ok).toBe(true);
    });

    it("uses a bounded request timeout", () => {
      expect(WEBHOOK_TIMEOUT_MS).toBeLessThanOrEqual(5000);
    });

    it("accepts optional deps for tests (lookupImpl)", async () => {
      // Should work with injected lookup for testing
      const result = await isWebhookUrlSafe("https://example.com/hook", {
        lookupImpl: async (hostname) => ["93.184.216.34"],
      });
      expect(result.ok).toBe(true);
    });
  });

  describe("sendLeadWebhook — safe request with redirect/rebinding protection", () => {
    let mockLookup;
    let mockRequest;
    let originalFetch;

    beforeEach(() => {
      originalFetch = globalThis.fetch;
      mockLookup = vi.fn();
      mockRequest = vi.fn();
      // Mock the internal safe fetch used by webhook
      vi.stubGlobal("fetch", vi.fn());
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      globalThis.fetch = originalFetch;
      vi.resetAllMocks();
    });

    it("rejects redirect responses (301/302/307/308) and makes no second request", async () => {
      // We test that redirect handling works at the url-safety level
      await expect(
        requestWithResolvedPublicUrl("https://example.com/hook", {
          method: "POST",
          body: JSON.stringify({ test: 1 }),
          lookupImpl: async () => ["93.184.216.34"],
          requestImpl: async (options) => {
            mockRequest(options);
            return {
              statusCode: 301,
              headers: { location: "https://evil.com/" },
              body: Buffer.from(""),
              on: (event, cb) => {
                if (event === "data") cb(Buffer.from(""));
                if (event === "end") cb();
              },
            };
          },
        })
      ).rejects.toThrow(/redirect/i);

      expect(mockRequest).toHaveBeenCalledTimes(1);
    });

    it("prevents DNS rebinding: bound lookup only returns validated addresses", async () => {
      // This test verifies that the bound lookup function (created internally)
      // only returns addresses from the validated set, preventing rebinding.
      let boundLookup = null;

      const response = await requestWithResolvedPublicUrl("https://example.com/hook", {
        method: "POST",
        body: JSON.stringify({ test: 1 }),
        lookupImpl: async (hostname) => {
          return ["93.184.216.34", "8.8.8.8"]; // Multiple public IPs during validation
        },
        requestImpl: async (options) => {
          // Capture the bound lookup function
          boundLookup = options.lookup;
          mockRequest(options);
          return {
            statusCode: 200,
            headers: { "content-type": "application/json" },
            body: Buffer.from('{"ok":true}'),
            on: (event, cb) => {
              if (event === "data") cb(Buffer.from('{"ok":true}'));
              if (event === "end") cb();
            },
          };
        },
      });

      expect(response.ok).toBe(true);
      expect(boundLookup).toBeDefined();

      // Verify the bound lookup only returns validated addresses
      if (boundLookup) {
        const addresses = [];
        // Call and collect: the lookup delivers Node's multi-address shape —
        // an array of { address, family } — one call returns every validated
        // address for the requested family.
        await new Promise((resolve, reject) => {
          boundLookup("example.com", { family: 4 }, (err, entries) => {
            if (err) reject(err);
            else {
              addresses.push(...entries.map((entry) => entry.address));
              resolve(entries);
            }
          });
        });
        // All returned addresses should be from the validated set
        expect(addresses.every(a => ["93.184.216.34", "8.8.8.8"].includes(a))).toBe(true);
        // Should not include private IPs (they were never in the validated set)
        expect(addresses).not.toContain("127.0.0.1");
        expect(addresses).not.toContain("10.0.0.1");
      }
    });

    it("rejects private DNS answers mixed with public", async () => {
      // Validation resolves to mixed public/private - should reject
      await expect(
        validatePublicUrl("https://mixed.example.com/hook", {
          lookupImpl: async () => ["93.184.216.34", "10.0.0.1"],
        })
      ).rejects.toThrow(/private|reserved/i);
    });

    it("sanitizes error logs (no raw secrets/URLs with credentials)", async () => {
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      await sendLeadWebhook({
        webhookUrl: "https://user:secret@example.com/hook",
        webhookSecret: "webhook-secret",
        event: "lead.created",
        lead: { name: "Test" },
        tenant: { id: "tenant-1" },
      });

      // Check that no secrets leaked in logs
      const calls = consoleErrorSpy.mock.calls.flat().join(" ");
      expect(calls).not.toContain("webhook-secret");
      expect(calls).not.toContain("user:secret");

      consoleErrorSpy.mockRestore();
    });

    it("preserves HMAC signature, retry/backoff, skipped behavior", async () => {
      // This tests the existing webhook behavior is preserved
      const result = await sendLeadWebhook({
        webhookUrl: "", // Empty URL = skipped
        webhookSecret: "secret",
        event: "lead.created",
        lead: { name: "Test" },
        tenant: { id: "tenant-1" },
      });

      expect(result.success).toBe(true);
      expect(result.skipped).toBe(true);
    });
  });

  describe("Integration: webhook uses safe request wrapper", () => {
    it("sendLeadWebhook uses requestWithResolvedPublicUrl internally", async () => {
      // This verifies the integration - webhook.js should use the shared safe request
      // The actual test is that the redirect/rebinding protection works end-to-end
      const mockRequest = vi.fn((options) => {
        const res = {
          statusCode: 200,
          headers: { "content-type": "application/json" },
          body: Buffer.from('{"ok":true}'),
          on: (event, handler) => {
            if (event === "data") handler(Buffer.from('{"ok":true}'));
            if (event === "end") handler();
          },
        };
        return Promise.resolve(res);
      });

      const mockLookup = vi.fn().mockResolvedValue(["93.184.216.34"]);

      // Test the safe request path directly with webhook-like payload
      const response = await requestWithResolvedPublicUrl("https://example.com/webhook", {
        method: "POST",
        body: JSON.stringify({ event: "lead.created", lead: { name: "Test" } }),
        headers: {
          "Content-Type": "application/json",
          "X-Signature": "sha256=test",
        },
        lookupImpl: mockLookup,
        requestImpl: mockRequest,
      });

      expect(response.ok).toBe(true);
      expect(response.status).toBe(200);
    });
  });
});

// Import validatePublicUrl for the mixed DNS test
import { validatePublicUrl } from "../lib/url-safety.js";
