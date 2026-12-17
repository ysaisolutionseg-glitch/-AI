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

describe("YS Aqar brand assets", () => {
  it("serves the house mark as a titled gradient SVG with a tight viewBox", async () => {
    const res = await fetch(`${baseUrl}/assets/logo-ys-aqar.svg`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") || "").toContain("image/svg+xml");
    const body = (await res.text()).trim();
    expect(body.startsWith("<svg")).toBe(true);
    expect(body).toMatch(/<title(?:\s|>)/);
    expect(body).toContain('viewBox="-8 -4 489 330"');
    expect(body).toContain("linearGradient");
    expect(body).toContain('stop-color="#14F8E8"');
    expect(body).toContain('stop-color="#08E4D8"');
  });

  it("serves a square favicon in the mark colour", async () => {
    const res = await fetch(`${baseUrl}/assets/favicon-ys-aqar.svg`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") || "").toContain("image/svg+xml");
    const body = (await res.text()).trim();
    expect(body.startsWith("<svg")).toBe(true);
    expect(body).toMatch(/<title(?:\s|>)/);
    expect(body).toContain('viewBox="0 0 32 32"');
    expect(body.toUpperCase()).toContain("#14F8E8");
  });

  it("serves the hero background with a WebP alternative", async () => {
    const png = await fetch(`${baseUrl}/assets/ys-aqar-city.png`);
    expect(png.status).toBe(200);
    expect(png.headers.get("content-type") || "").toContain("image/png");
    const webp = await fetch(`${baseUrl}/assets/ys-aqar-city.webp`);
    expect(webp.status).toBe(200);
    expect(webp.headers.get("content-type") || "").toContain("image/webp");
  });

  it("no longer serves the retired moss lockup", async () => {
    const res = await fetch(`${baseUrl}/assets/logo-ys-aqar-on-moss.svg`);
    expect(res.status).toBe(404);
  });
});
