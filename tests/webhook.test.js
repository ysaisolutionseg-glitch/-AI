import { describe, it, expect, vi, afterEach } from "vitest";
import { sendLeadWebhook, WEBHOOK_TIMEOUT_MS, WEBHOOK_MAX_RETRIES, isWebhookUrlSafe } from "../lib/webhook.js";

afterEach(() => {
  vi.unstubAllGlobals();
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
    const fetchMock = vi.fn(async () => {
      throw new Error("network down");
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await sendLeadWebhook({
      webhookUrl: "https://93.184.216.34/webhook",
      webhookSecret: "secret",
      event: "lead.created",
      lead: { name: "Ahmed" },
      tenant: { id: "demo" },
      retryDelayMs: 1,
    });

    expect(result.success).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(WEBHOOK_MAX_RETRIES);
  });

  it("rejects private and loopback targets", async () => {
    expect((await isWebhookUrlSafe("https://localhost/hook")).ok).toBe(false);
    expect((await isWebhookUrlSafe("https://127.0.0.1/hook")).ok).toBe(false);
    expect((await isWebhookUrlSafe("https://192.168.1.5/hook")).ok).toBe(false);
    expect((await isWebhookUrlSafe("https://10.0.0.1/hook")).ok).toBe(false);
    expect((await isWebhookUrlSafe("https://172.20.0.1/hook")).ok).toBe(false);
  });
});
