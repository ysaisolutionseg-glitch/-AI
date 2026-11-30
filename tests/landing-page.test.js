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

describe("Phase 6 client-facing landing page template", () => {
  it("serves /templates/landing.html", async () => {
    const res = await fetch(`${baseUrl}/templates/landing.html`);
    expect(res.status).toBe(200);
    const contentType = res.headers.get("content-type") || "";
    expect(contentType).toContain("text/html");
    const body = await res.text();
    expect(body).toContain("ysa-hero");
    expect(body).toContain("/widget/embed.js");
    expect(body).toContain("مدعوم بتقنية YS AI Solutions");
  });

  it("serves /templates/landing.css", async () => {
    const res = await fetch(`${baseUrl}/templates/landing.css`);
    expect(res.status).toBe(200);
    const contentType = res.headers.get("content-type") || "";
    expect(contentType).toContain("text/css");
    const body = await res.text();
    expect(body).toContain(".ysa-hero");
  });
});
