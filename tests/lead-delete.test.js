import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import { createSessionToken } from "../lib/admin.js";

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

describe("Phase 4 lead delete", () => {
  it("requires admin auth for DELETE /api/leads/:row", async () => {
    const res = await fetch(`${baseUrl}/api/leads/2`, {
      method: "DELETE",
    });
    expect(res.status).toBe(401);
  });

  it("allows admin to soft-delete a lead", async () => {
    const token = createSessionToken();
    const res = await fetch(`${baseUrl}/api/leads/2`, {
      method: "DELETE",
      headers: { cookie: `ys_ai_admin=${token}` },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
  });
});
