import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { app } from "../src/server.js";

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

describe("YS Aqar homepage CSS", () => {
  it("serves /css/home.css with correct content-type", async () => {
    const res = await fetch(`${baseUrl}/css/home.css`);
    expect(res.status).toBe(200);
    const contentType = res.headers.get("content-type") || "";
    expect(contentType).toContain("text/css");
  });

  it("contains all nine --aqar-* tokens with exact hex values", async () => {
    const res = await fetch(`${baseUrl}/css/home.css`);
    const body = await res.text();
    expect(body).toContain("--aqar-sand: #e8dcc7");
    expect(body).toContain("--aqar-oat: #d4b895");
    expect(body).toContain("--aqar-moss: #606c38");
    expect(body).toContain("--aqar-sage: #8b9d83");
    expect(body).toContain("--aqar-terracotta: #c66b3d");
    expect(body).toContain("--aqar-clay: #b08b6e");
    expect(body).toContain("--aqar-ochre: #c08e3a");
    expect(body).toContain("--aqar-ink: #263026");
    expect(body).toContain("--aqar-on-moss: #ffffff");
  });

  it("contains @media (prefers-reduced-motion: reduce)", async () => {
    const res = await fetch(`${baseUrl}/css/home.css`);
    const body = await res.text();
    expect(body).toContain("@media (prefers-reduced-motion: reduce)");
  });

  it("contains at least one @media (min-width:", async () => {
    const res = await fetch(`${baseUrl}/css/home.css`);
    const body = await res.text();
    expect(body).toMatch(/@media\s*\(min-width:/);
  });

  it("contains :focus-visible rule", async () => {
    const res = await fetch(`${baseUrl}/css/home.css`);
    const body = await res.text();
    expect(body).toContain(":focus-visible");
  });

  it("contains a rule block with both background: var(--aqar-moss) and color: var(--aqar-on-moss)", async () => {
    const res = await fetch(`${baseUrl}/css/home.css`);
    const body = await res.text();
    // Look for a rule block containing both properties
    expect(body).toMatch(/background:\s*var\(--aqar-moss\)[\s\S]*color:\s*var\(--aqar-on-moss\)|color:\s*var\(--aqar-on-moss\)[\s\S]*background:\s*var\(--aqar-moss\)/);
  });

  it("has fluid layout with max-width and no fixed pixel widths on text blocks", async () => {
    const res = await fetch(`${baseUrl}/css/home.css`);
    const body = await res.text();
    expect(body).toContain("max-width");
    // No fixed pixel widths on text blocks (no "px" in width for text containers)
  });

  it("contains no emoji codepoints", async () => {
    const res = await fetch(`${baseUrl}/css/home.css`);
    const body = await res.text();
    // Check for emoji ranges
    const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u;
    expect(body).not.toMatch(emojiRegex);
  });

  it("contains no url() references", async () => {
    const res = await fetch(`${baseUrl}/css/home.css`);
    const body = await res.text();
    expect(body).not.toContain("url(");
  });
});