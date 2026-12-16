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

describe("YS Dalil SVG assets", () => {
  for (const asset of ["logo-ys-dalil.svg", "logo-ys-dalil-on-cedar.svg", "favicon-ys-dalil.svg"]) {
    it(`serves /assets/${asset} as a titled SVG`, async () => {
      const res = await fetch(`${baseUrl}/assets/${asset}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type") || "").toContain("image/svg+xml");
      const body = (await res.text()).trim();
      expect(body.startsWith("<svg")).toBe(true);
      expect(body).toContain("viewBox=");
      expect(body).toMatch(/<title(?:\s|>)/);
      expect(body).not.toMatch(/linearGradient|radialGradient/);
    });
  }

  it("uses a square favicon viewBox", async () => {
    const res = await fetch(`${baseUrl}/assets/favicon-ys-dalil.svg`);
    const body = await res.text();
    expect(body).toContain('viewBox="0 0 32 32"');
  });

  it("serves the owner-supplied hero background with a WebP alternative", async () => {
    const png = await fetch(`${baseUrl}/assets/ys-dalil-city.png`);
    expect(png.status).toBe(200);
    expect(png.headers.get("content-type") || "").toContain("image/png");
    const webp = await fetch(`${baseUrl}/assets/ys-dalil-city.webp`);
    expect(webp.status).toBe(200);
    expect(webp.headers.get("content-type") || "").toContain("image/webp");
  });

  it("serves the independent three-dimensional D logo as a titled SVG", async () => {
    const res = await fetch(`${baseUrl}/assets/logo-ys-dalil-3d.svg`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") || "").toContain("image/svg+xml");
    const body = (await res.text()).trim();
    expect(body.startsWith("<svg")).toBe(true);
    expect(body).toContain("viewBox=");
    expect(body).toMatch(/<title(?:\s|>)/);
    expect(body).toContain("linearGradient");
  });

  it("keeps existing YS Aqar assets available", async () => {
    for (const asset of ["logo-ys-aqar.svg", "favicon-ys-aqar.svg"]) {
      const res = await fetch(`${baseUrl}/assets/${asset}`);
      expect(res.status).toBe(200);
    }
  });
});
