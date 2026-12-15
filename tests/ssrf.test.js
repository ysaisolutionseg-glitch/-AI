import { describe, it, expect } from "vitest";
import { isWebhookUrlSafe, WEBHOOK_TIMEOUT_MS } from "../lib/webhook.js";

describe("lib/webhook — SSRF guard", () => {
  const lookupImpl = async () => ["93.184.216.34"]; // example.com IP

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

  it("rejects private IPv4 ranges", async () => {
    for (const url of [
      "https://10.1.2.3/hook",
      "https://192.168.0.10/hook",
      "https://172.16.0.1/hook",
      "https://172.31.255.255/hook",
      "https://169.254.169.254/hook",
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
});
