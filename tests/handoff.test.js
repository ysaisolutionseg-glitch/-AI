import { describe, it, expect, beforeAll, afterAll, vi, afterEach } from "vitest";

// Mock the safe request for webhook tests
const mockSafeRequest = vi.hoisted(() => vi.fn());

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

// Mock validatePublicUrl to do actual validation for SSRF tests
const validatePublicUrlMock = vi.hoisted(() => ({
  validatePublicUrl: vi.fn(async (url) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:") {
        throw new Error("URL must use HTTPS");
      }
      const hostname = parsed.hostname.toLowerCase();
      const blockedHostnames = ["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0"];
      if (blockedHostnames.includes(hostname)) {
        throw new Error("Hostname is blocked");
      }
      const privateRanges = [
        /^10\./, /^192\.168\./, /^172\.(1[6-9]|2[0-9]|3[0-1])\./, /^169\.254\./,
        /^127\./, /^100\.6[4-9]\./, /^100\.[7-9][0-9]\./, /^100\.1[0-9][0-9]\./,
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
  createSafeFetch: () => mockSafeRequest,
}));

import { app } from "../src/server.js";
import { createSessionToken } from "../lib/admin.js";
import { resetMockDb } from "./helpers/mock-db.js";
import { sendEmail, buildHandoffEmail } from "../lib/email.js";
import { triggerLeadHandoff } from "../lib/handoff.js";

let server;
let baseUrl;
const cookie = `ys_ai_admin=${createSessionToken()}`;

beforeAll(async () => {
  resetMockDb();
  server = app.listen(0);
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
  mockSafeRequest.mockReset();
});

describe("Phase 3 tenant handoff settings", () => {
  it("requires admin auth", async () => {
    const res = await fetch(`${baseUrl}/api/tenants/demo/handoff`);
    expect(res.status).toBe(401);
  });

  it("returns safe defaults", async () => {
    const res = await fetch(`${baseUrl}/api/tenants/demo/handoff`, { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.handoff).toEqual({
      enabled: false,
      method: "email",
      email: "",
      webhookUrl: "",
      onStatus: "Hot",
    });
  });

  it("updates handoff email settings", async () => {
    const res = await fetch(`${baseUrl}/api/tenants/demo/handoff`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        enabled: true,
        method: "email",
        email: "sales@example.com",
        onStatus: "Hot",
      }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.handoff.enabled).toBe(true);
    expect(body.handoff.email).toBe("sales@example.com");

    const read = await fetch(`${baseUrl}/api/tenants/demo/handoff`, { headers: { Cookie: cookie } });
    const readBody = await read.json();
    expect(readBody.handoff.enabled).toBe(true);
  });

  it("accepts a public https webhook target", async () => {
    const res = await fetch(`${baseUrl}/api/tenants/demo/handoff`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        enabled: true,
        method: "webhook",
        webhookUrl: "https://93.184.216.34/hooks/lead",
      }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.handoff.method).toBe("webhook");
    expect(body.handoff.webhookUrl).toBe("https://93.184.216.34/hooks/lead");
  });

  it("rejects an unknown method", async () => {
    const res = await fetch(`${baseUrl}/api/tenants/demo/handoff`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ method: "carrier-pigeon" }),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("INVALID_HANDOFF_METHOD");
  });

  it("rejects private and non-https webhook targets", async () => {
    for (const webhookUrl of ["http://example.com/hook", "https://127.0.0.1/hook"]) {
      const res = await fetch(`${baseUrl}/api/tenants/demo/handoff`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ webhookUrl, method: "webhook" }),
      });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error.code).toBe("INVALID_WEBHOOK_URL");
    }
  });

  it("returns 404 for an unknown tenant", async () => {
    const res = await fetch(`${baseUrl}/api/tenants/unknown/handoff`, {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("TENANT_NOT_FOUND");
  });
});

