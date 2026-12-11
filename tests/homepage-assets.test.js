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

describe("YS Aqar homepage assets", () => {
  it("serves /assets/logo-ys-aqar.svg", async () => {
    const res = await fetch(`${baseUrl}/assets/logo-ys-aqar.svg`);
    expect(res.status).toBe(200);
    const contentType = res.headers.get("content-type") || "";
    expect(contentType).toContain("image/svg+xml");
    const body = await res.text();
    expect(body.trim().startsWith("<svg")).toBe(true);
    expect(body).toContain("viewBox=");
    expect(body).toContain("<title>");
    expect(body).not.toContain("linearGradient");
    expect(body).not.toContain("radialGradient");
  });

  it("serves /assets/logo-ys-aqar-on-moss.svg", async () => {
    const res = await fetch(`${baseUrl}/assets/logo-ys-aqar-on-moss.svg`);
    expect(res.status).toBe(200);
    const contentType = res.headers.get("content-type") || "";
    expect(contentType).toContain("image/svg+xml");
    const body = await res.text();
    expect(body.trim().startsWith("<svg")).toBe(true);
    expect(body).toContain("viewBox=");
    expect(body).toContain("<title>");
    expect(body).not.toContain("linearGradient");
    expect(body).not.toContain("radialGradient");
  });

  it("serves /assets/favicon-ys-aqar.svg", async () => {
    const res = await fetch(`${baseUrl}/assets/favicon-ys-aqar.svg`);
    expect(res.status).toBe(200);
    const contentType = res.headers.get("content-type") || "";
    expect(contentType).toContain("image/svg+xml");
    const body = await res.text();
    expect(body.trim().startsWith("<svg")).toBe(true);
    expect(body).toContain('viewBox="0 0 32 32"');
    expect(body).toContain("<title>");
    expect(body).not.toContain("linearGradient");
    expect(body).not.toContain("radialGradient");
  });

  it("keeps existing /assets/logo-full-dark.svg serving 200", async () => {
    const res = await fetch(`${baseUrl}/assets/logo-full-dark.svg`);
    expect(res.status).toBe(200);
  });

  it("keeps existing /assets/favicon.svg serving 200", async () => {
    const res = await fetch(`${baseUrl}/assets/favicon.svg`);
    expect(res.status).toBe(200);
  });
});