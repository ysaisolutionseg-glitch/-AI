// #14 — widget config endpoint HTTP caching.
//
// GET /api/widget/:clientId serves public branding data: it must carry
// `Cache-Control: public, max-age=60, stale-while-revalidate=300` plus an
// ETag (hash of the snippet), answer 304 on a matching If-None-Match, and
// keep 404s uncacheable. Kept in its own file so the shared widget suite
// stays untouched.

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import { createTenant, resetMockDb, updateTenant } from "./helpers/mock-db.js";

let server;
let baseUrl;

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

const EXPECTED_CACHE_CONTROL = "public, max-age=60, stale-while-revalidate=300";

describe("#14 widget config caching", () => {
  it("sets public Cache-Control and a strong ETag on the config response", async () => {
    const res = await fetch(`${baseUrl}/api/widget/demo`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe(EXPECTED_CACHE_CONTROL);
    const etag = res.headers.get("etag");
    expect(etag).toMatch(/^"[a-f0-9]{64}"$/);
    const body = await res.json();
    expect(body.clientId).toBe("demo");
  });

  it("serves a stable ETag for an unchanged config", async () => {
    const first = await fetch(`${baseUrl}/api/widget/demo`);
    const second = await fetch(`${baseUrl}/api/widget/demo`);
    expect(first.headers.get("etag")).toBe(second.headers.get("etag"));
    await first.json();
    await second.json();
  });

  it("answers 304 with no body when If-None-Match matches", async () => {
    const first = await fetch(`${baseUrl}/api/widget/demo`);
    const etag = first.headers.get("etag");
    await first.json();

    const conditional = await fetch(`${baseUrl}/api/widget/demo`, {
      headers: { "If-None-Match": etag },
    });
    expect(conditional.status).toBe(304);
    expect(await conditional.text()).toBe("");
    // A 304 still describes the cached representation.
    expect(conditional.headers.get("etag")).toBe(etag);
  });

  it("matches weak (W/) and unquoted If-None-Match values", async () => {
    const first = await fetch(`${baseUrl}/api/widget/demo`);
    const etag = first.headers.get("etag");
    await first.json();

    const weak = await fetch(`${baseUrl}/api/widget/demo`, {
      headers: { "If-None-Match": `W/${etag}` },
    });
    expect(weak.status).toBe(304);

    const list = await fetch(`${baseUrl}/api/widget/demo`, {
      headers: { "If-None-Match": `"stale-etag", ${etag}` },
    });
    expect(list.status).toBe(304);
  });

  it("returns the full 200 body when If-None-Match does not match", async () => {
    const res = await fetch(`${baseUrl}/api/widget/demo`, {
      headers: { "If-None-Match": '"deadbeef"' },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.clientId).toBe("demo");
  });

  it("changes the ETag when the config content changes", async () => {
    const created = await createTenant({
      id: "cache-tenant",
      name: "Cache Tenant",
      slug: "cache-tenant",
      config: { primaryColor: "#ff0000" },
    });
    expect(created).not.toBeNull();

    const before = await fetch(`${baseUrl}/api/widget/cache-tenant`);
    const etagBefore = before.headers.get("etag");
    await before.json();

    await updateTenant("cache-tenant", { config: { primaryColor: "#00ff00" } });

    const after = await fetch(`${baseUrl}/api/widget/cache-tenant`);
    const etagAfter = after.headers.get("etag");
    await after.json();

    expect(etagAfter).not.toBe(etagBefore);
  });

  it("keeps 404 responses uncacheable", async () => {
    const res = await fetch(`${baseUrl}/api/widget/unknown-client`);
    expect(res.status).toBe(404);
    // no-store guarantees no shared or private caching of the miss.
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body.error.code).toBe("TENANT_NOT_FOUND");
  });
});