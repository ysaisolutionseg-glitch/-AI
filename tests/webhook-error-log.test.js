// #15 — webhook error log hardening.
//
// The local webhook-errors.json fallback must be:
// - async (no sync fs in the request path),
// - bounded (~100 entries, newest kept),
// - corruption-proof (a corrupted file must never crash the caller — the
//   widget-lead endpoint awaits sendLeadWebhook without a try/catch).
// A structured stderr JSON line is logged for every failure (same pattern as
// lib/database.js pool errors), with the URL already redacted.

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const MAX_ENTRIES = 100;

describe("#15 webhook error log — bounded, async, corruption-proof", () => {
  let tempDir;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "webhook-error-log-test-"));
    process.env.DATA_DIR = tempDir;
    vi.resetModules();
  });

  afterEach(() => {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
    delete process.env.DATA_DIR;
    vi.resetModules();
  });

  const errorFile = () => path.join(tempDir, "webhook-errors.json");

  // Non-https URLs are rejected by the real SSRF guard before any DNS or
  // connection attempt — fast and deterministic, no url-safety mocking.
  const BAD_URL = "http://127.0.0.1:9/hook";

  async function loadWebhook() {
    return import("../lib/webhook.js");
  }

  it("caps the error log at the newest 100 entries", async () => {
    const seeded = Array.from({ length: MAX_ENTRIES }, (_, i) => ({
      timestamp: new Date(Date.now() - (MAX_ENTRIES - i) * 1000).toISOString(),
      tenantId: "demo",
      url: `old-${i}`,
      error: `old error ${i}`,
    }));
    fs.writeFileSync(errorFile(), JSON.stringify(seeded, null, 2));

    const { sendLeadWebhook } = await loadWebhook();
    const result = await sendLeadWebhook({
      webhookUrl: BAD_URL,
      webhookSecret: "secret",
      event: "lead.created",
      lead: { name: "Ahmed" },
      tenant: { id: "demo" },
    });
    expect(result.success).toBe(false);

    const errors = JSON.parse(fs.readFileSync(errorFile(), "utf8"));
    expect(errors).toHaveLength(MAX_ENTRIES);
    // Oldest entry dropped, newest kept last.
    expect(errors[0].url).toBe("old-1");
    expect(errors[MAX_ENTRIES - 1].url).not.toBe("old-0");
    expect(errors[MAX_ENTRIES - 1].url).toContain("127.0.0.1");
  });

  it("never crashes on corrupted JSON and resets the file", async () => {
    fs.writeFileSync(errorFile(), "{{{ not json at all");

    const { sendLeadWebhook } = await loadWebhook();
    // Must resolve (not reject): the widget-lead endpoint awaits this without
    // a try/catch, so a throw would 500 every lead after the lead is saved.
    const result = await sendLeadWebhook({
      webhookUrl: BAD_URL,
      webhookSecret: "secret",
      event: "lead.created",
      lead: { name: "Ahmed" },
      tenant: { id: "demo" },
    });

    expect(result.success).toBe(false);
    expect(result.error).toBeTruthy();
    const errors = JSON.parse(fs.readFileSync(errorFile(), "utf8"));
    expect(Array.isArray(errors)).toBe(true);
    expect(errors).toHaveLength(1);
  });

  it("resets non-array JSON content instead of throwing", async () => {
    fs.writeFileSync(errorFile(), JSON.stringify({ unexpected: "object" }));

    const { sendLeadWebhook } = await loadWebhook();
    const result = await sendLeadWebhook({
      webhookUrl: BAD_URL,
      webhookSecret: "secret",
      event: "lead.created",
      lead: {},
      tenant: { id: "demo" },
    });

    expect(result.success).toBe(false);
    const errors = JSON.parse(fs.readFileSync(errorFile(), "utf8"));
    expect(Array.isArray(errors)).toBe(true);
    expect(errors).toHaveLength(1);
  });

  it("logs a structured JSON line with the redacted URL (no credentials)", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const { sendLeadWebhook } = await loadWebhook();
    await sendLeadWebhook({
      // https + loopback: rejected by hostname check without any DNS lookup.
      webhookUrl: "https://user:pass@127.0.0.1:9/hook?token=abc",
      webhookSecret: "webhook-secret",
      event: "lead.created",
      lead: { name: "Ahmed" },
      tenant: { id: "demo" },
    });

    const logged = consoleErrorSpy.mock.calls.flat().join(" ");
    expect(logged).toMatch(/webhook/);
    expect(logged).not.toContain("user:pass");
    expect(logged).not.toContain("webhook-secret");
    expect(logged).not.toContain("token=abc");

    consoleErrorSpy.mockRestore();
  });

  it("writes the fallback file asynchronously but before the call resolves", async () => {
    const { sendLeadWebhook } = await loadWebhook();
    await sendLeadWebhook({
      webhookUrl: BAD_URL,
      webhookSecret: "secret",
      event: "lead.created",
      lead: {},
      tenant: { id: "demo" },
    });
    // The redaction-suite contract: the file exists and is readable right
    // after the awaited call — the write must not be fire-and-forget.
    expect(fs.existsSync(errorFile())).toBe(true);
    const errors = JSON.parse(fs.readFileSync(errorFile(), "utf8"));
    expect(errors).toHaveLength(1);
    expect(errors[0].url).toBe("http://127.0.0.1:9/hook");
  });
});