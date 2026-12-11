import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import { resetMockDb, createTenant } from "./helpers/mock-db.js";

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

beforeEach(() => {
  resetMockDb();
});

async function getLanding(slug, options = {}) {
  const response = await fetch(`${baseUrl}/landing/${slug}`, options);
  if (options.expectJson) {
    const json = await response.json();
    return { response, json };
  }
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { response, text, json };
}

async function seedClinic() {
  return createTenant({
    name: "Cairo Clinic",
    slug: "cairo-clinic",
    templateId: "clinic",
    config: {
      primaryColor: "#0EA5E9",
      accentColor: "#F59E0B",
      logo: "https://cdn.example.com/logo.png",
      phone: "01001234567",
      email: "hello@cairo-clinic.test",
      webhookSecret: "super-secret-value",
      webhookUrl: "https://hook.example.com/secret",
    },
  });
}

describe("GET /landing/:slug — rate limiting", () => {
  it("rate limits excessive requests to the landing page", async () => {
    await seedClinic();
    // The landing rate limiter allows 30 requests per minute by default.
    // We make 31 rapid requests and expect the 31st to be rate limited.
    const limit = 30;
    let rateLimited = false;
    for (let i = 0; i <= limit; i += 1) {
      const { response, json } = await getLanding("cairo-clinic", { expectJson: i === limit });
      if (response.status === 429) {
        rateLimited = true;
        expect(response.headers.get("content-type") || "").toContain("application/json");
        expect(json.error.code).toBe("RATE_LIMITED");
        break;
      }
      expect(response.status).toBe(200);
    }
    expect(rateLimited).toBe(true);
  });
});