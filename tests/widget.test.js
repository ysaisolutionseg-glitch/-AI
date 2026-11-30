import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("../lib/sheets.js", () => ({
  saveLead: vi.fn(async () => ({ success: true, row: 2 })),
  getLeads: vi.fn(async () => ({ leads: [], count: 0 })),
  getLead: vi.fn(async () => ({ lead: null })),
  updateLeadRow: vi.fn(async () => ({ success: true, lead: {} })),
  updateLeadStatus: vi.fn(async () => ({ success: true })),
  appendConversation: vi.fn(async () => ({ success: true })),
  LEADS_SHEET: "Leads",
  CONVERSATIONS_SHEET: "Conversations",
}));

import { app } from "../src/server.js";
import { loadEmbed } from "./helpers/load-embed.js";
import { getTenantConfig } from "../lib/tenant.js";

const { getEmbedCode } = loadEmbed();

let server;
let baseUrl;

beforeAll(async () => {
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

describe("Phase 6 embeddable widget API", () => {
  it("returns demo tenant config for GET /api/widget/:clientId", async () => {
    const res = await fetch(`${baseUrl}/api/widget/demo`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.clientId).toBe("demo");
    expect(body.primaryColor).toBeTruthy();
    expect(body.accentColor).toBeTruthy();
    expect(body).toHaveProperty("name");
    expect(body).toHaveProperty("status");
    expect(body).toHaveProperty("subscription");
  });

  it("returns 404 for unknown tenant client", async () => {
    const res = await fetch(`${baseUrl}/api/widget/unknown-client`);
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.code).toBe("TENANT_NOT_FOUND");
  });

  it("POST /api/widget/lead saves lead with widget source", async () => {
    const res = await fetch(`${baseUrl}/api/widget/lead`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        clientId: "demo",
        name: "Ahmed",
        propertyType: "شقة",
        phone: "01008920677",
      }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.clientId).toBe("demo");
    expect(body.lead.source).toBe("widget");
  });

  it("POST /api/widget/lead rejects missing fields", async () => {
    const res = await fetch(`${baseUrl}/api/widget/lead`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientId: "demo", name: "Ahmed" }),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("VALIDATION_FAILED");
  });

  it("generates embed code snippet with bot id and colors", () => {
    const code = getEmbedCode("demo", { primaryColor: "#123456", accentColor: "#abcdef" });
    expect(code).toContain("data-bot-id=\"demo\"");
    expect(code).toContain("data-primary-color=\"#123456\"");
    expect(code).toContain("data-accent-color=\"#abcdef\"");
  });

  it("resolves tenant config through lib/tenant", () => {
    const config = getTenantConfig("demo");
    expect(config).not.toBeNull();
    expect(config.clientId).toBe("demo");
  });
});
