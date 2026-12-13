import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { app } from "../src/server.js";

let server;
let baseUrl;

beforeAll(async () => {
  server = app.listen(0);
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe("YS Dalil platform CSS", () => {
  it("serves organic design tokens and accessible interaction rules", async () => {
    const res = await fetch(`${baseUrl}/css/platform.css`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") || "").toContain("text/css");
    const body = await res.text();
    for (const declaration of [
      "--dalil-cedar: #2f5d50",
      "--dalil-sand: #e8dcc7",
      "--dalil-oat: #d4b895",
      "--dalil-ink: #263026",
      "--dalil-sage: #8b9d83",
      "--dalil-terracotta: #c66b3d",
      "--dalil-on-cedar: #ffffff",
    ]) {
      expect(body).toContain(declaration);
    }
    expect(body).toContain("@media (prefers-reduced-motion: reduce)");
    expect(body).toMatch(/@media\s*\(min-width:/);
    expect(body).toContain(":focus-visible");
    expect(body).toContain("max-width");
    expect(body).toMatch(/background:\s*var\(--dalil-cedar\)[\s\S]*color:\s*var\(--dalil-on-cedar\)/);
  });

  it("contains no emoji or external URL references", async () => {
    const res = await fetch(`${baseUrl}/css/platform.css`);
    const body = await res.text();
    expect(body).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u);
    expect(body).not.toContain("url(");
  });
});
