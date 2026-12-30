import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";

import { app } from "../src/server.js";
import { createTenant } from "../lib/tenant.js";
import { saveLead } from "../lib/db-service.js";
import { resetMemoryStore, memoryStoreState } from "../lib/memory-store.js";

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

async function postLead(body, headers = {}) {
  const ip = `10.0.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`;
  return fetch(`${baseUrl}/api/lead`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": ip, ...headers },
    body: JSON.stringify(body),
  });
}

const fullLead = {
  name: "Ahmed",
  propertyType: "شقة",
  purpose: "سكني",
  budget: { ready: true, amount: 3000000 },
  location: "التجمع الخامس",
  phone: "01008920677",
};

describe("api/lead — widget parity", () => {
  it("rejects leads missing required fields", async () => {
    const res = await postLead({ name: "Ahmed" });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("VALIDATION_FAILED");
  });

  it("saves a valid lead and returns score", async () => {
    const res = await postLead(fullLead);
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.saved).toBe(true);
    expect(body.lead.name).toBe("Ahmed");
    expect(body.score).toBeGreaterThanOrEqual(0);
  });

  it("returns the original result on Idempotency-Key replay (no duplicate)", async () => {
    const r1 = await postLead(fullLead, { "Idempotency-Key": "lead-idem-1" });
    expect(r1.status).toBe(201);
    const b1 = await r1.json();

    const r2 = await postLead(fullLead, { "Idempotency-Key": "lead-idem-1" });
    expect(r2.status).toBe(201);
    const b2 = await r2.json();
    expect(b2.lead.id).toBe(b1.lead.id); // same lead, not re-saved

    const r3 = await postLead(fullLead, { "Idempotency-Key": "lead-idem-2" });
    expect(r3.status).toBe(201);
    const b3 = await r3.json();
    expect(b3.lead.id).not.toBe(b1.lead.id); // different key = new lead
  });

  it("resolves tenant from clientId; unknown clientId is 404", async () => {
    const res = await postLead({ ...fullLead, clientId: "does-not-exist" });
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("TENANT_NOT_FOUND");
  });

  it("origin check parity with /api/chat", async () => {
    const noOrigin = await postLead(fullLead);
    expect(noOrigin.status).toBe(201); // server-to-server still allowed

    const platform = await postLead(fullLead, { Origin: "http://localhost:3000" });
    expect(platform.status).toBe(201); // platform origin allowed

    const foreign = await postLead(fullLead, { Origin: "https://evil.example.com" });
    expect(foreign.status).toBe(403);
    expect((await foreign.json()).error.code).toBe("ORIGIN_FORBIDDEN");
  });
});

describe("api/lead — cross-tenant idempotency scoping", () => {
  beforeEach(async () => {
    resetMemoryStore();
    await createTenant({ id: "tenant-a", slug: "tenant-a", name: "فرع أ" });
    await createTenant({ id: "tenant-b", slug: "tenant-b", name: "فرع ب" });
  });

  it("two tenants sharing an Idempotency-Key each get their own processing (no cross-tenant leak)", async () => {
    const r1 = await postLead(
      { ...fullLead, clientId: "tenant-a" },
      { "Idempotency-Key": "shared-lead-key-1" },
    );
    expect(r1.status).toBe(201);
    const b1 = await r1.json();

    const r2 = await postLead(
      { ...fullLead, clientId: "tenant-b" },
      { "Idempotency-Key": "shared-lead-key-1" },
    );
    expect(r2.status).toBe(201);
    const b2 = await r2.json();

    expect(b2.lead.id).not.toBe(b1.lead.id);
  });

  it("same tenant same key twice returns the cached result (no duplicate lead)", async () => {
    const r1 = await postLead(
      { ...fullLead, clientId: "tenant-a" },
      { "Idempotency-Key": "cached-lead-key-1" },
    );
    expect(r1.status).toBe(201);
    const b1 = await r1.json();

    const r2 = await postLead(
      { ...fullLead, clientId: "tenant-a" },
      { "Idempotency-Key": "cached-lead-key-1" },
    );
    expect(r2.status).toBe(201);
    const b2 = await r2.json();

    expect(b2.lead.id).toBe(b1.lead.id);
  });
});

describe("api/lead — duplicate Idempotency-Key from a seeded lead (409, widget parity)", () => {
  beforeEach(() => {
    resetMemoryStore();
  });

  it("answers 409 DUPLICATE_LEAD without side effects or a cached fake 201", async () => {
    // Seed an existing lead whose attributes carry the key we are about to
    // replay. The replay cache has never seen this key, so the request
    // reaches saveLead's duplicate path (widget parity: api/widget.js).
    const seeded = await saveLead({
      tenantId: "demo",
      name: "Seeded Lead",
      phone: "01099999999",
      source: "chat",
      attributes: { idempotency_key: "seeded-dup-key" },
    });
    expect(seeded.success).toBe(true);
    const leadsAfterSeed = memoryStoreState.leads.length;

    const r1 = await postLead(fullLead, { "Idempotency-Key": "seeded-dup-key" });
    expect(r1.status).toBe(409);
    expect(await r1.json()).toEqual({
      error: { code: "DUPLICATE_LEAD", message: "الطلب اتسجل قبل كده." },
    });

    // No cached fake 201: an identical replay is STILL 409 (the duplicate
    // path never writes the idempotency replay cache).
    const r2 = await postLead(fullLead, { "Idempotency-Key": "seeded-dup-key" });
    expect(r2.status).toBe(409);
    expect(await r2.json()).toEqual({
      error: { code: "DUPLICATE_LEAD", message: "الطلب اتسجل قبل كده." },
    });

    // The lead count did not grow and no follow-up side effects ran.
    expect(memoryStoreState.leads.length).toBe(leadsAfterSeed);
    expect(memoryStoreState.followup_jobs).toHaveLength(0);
  });
});
