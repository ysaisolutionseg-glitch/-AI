import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import { createSessionToken } from "../lib/admin.js";
import { updateLead } from "../lib/db-service.js";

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

describe("Phase 4 lead update", () => {
  it("requires admin auth for PATCH /api/leads/:row", async () => {
    const res = await fetch(`${baseUrl}/api/leads/2`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "Contacted" }),
    });
    expect(res.status).toBe(401);
  });

  it("allows admin to patch lead status", async () => {
    const token = createSessionToken();
    const res = await fetch(`${baseUrl}/api/leads/2`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: `ys_ai_admin=${token}` },
      body: JSON.stringify({ status: "Contacted" }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(updateLead).toHaveBeenCalled();
  });
});
