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
  it("serves the owner-approved midnight enterprise tokens", async () => {
    const res = await fetch(`${baseUrl}/css/platform.css`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") || "").toContain("text/css");
    const body = await res.text();
    for (const declaration of [
      "--dalil-midnight: #061525",
      "--dalil-navy: #0a2038",
      "--dalil-teal: #00dcc8",
      "--dalil-cyan: #27bdf5",
      "--dalil-white: #f4f8fc",
    ]) {
      expect(body).toContain(declaration);
    }
    expect(body).not.toContain("--dalil-cedar");
    expect(body).not.toContain("--dalil-sand");
    expect(body).toContain('font-family: "Manrope", "Inter"');
    expect(body).toContain('font-family: "IBM Plex Sans Arabic"');
  });

  it("has responsive navigation and a scalable independent hero logo", async () => {
    const body = await (await fetch(`${baseUrl}/css/platform.css`)).text();
    expect(body).toMatch(/\.hero-logo\s*\{[^}]*position:\s*absolute/s);
    expect(body).toMatch(/\.hero-logo\s*\{[^}]*inset-inline-end:/s);
    expect(body).toMatch(/\.hero-media\s*\{[^}]*position:\s*absolute/s);
    expect(body).toContain("scaleX(-1)");
    expect(body).toMatch(/@media\s*\(max-width:\s*767px\)[\s\S]*\.hero-logo\s*\{[^}]*left:\s*50%/);
    expect(body).toMatch(/@media\s*\(max-width:\s*1024px\)/);
    expect(body).toMatch(/@media\s*\(max-width:\s*767px\)/);
    expect(body).toMatch(/\.menu-toggle\s*\{[^}]*display:\s*none/s);
    expect(body).toMatch(/#menu-toggle\[aria-expanded="true"\]/);
  });

  it("preserves accessible interaction, overflow guards, and reduced motion", async () => {
    const body = await (await fetch(`${baseUrl}/css/platform.css`)).text();
    expect(body).toContain("@media (prefers-reduced-motion: reduce)");
    expect(body).toContain(":focus-visible");
    expect(body).toMatch(/overflow-x:\s*clip/);
    expect(body).toMatch(/min-height:\s*44px/);
    expect(body).toMatch(/\.hero-shade\s*\{[^}]*linear-gradient/s);
    expect(body).toContain("animation:");
  });

  it("contains no emoji, external assets, or image URLs in CSS", async () => {
    const body = await (await fetch(`${baseUrl}/css/platform.css`)).text();
    expect(body).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u);
    expect(body).not.toContain("url(");
    expect(body).not.toContain("http://");
    expect(body).not.toContain("https://");
  });
});
