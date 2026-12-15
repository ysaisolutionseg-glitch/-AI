import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

describe("lib/webhook — URL redaction in error logs", () => {
  let tempDir;
  let originalDataDir;

  beforeEach(async () => {
    // Create a fresh temp directory for DATA_DIR
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "webhook-redaction-test-"));
    // Set DATA_DIR before importing webhook module
    process.env.DATA_DIR = tempDir;
    // Reset modules to pick up new DATA_DIR
    vi.resetModules();
  });

  afterEach(() => {
    // Cleanup temp directory
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
    delete process.env.DATA_DIR;
    vi.resetModules();
  });

  it("redacts credentials, query params, and hash from webhook error log", async () => {
    // Import webhook after setting DATA_DIR
    const { sendLeadWebhook } = await import("../lib/webhook.js");

    // Call with URL containing credentials, query params, and hash
    const testUrl = "https://user:secret@example.com/hook?token=abc&foo=bar#section";
    const result = await sendLeadWebhook({
      webhookUrl: testUrl,
      webhookSecret: "webhook-secret",
      event: "lead.created",
      lead: { name: "Test" },
      tenant: { id: "tenant-1" },
      retryDelayMs: 1,
    });

    // The webhook URL is invalid (will fail SSRF check on example.com)
    // but we should still test the redaction logic
    // Actually example.com might resolve - let's use a URL that fails validation
    // The important thing is the error log should have redacted URL

    // Read the error log file
    const errorFile = path.join(tempDir, "webhook-errors.json");
    expect(fs.existsSync(errorFile)).toBe(true);

    const content = fs.readFileSync(errorFile, "utf8");
    const errors = JSON.parse(content);

    // Should have at least one error entry
    expect(errors.length).toBeGreaterThan(0);

    // Find the entry for our test URL
    const entry = errors.find((e) => e.url && e.url.includes("example.com"));
    expect(entry).toBeDefined();

    // Verify redaction: no credentials, no query, no hash
    expect(entry.url).not.toContain("user");
    expect(entry.url).not.toContain("secret");
    expect(entry.url).not.toContain("token");
    expect(entry.url).not.toContain("abc");
    expect(entry.url).not.toContain("foo");
    expect(entry.url).not.toContain("bar");
    expect(entry.url).not.toContain("section");
    expect(entry.url).not.toContain("?");
    expect(entry.url).not.toContain("#");

    // Should contain redacted form
    expect(entry.url).toBe("https://example.com/hook");
  });

  it("redacts URL in retry exhaustion error log", async () => {
    const { sendLeadWebhook } = await import("../lib/webhook.js");

    // Use a valid public URL that will fail connection (no server)
    // This should retry and then log the URL on exhaustion
    const testUrl = "https://user:pass@93.184.216.34/webhook?secret=xyz";
    const result = await sendLeadWebhook({
      webhookUrl: testUrl,
      webhookSecret: "secret",
      event: "lead.created",
      lead: { name: "Test" },
      tenant: { id: "tenant-1" },
      retryDelayMs: 1,
    });

    // Should fail after retries
    expect(result.success).toBe(false);

    // Read the error log
    const errorFile = path.join(tempDir, "webhook-errors.json");
    const content = fs.readFileSync(errorFile, "utf8");
    const errors = JSON.parse(content);

    // Find the exhaustion entry (last one)
    const entry = errors[errors.length - 1];
    expect(entry).toBeDefined();

    // Verify redaction
    expect(entry.url).not.toContain("user");
    expect(entry.url).not.toContain("pass");
    expect(entry.url).not.toContain("secret");
    expect(entry.url).not.toContain("xyz");
    expect(entry.url).not.toContain("?");

    // Should contain redacted form
    expect(entry.url).toBe("https://93.184.216.34/webhook");
  });

  it("returns error that does not leak secrets", async () => {
    const { sendLeadWebhook } = await import("../lib/webhook.js");

    const testUrl = "https://user:secret@example.com/hook?token=abc";
    const result = await sendLeadWebhook({
      webhookUrl: testUrl,
      webhookSecret: "webhook-secret",
      event: "lead.created",
      lead: { name: "Test" },
      tenant: { id: "tenant-1" },
    });

    // Error message should not contain secrets
    if (result.error) {
      expect(result.error).not.toContain("user");
      expect(result.error).not.toContain("secret");
      expect(result.error).not.toContain("token");
      expect(result.error).not.toContain("abc");
      expect(result.error).not.toContain("webhook-secret");
    }
  });

  it("handles invalid/unparseable URLs in redaction", async () => {
    const { sendLeadWebhook, redactUrlForLog } = await import("../lib/url-safety.js");

    // Test the helper directly
    expect(redactUrlForLog("https://user:pass@example.com/path?query=1#hash")).toBe("https://example.com/path");
    expect(redactUrlForLog("not-a-url")).toBe("[redacted-url]");
    expect(redactUrlForLog("")).toBe("[redacted-url]");
    expect(redactUrlForLog(null)).toBe("[redacted-url]");
    expect(redactUrlForLog(undefined)).toBe("[redacted-url]");
  });
});