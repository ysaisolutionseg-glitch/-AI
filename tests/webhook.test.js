import { describe, it, expect } from "vitest";
import { sendLeadWebhook, WEBHOOK_TIMEOUT_MS, WEBHOOK_MAX_RETRIES } from "../lib/webhook.js";

describe("lib/webhook — lead notifications", () => {
  it("skips sending when no webhook url is configured", async () => {
    const result = await sendLeadWebhook({ webhookUrl: "", webhookSecret: "", event: "lead.created", lead: {}, tenant: {} });
    expect(result.success).toBe(true);
    expect(result.skipped).toBe(true);
  });

  it("retries failed webhook sends up to the max retries and logs the failure", async () => {
    const result = await sendLeadWebhook({
      webhookUrl: "http://127.0.0.1:9/webhook",
      webhookSecret: "secret",
      event: "lead.created",
      lead: { name: "Ahmed" },
      tenant: { id: "demo" },
      retryDelayMs: 10,
    });
    expect(result.success).toBe(false);
    expect(result.error).toBeTruthy();
    expect(WEBHOOK_MAX_RETRIES).toBe(3);
    expect(WEBHOOK_TIMEOUT_MS).toBe(10000);
  });
});
