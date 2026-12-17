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
  if (server) await new Promise((resolve) => server.close(resolve));
});

async function readFile(path) {
  const res = await fetch(`${baseUrl}${path}`);
  expect(res.status, path).toBe(200);
  return await res.text();
}

describe("YS Aqar page CSS", () => {
  it("serves /css/aqar.css with correct content-type", async () => {
    const res = await fetch(`${baseUrl}/css/aqar.css`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") || "").toContain("text/css");
  });

  it("defines the product accent tokens", async () => {
    const body = await readFile("/css/brand-tokens.css");
    expect(body).toContain("--ys-aqar-accent: #14f8e8");
    expect(body).toContain("--ys-aqar-accent-strong: #08e4d8");
  });

  it("mirrors the hero background in RTL so the tower stays opposite the copy", async () => {
    const body = await readFile("/css/aqar.css");
    expect(body).toMatch(/\[dir="rtl"\][\s\S]{0,120}scaleX\(-1\)/);
  });

  it("keeps the hero responsive and free of horizontal overflow", async () => {
    const body = await readFile("/css/aqar.css");
    expect(body).toMatch(/@media\s*\(min-width:/);
    expect(body).toMatch(/overflow-x:\s*hidden/);
    expect(body).toContain("max-width");
  });

  it("styles the lead form for the dark surface", async () => {
    const body = await readFile("/css/aqar.css");
    expect(body).toMatch(/\.form-field input\s*\{[^}]*background:[^}]*}/s);
    expect(body).toMatch(/\.form-field input:focus\s*\{[^}]*box-shadow:/s);
  });

  it("respects reduced motion and shows focus rings", async () => {
    const body = await readFile("/css/aqar.css");
    expect(body).toContain("@media (prefers-reduced-motion: reduce)");
    expect(body).toContain(":focus-visible");
  });

  it("keeps the hero copy and the capability strip readable over the photo", async () => {
    const body = await readFile("/css/aqar.css");
    expect(body).toMatch(/\.hero-shade[^{]*\{[^}]*linear-gradient\(to top/);
    const mobile = body.slice(body.indexOf("@media (max-width: 1023px)"));
    expect(mobile).toMatch(/\.hero-shade[^{]*\{[^}]*linear-gradient\(to bottom/);
  });

  it("uses the English type stack in English mode and the Arabic one in Arabic mode", async () => {
    const body = await readFile("/css/aqar.css");
    expect(body).toMatch(/html\[dir="ltr"\]\s*body\s*\{[^}]*font-family:[^}]*Manrope/s);
    expect(body).toMatch(/html\[dir="ltr"\]\s*body\s*\{[^}]*font-family:[^}]*Inter/s);
    expect(body).toMatch(/^body\s*\{[^}]*font-family:[^}]*var\(--ys-font-sans\)/ms);
  });

  it("keeps interactive targets large enough to tap", async () => {
    const body = await readFile("/css/aqar.css");
    expect(body).toMatch(/min-height:\s*44px/);
  });

  it("contains no emoji and no url() references", async () => {
    const body = await readFile("/css/aqar.css");
    expect(body).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u);
    expect(body).not.toContain("url(");
  });

  it("no longer serves the retired moss stylesheet", async () => {
    const res = await fetch(`${baseUrl}/css/home.css`);
    expect(res.status).toBe(404);
  });
});
