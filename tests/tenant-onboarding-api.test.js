import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import { createSessionToken } from "../lib/admin.js";
import { metric } from "@vercel/functions";
import { resetMockDb, createTenant, getTenantById, updateTenant } from "./helpers/mock-db.js";
import * as memory from "../lib/memory-store.js";

// The mock delegates to the memory store; keep the canonical implementation at
// hand so the concurrency tests can park it and afterEach can restore it
// (resetMockDb clears call history but not implementations).
const canonicalMemoryCreate = (tenant) => memory.createTenant(tenant);

afterEach(() => {
  createTenant.mockImplementation(async (tenant) => canonicalMemoryCreate(tenant));
});

let server;
let baseUrl;
const cookie = `ys_ai_admin=${createSessionToken()}`;

async function request(path, { method = "GET", body, auth = true } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(auth ? { Cookie: cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }
  return { response, json };
}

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

beforeEach(() => {
  resetMockDb();
  metric.mockClear();
});

describe("POST /api/tenants", () => {
  it("requires an admin session", async () => {
    const { response } = await request("/api/tenants", {
      method: "POST",
      auth: false,
      body: { name: "Cairo Dental Clinic" },
    });
    expect(response.status).toBe(401);
  });

  it("rejects a payload without a name", async () => {
    const { response, json } = await request("/api/tenants", {
      method: "POST",
      body: {},
    });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("VALIDATION_FAILED");
    expect(json.error.missing).toEqual(["name"]);
  });

  it("creates a tenant, derives the slug and returns the embed code", async () => {
    const { response, json } = await request("/api/tenants", {
      method: "POST",
      body: { name: "Cairo Dental Clinic" },
    });
    expect(response.status).toBe(201);
    expect(json.tenant.name).toBe("Cairo Dental Clinic");
    expect(json.tenant.slug).toBe("cairo-dental-clinic");
    expect(json.tenant.status).toBe("active");
    expect(json.tenant.subscription).toBe("trial");
    expect(json.tenant.templateId).toBe("realestate");
    expect(json.embedCode).toContain("/widget/embed.js");
    expect(json.embedCode).toContain(`data-bot-id="${json.tenant.slug}"`);
  });

  it("returns 409 when an explicitly supplied slug already exists", async () => {
    const first = await request("/api/tenants", {
      method: "POST",
      body: { name: "Cairo Dental", slug: "cairo-dental" },
    });
    expect(first.response.status).toBe(201);

    const second = await request("/api/tenants", {
      method: "POST",
      body: { name: "Cairo Dental Branch", slug: "cairo-dental" },
    });
    expect(second.response.status).toBe(409);
    expect(second.json.error.code).toBe("SLUG_TAKEN");
    expect(second.json.error.slug).toBe("cairo-dental");
  });

  it("creates a non-empty slug for an Arabic-only name", async () => {
    const { response, json } = await request("/api/tenants", {
      method: "POST",
      body: { name: "عيادة القاهرة لطب الأسنان" },
    });
    expect(response.status).toBe(201);
    expect(typeof json.tenant.slug).toBe("string");
    expect(json.tenant.slug.length).toBeGreaterThan(0);
    expect(json.embedCode).toContain(json.tenant.slug);
  });

  it("rejects an unknown template id", async () => {
    const { response, json } = await request("/api/tenants", {
      method: "POST",
      body: { name: "Cairo Dental Clinic", templateId: "nope" },
    });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("INVALID_TEMPLATE");
    expect(Array.isArray(json.error.available)).toBe(true);
    expect(json.error.available).toContain("realestate");
  });

  it("rejects a non-hex primary colour", async () => {
    const { response, json } = await request("/api/tenants", {
      method: "POST",
      body: { name: "Cairo Dental Clinic", config: { primaryColor: "red" } },
    });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("VALIDATION_FAILED");
    expect(json.error.invalid).toEqual(["primaryColor"]);
  });

  it("rejects a javascript: logo url", async () => {
    const { response, json } = await request("/api/tenants", {
      method: "POST",
      body: { name: "Cairo Dental Clinic", config: { logo: "javascript:alert(1)" } },
    });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("VALIDATION_FAILED");
    expect(json.error.invalid).toEqual(["logo"]);
  });

  it("rejects malformed allowed origins", async () => {
    const { response, json } = await request("/api/tenants", {
      method: "POST",
      body: { name: "Cairo Dental Clinic", allowedOrigins: ["not-a-url"] },
    });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("VALIDATION_FAILED");
    expect(json.error.invalid).toContain("not-a-url");
  });

  it("rejects unknown keys inside config on create", async () => {
    const { response, json } = await request("/api/tenants", {
      method: "POST",
      body: { name: "Cairo Dental Clinic", config: { unknownKey: "x" } },
    });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("VALIDATION_FAILED");
    expect(json.error.invalid).toEqual(["unknownKey"]);
  });

  it("keeps repeated Latin auto-slugs unique", async () => {
    const first = await request("/api/tenants", { method: "POST", body: { name: "Smile Clinic" } });
    const second = await request("/api/tenants", { method: "POST", body: { name: "Smile Clinic" } });
    expect(first.response.status).toBe(201);
    expect(second.response.status).toBe(201);
    expect(first.json.tenant.slug).toBe("smile-clinic");
    expect(second.json.tenant.slug).toBe("smile-clinic-2");
  });

  it("keeps repeated Arabic auto-slugs unique", async () => {
    const first = await request("/api/tenants", { method: "POST", body: { name: "عيادة القاهرة" } });
    const second = await request("/api/tenants", { method: "POST", body: { name: "عيادة القاهرة" } });
    expect(first.response.status).toBe(201);
    expect(second.response.status).toBe(201);
    const slugs = [first.json.tenant.slug, second.json.tenant.slug];
    expect(slugs.every((slug) => typeof slug === "string" && slug.length > 0)).toBe(true);
    expect(slugs[0]).not.toBe(slugs[1]);
  });

  it("resolves a concurrent explicit-slug race with one 201 and one 409", async () => {
    let releaseFirstInsert;
    let markFirstInsertEntered;
    const firstInsertParked = new Promise((resolve) => { releaseFirstInsert = resolve; });
    const firstInsertEntered = new Promise((resolve) => { markFirstInsertEntered = resolve; });
    let insertCalls = 0;
    createTenant.mockImplementation(async (tenant) => {
      insertCalls += 1;
      if (insertCalls === 1) {
        // Park the first insert until the second request has fully completed,
        // so both requests pass the slug check before either insert lands.
        markFirstInsertEntered();
        await firstInsertParked;
      }
      return canonicalMemoryCreate(tenant);
    });

    const firstRequest = request("/api/tenants", {
      method: "POST",
      body: { name: "Cairo Dental", slug: "cairo-dental" },
    });
    await firstInsertEntered; // the first request is now parked inside its insert
    const second = await request("/api/tenants", {
      method: "POST",
      body: { name: "Cairo Dental Two", slug: "cairo-dental" },
    });
    releaseFirstInsert();
    const first = await firstRequest;

    expect(second.response.status).toBe(201);
    expect(first.response.status).toBe(409);
    expect(first.json.error?.code).toBe("SLUG_TAKEN");
    expect(first.json.tenant).toBeUndefined();
    // Exactly one tenant owns the slug, and it is the request that won.
    const owners = memory.listTenants().filter((tenant) => tenant.slug === "cairo-dental");
    expect(owners).toHaveLength(1);
    expect(owners[0].name).toBe("Cairo Dental Two");
  });

  it("gives concurrent same-name creates distinct non-empty auto slugs", async () => {
    let releaseFirstInsert;
    let markFirstInsertEntered;
    const firstInsertParked = new Promise((resolve) => { releaseFirstInsert = resolve; });
    const firstInsertEntered = new Promise((resolve) => { markFirstInsertEntered = resolve; });
    let insertCalls = 0;
    createTenant.mockImplementation(async (tenant) => {
      insertCalls += 1;
      if (insertCalls === 1) {
        markFirstInsertEntered();
        await firstInsertParked;
      }
      return canonicalMemoryCreate(tenant);
    });

    const firstRequest = request("/api/tenants", { method: "POST", body: { name: "Smile Clinic" } });
    await firstInsertEntered;
    const second = await request("/api/tenants", { method: "POST", body: { name: "Smile Clinic" } });
    releaseFirstInsert();
    const first = await firstRequest;

    expect(second.response.status).toBe(201);
    expect(first.response.status).toBe(201);
    const slugs = [first.json.tenant.slug, second.json.tenant.slug];
    expect(slugs[0]).toBeTruthy();
    expect(slugs[1]).toBeTruthy();
    expect(slugs[0]).not.toBe(slugs[1]);
    // Two logical mutations, even though one insert had to be retried.
    const createMutations = metric.mock.calls.filter(([name]) => name === "tenants.mutation");
    expect(createMutations).toHaveLength(2);
  });
});

describe("PATCH /api/tenants/:id", () => {
  it("merges branding into the stored config without dropping secrets", async () => {
    const seeded = await createTenant({
      name: "Seeded",
      slug: "seeded",
      config: { webhookSecret: "s3cret", webhookUrl: "https://hook.test" },
    });
    const { response, json } = await request(`/api/tenants/${seeded.id}`, {
      method: "PATCH",
      body: { config: { primaryColor: "#112233" } },
    });
    expect(response.status).toBe(200);
    expect(json.tenant.config.webhookSecret).toBe("s3cret");
    expect(json.tenant.config.webhookUrl).toBe("https://hook.test");
    expect(json.tenant.config.primaryColor).toBe("#112233");

    // The route must send the complete merged config, not just the patch.
    const patchCall = updateTenant.mock.calls.find(
      ([id]) => id === seeded.id,
    );
    expect(patchCall).toBeTruthy();
    expect(patchCall[1].config.webhookSecret).toBe("s3cret");
    expect(patchCall[1].config.webhookUrl).toBe("https://hook.test");

    const stored = await getTenantById(seeded.id);
    expect(stored.config.webhookSecret).toBe("s3cret");
    expect(stored.config.webhookUrl).toBe("https://hook.test");
    expect(stored.config.primaryColor).toBe("#112233");
  });

  it("rejects unknown keys inside config", async () => {
    const seeded = await createTenant({ name: "Seeded", slug: "seeded" });
    const { response, json } = await request(`/api/tenants/${seeded.id}`, {
      method: "PATCH",
      body: { config: { unknownKey: "x" } },
    });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("VALIDATION_FAILED");
    expect(json.error.invalid).toEqual(["unknownKey"]);
  });

  it("returns 404 for an unknown tenant", async () => {
    const { response, json } = await request("/api/tenants/no-such-tenant", {
      method: "PATCH",
      body: { name: "Renamed" },
    });
    expect(response.status).toBe(404);
    expect(json.error.code).toBe("TENANT_NOT_FOUND");
  });

  it("suspends a tenant and hides its widget config", async () => {
    const seeded = await createTenant({ name: "Seeded", slug: "seeded" });
    const patch = await request(`/api/tenants/${seeded.id}`, {
      method: "PATCH",
      body: { status: "suspended" },
    });
    expect(patch.response.status).toBe(200);
    expect(patch.json.tenant.status).toBe("suspended");

    const widget = await request(`/api/widget/${seeded.id}`, { auth: false });
    expect(widget.response.status).toBe(404);
    expect(widget.json.error.code).toBe("TENANT_NOT_FOUND");
  });

  it("rejects a name longer than 120 characters", async () => {
    const seeded = await createTenant({ name: "Seeded", slug: "seeded" });
    const { response, json } = await request(`/api/tenants/${seeded.id}`, {
      method: "PATCH",
      body: { name: "x".repeat(121) },
    });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("VALIDATION_FAILED");
    expect(json.error.invalid).toEqual(["name"]);
  });
});

describe("tenant mutation metrics", () => {
  it("emits success metrics with bounded tags for a create", async () => {
    const { response, json } = await request("/api/tenants", {
      method: "POST",
      body: { name: "Cairo Dental Clinic" },
    });
    expect(response.status).toBe(201);
    expect(json.tenant.slug).toBe("cairo-dental-clinic");

    expect(metric).toHaveBeenCalledWith("tenants.mutation", 1, {
      operation: "create",
      outcome: "success",
    });
    const durationCalls = metric.mock.calls.filter(
      ([name]) => name === "tenants.mutation.duration_ms",
    );
    expect(durationCalls).toHaveLength(1);
    const [name, value, tags] = durationCalls[0];
    expect(name).toBe("tenants.mutation.duration_ms");
    expect(value).toBeTypeOf("number");
    expect(value).toBeGreaterThanOrEqual(0);
    // Exactly two tags, no tenant id/name/slug or other high-cardinality data.
    expect(tags).toEqual({ operation: "create", outcome: "success" });
  });

  it("emits an error outcome for a rejected create and keeps the 400", async () => {
    const { response, json } = await request("/api/tenants", { method: "POST", body: {} });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("VALIDATION_FAILED");

    expect(metric).toHaveBeenCalledWith("tenants.mutation", 1, {
      operation: "create",
      outcome: "error",
    });
    expect(metric).toHaveBeenCalledWith(
      "tenants.mutation.duration_ms",
      expect.any(Number),
      { operation: "create", outcome: "error" },
    );
  });

  it("emits update metrics for PATCH success and not-found errors", async () => {
    const seeded = await createTenant({ name: "Seeded", slug: "seeded" });
    const ok = await request(`/api/tenants/${seeded.id}`, {
      method: "PATCH",
      body: { name: "Renamed" },
    });
    expect(ok.response.status).toBe(200);
    expect(metric).toHaveBeenCalledWith("tenants.mutation", 1, {
      operation: "update",
      outcome: "success",
    });

    metric.mockClear();
    const missing = await request("/api/tenants/no-such-tenant", {
      method: "PATCH",
      body: { name: "Renamed" },
    });
    expect(missing.response.status).toBe(404);
    expect(metric).toHaveBeenCalledWith("tenants.mutation", 1, {
      operation: "update",
      outcome: "error",
    });
  });
});