const hotLead = {
  id: "lead-1",
  Name: "Ahmed Ali",
  Phone: "01008920677",
  PropertyType: "شقة",
  Budget: "3000000",
  Location: "التجمع الخامس",
  Classification: "Hot",
  Status: "new",
  Summary: "مهتم بشقة في التجمع",
  Attributes: { propertyType: "شقة" },
};

const handoffSettings = {
  enabled: true,
  method: "email",
  email: "sales@example.com",
  webhookUrl: "",
  onStatus: "Hot",
};

const emailTenant = { id: "demo", name: "YS Demo", config: { webhookSecret: "secret" } };

describe("lib/handoff — email and webhook delivery", () => {
  it("builds an email with lead details, summary and a click-to-call link", () => {
    const mail = buildHandoffEmail({ lead: hotLead, tenant: emailTenant });
    expect(mail.subject).toContain("Ahmed");
    expect(mail.html).toContain("01008920677");
    expect(mail.html).toContain("tel:01008920677");
    expect(mail.html).toContain("مهتم بشقة في التجمع");
    expect(mail.text).toContain("Ahmed");
  });

  it("sends through an injected transport", async () => {
    const transport = { sendMail: vi.fn(async () => ({ messageId: "m1" })) };
    const result = await sendEmail({
      to: "sales@example.com",
      subject: "New lead",
      html: "<p>hi</p>",
      text: "hi",
      transport,
    });
    expect(result.success).toBe(true);
    expect(result.messageId).toBe("m1");
    expect(transport.sendMail).toHaveBeenCalledOnce();
  });

  it("skips email when SMTP is not configured", async () => {
    const result = await sendEmail({ to: "sales@example.com", subject: "x", html: "x", text: "x" });
    expect(result.success).toBe(false);
    expect(result.skipped).toBe(true);
  });

  it("delivers an email handoff for a Hot lead", async () => {
    const transport = { sendMail: vi.fn(async () => ({ messageId: "m2" })) };
    const result = await triggerLeadHandoff({
      lead: hotLead,
      tenant: emailTenant,
      settings: handoffSettings,
      transport,
    });
    expect(result.triggered).toBe(true);
    expect(result.success).toBe(true);
    expect(result.method).toBe("email");
    expect(transport.sendMail).toHaveBeenCalledOnce();
  });

  it("does not deliver the same handoff twice", async () => {
    const transport = { sendMail: vi.fn(async () => ({ messageId: "m3" })) };
    const result = await triggerLeadHandoff({
      lead: { ...hotLead, handoffStatus: "sent", handoffSentAt: "2026-12-01T10:00:00.000Z" },
      tenant: emailTenant,
      settings: handoffSettings,
      transport,
    });
    expect(result.triggered).toBe(false);
    expect(result.skipped).toBe(true);
    expect(transport.sendMail).not.toHaveBeenCalled();
  });

  it("skips when handoff is disabled", async () => {
    const transport = { sendMail: vi.fn() };
    const result = await triggerLeadHandoff({
      lead: hotLead,
      tenant: emailTenant,
      settings: { ...handoffSettings, enabled: false },
      transport,
    });
    expect(result.triggered).toBe(false);
    expect(result.skipped).toBe(true);
  });

  it("delivers a webhook handoff with SSRF protection", async () => {
    mockSafeRequest.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({}),
      headers: new Headers(),
    });
    const result = await triggerLeadHandoff({
      lead: hotLead,
      tenant: emailTenant,
      settings: {
        ...handoffSettings,
        method: "webhook",
        webhookUrl: "https://93.184.216.34/hooks/lead",
      },
    });
    expect(result.triggered).toBe(true);
    expect(result.success).toBe(true);
    expect(result.method).toBe("webhook");
    expect(mockSafeRequest).toHaveBeenCalledOnce();
    // The safe request is called with the webhook URL and payload
    const callArgs = mockSafeRequest.mock.calls[0];
    expect(callArgs[0]).toBe("https://93.184.216.34/hooks/lead");
    const payload = JSON.parse(callArgs[1].body);
    expect(payload.event).toBe("lead.handoff");
    expect(payload.lead.Name).toBe("Ahmed Ali");
  });
});
