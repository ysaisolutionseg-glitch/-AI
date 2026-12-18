import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

// The widget lead suite submits more leads from one test IP than the default
// 5/hour lead limiter allows; raise it before config.js is imported.
vi.hoisted(() => {
  process.env.LEAD_RATE_LIMIT_MAX = "100";
});

// The tenant-origin lookup is database-backed; stub only that check so the
// registered-origin path can be exercised without a database. Everything else
// (platform allowlist, security middleware, CORS) stays real.
vi.mock("../lib/security.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    isTenantOriginAllowedForClient: vi.fn(async (origin, tenantId) =>
      origin === "https://partner.example" && tenantId === "partner-tenant",
    ),
  };
});

import { app } from "../src/server.js";
import { loadEmbed } from "./helpers/load-embed.js";
import { getTenantConfig } from "../lib/tenant.js";
import { createTenant, getConversations, getLeads, saveConversation } from "./helpers/mock-db.js";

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
    // status and subscription should not be exposed publicly
    expect(body).not.toHaveProperty("status");
    expect(body).not.toHaveProperty("subscription");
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

  it("POST /api/widget/lead rejects a non-allowed origin", async () => {
    const res = await fetch(`${baseUrl}/api/widget/lead`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
      body: JSON.stringify({
        clientId: "demo",
        name: "Ahmed",
        propertyType: "شقة",
        phone: "01008920677",
      }),
    });
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.code).toBe("ORIGIN_FORBIDDEN");
  });

  it("POST /api/widget/lead accepts an origin registered in the tenant allowed_origins", async () => {
    const tenant = await createTenant({
      id: "partner-tenant",
      name: "Partner Agency",
      slug: "partner-tenant",
      allowedOrigins: ["https://partner.example"],
    });
    expect(tenant).not.toBeNull();

    const res = await fetch(`${baseUrl}/api/widget/lead`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://partner.example" },
      body: JSON.stringify({
        clientId: "partner-tenant",
        name: "Mona",
        propertyType: "فيلا",
        phone: "01008920678",
      }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.lead.source).toBe("widget");
  });

  it("POST /api/widget/lead returns 409 when the same Idempotency-Key is replayed", async () => {
    const payload = {
      clientId: "demo",
      name: "Sara",
      propertyType: "شقة",
      phone: "01008920679",
    };
    const first = await fetch(`${baseUrl}/api/widget/lead`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "widget-key-1" },
      body: JSON.stringify(payload),
    });
    expect(first.status).toBe(201);

    const replay = await fetch(`${baseUrl}/api/widget/lead`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "widget-key-1" },
      body: JSON.stringify(payload),
    });
    expect(replay.status).toBe(409);
    const body = await replay.json();
    expect(body.error.code).toBe("DUPLICATE_LEAD");

    // The replay must not create a second lead, and the key is stored on it.
    const { leads } = await getLeads({ tenantId: "demo" });
    const keyed = leads.filter((lead) => lead.Attributes?.idempotency_key === "widget-key-1");
    expect(keyed).toHaveLength(1);
  });

  it("POST /api/widget/lead accepts different Idempotency-Keys as separate leads", async () => {
    const payload = {
      clientId: "demo",
      name: "Karim",
      propertyType: "مكتب",
      phone: "01008920680",
    };
    const first = await fetch(`${baseUrl}/api/widget/lead`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "widget-key-2" },
      body: JSON.stringify(payload),
    });
    const second = await fetch(`${baseUrl}/api/widget/lead`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "widget-key-3" },
      body: JSON.stringify(payload),
    });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
  });

  it("POST /api/widget/lead links only the submitting visitor's transcript rows", async () => {
    await saveConversation(null, "demo", "user", "visitor A message", {
      channel: "web",
      externalUserId: "visitor-A",
    });
    await saveConversation(null, "demo", "user", "visitor B message", {
      channel: "web",
      externalUserId: "visitor-B",
    });

    const res = await fetch(`${baseUrl}/api/widget/lead`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        clientId: "demo",
        visitorId: "visitor-A",
        name: "Nour",
        propertyType: "شقة",
        phone: "01008920682",
      }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    const leadId = body.lead.id;
    expect(leadId).toBeTruthy();

    const { conversations: linked } = await getConversations(leadId, { channel: "web" });
    expect(linked).toHaveLength(1);
    expect(linked[0].message).toBe("visitor A message");

    // The other visitor's rows stay lead-less.
    const { conversations: unlinked } = await getConversations(null, { channel: "web" });
    const visitorB = unlinked.find((row) => row.message === "visitor B message");
    expect(visitorB).toBeTruthy();
    expect(visitorB.leadId).toBeNull();
  });

  it("POST /api/widget/lead does not link transcript rows without a visitorId", async () => {
    await saveConversation(null, "demo", "user", "orphan row", {
      channel: "web",
      externalUserId: "visitor-C",
    });

    const res = await fetch(`${baseUrl}/api/widget/lead`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        clientId: "demo",
        name: "Hadi",
        propertyType: "شقة",
        phone: "01008920683",
      }),
    });
    expect(res.status).toBe(201);

    const { conversations } = await getConversations(null, { channel: "web" });
    const orphan = conversations.find((row) => row.message === "orphan row");
    expect(orphan).toBeTruthy();
    expect(orphan.leadId).toBeNull();
  });

  it("POST /api/widget/lead ignores a body-supplied idempotency key", async () => {
    const res = await fetch(`${baseUrl}/api/widget/lead`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        clientId: "demo",
        name: "Laila",
        propertyType: "شقة",
        phone: "01008920681",
        attributes: { idempotency_key: "body-key" },
        idempotency_key: "body-key",
      }),
    });
    expect(res.status).toBe(201);
    const { leads } = await getLeads({ tenantId: "demo" });
    const lead = leads.find((row) => row.Name === "Laila");
    expect(lead.Attributes?.idempotency_key).toBeUndefined();
  });

  it("generates embed code snippet with bot id and colors", () => {
    const code = getEmbedCode("demo", { primaryColor: "#123456", accentColor: "#abcdef" });
    expect(code).toContain("data-bot-id=\"demo\"");
    expect(code).toContain("data-primary-color=\"#123456\"");
    expect(code).toContain("data-accent-color=\"#abcdef\"");
  });

  it("resolves tenant config through lib/tenant", async () => {
    const config = await getTenantConfig("demo");
    expect(config).not.toBeNull();
    expect(config.clientId).toBe("demo");
  });
});
