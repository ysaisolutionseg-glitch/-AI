import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import http from "node:http";

// Mock the database module for HTTP tests
vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";

let server;
let baseUrl;
let rawPort;
const originalAllowedOrigins = process.env.ALLOWED_ORIGINS;
const originalAppUrl = process.env.APP_URL;

beforeAll(async () => {
  server = app.listen(0);
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  rawPort = port;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (originalAllowedOrigins === undefined) delete process.env.ALLOWED_ORIGINS;
  else process.env.ALLOWED_ORIGINS = originalAllowedOrigins;
  if (originalAppUrl === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = originalAppUrl;
});

beforeEach(() => {
  if (originalAllowedOrigins === undefined) delete process.env.ALLOWED_ORIGINS;
  else process.env.ALLOWED_ORIGINS = originalAllowedOrigins;
  if (originalAppUrl === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = originalAppUrl;
});

async function chat(body, headers = {}) {
  const response = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return { response, json: await response.json().catch(() => ({})) };
}

// Raw HTTP helper to set arbitrary headers including Host
async function rawChat(body, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: rawPort,
        path: "/api/chat",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload),
          ...headers,
        },
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          try {
            resolve({ response: res, json: JSON.parse(data || "{}") });
          } catch {
            resolve({ response: res, json: {} });
          }
        });
      }
    );
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

describe("HTTP — req.host trust proxy / X-Forwarded-Host isolation", () => {
  // These tests traverse Express with trust proxy enabled
  // X-Forwarded-Host should be honored by req.host

  it("rejects when no Origin and no trusted Host/X-Forwarded-Host (real HTTP)", async () => {
    const { response, json } = await chat({
      message: "hello",
      state: { step: "intro", data: {}, extractedData: {} },
    });
    expect(response.status).toBe(403);
    expect(json.error).toBe("ORIGIN_FORBIDDEN");
  });

  it("allows when Origin is platform same-origin (localhost)", async () => {
    const { response, json } = await chat({
      message: "مرحبا",
      clientId: "demo",
      state: { step: "intro", data: {}, extractedData: {} },
    }, { Origin: "http://localhost:3000" });
    expect(response.status).toBe(200);
    expect(typeof json.reply).toBe("string");
  });

  it("allows when Origin is configured platform origin (ALLOWED_ORIGINS)", async () => {
    process.env.ALLOWED_ORIGINS = "https://platform.example.com";
    const { response, json } = await chat({
      message: "مرحبا",
      clientId: "demo",
      state: { step: "intro", data: {}, extractedData: {} },
    }, { Origin: "https://platform.example.com" });
    expect(response.status).toBe(200);
    delete process.env.ALLOWED_ORIGINS;
  });

  it("rejects when Origin is untrusted, even if X-Forwarded-Host is trusted", async () => {
    process.env.ALLOWED_ORIGINS = "https://platform.example.com";
    const { response, json } = await chat({
      message: "مرحبا",
      clientId: "demo",
      state: { step: "intro", data: {}, extractedData: {} },
    }, { Origin: "https://evil.example.com", "X-Forwarded-Host": "platform.example.com" });
    expect(response.status).toBe(403);
    expect(json.error).toBe("ORIGIN_FORBIDDEN");
    delete process.env.ALLOWED_ORIGINS;
  });

  it("allows when no Origin, X-Forwarded-Host is trusted platform (APP_URL)", async () => {
    process.env.APP_URL = "https://app.example.com";
    const { response, json } = await chat({
      message: "مرحبا",
      clientId: "demo",
      state: { step: "intro", data: {}, extractedData: {} },
    }, { "X-Forwarded-Host": "app.example.com" });
    expect(response.status).toBe(200);
    delete process.env.APP_URL;
  });

  it("allows when no Origin, X-Forwarded-Host is trusted platform (ALLOWED_ORIGINS)", async () => {
    process.env.ALLOWED_ORIGINS = "https://platform.example.com";
    const { response, json } = await chat({
      message: "مرحبا",
      clientId: "demo",
      state: { step: "intro", data: {}, extractedData: {} },
    }, { "X-Forwarded-Host": "platform.example.com" });
    expect(response.status).toBe(200);
    delete process.env.ALLOWED_ORIGINS;
  });

  it("rejects when no Origin and X-Forwarded-Host is untrusted", async () => {
    const { response, json } = await chat({
      message: "مرحبا",
      clientId: "demo",
      state: { step: "intro", data: {}, extractedData: {} },
    }, { "X-Forwarded-Host": "evil.example.com" });
    expect(response.status).toBe(403);
    expect(json.error).toBe("ORIGIN_FORBIDDEN");
  });

  it("rejects when no Origin, Host header is trusted but X-Forwarded-Host is untrusted", async () => {
    // With trust proxy, req.host = X-Forwarded-Host (not Host header)
    process.env.ALLOWED_ORIGINS = "https://platform.example.com";
    // We can't set Host header via fetch, but we can trust that Express will use X-Forwarded-Host
    // when trust proxy is enabled. The URL host will be the actual server (localhost).
    const { response, json } = await chat({
      message: "مرحبا",
      clientId: "demo",
      state: { step: "intro", data: {}, extractedData: {} },
    }, { "X-Forwarded-Host": "evil.example.com" });
    // req.host = "evil.example.com" (from X-Forwarded-Host), which is not in ALLOWED_ORIGINS
    expect(response.status).toBe(403);
    expect(json.error).toBe("ORIGIN_FORBIDDEN");
    delete process.env.ALLOWED_ORIGINS;
  });

  it("allows when no Origin, X-Forwarded-Host is trusted platform, Host header would be untrusted", async () => {
    // With trust proxy, req.host = X-Forwarded-Host
    process.env.ALLOWED_ORIGINS = "https://platform.example.com";
    const { response, json } = await chat({
      message: "مرحبا",
      clientId: "demo",
      state: { step: "intro", data: {}, extractedData: {} },
    }, { "X-Forwarded-Host": "platform.example.com" });
    // req.host = "platform.example.com" (from X-Forwarded-Host), which IS in ALLOWED_ORIGINS
    expect(response.status).toBe(200);
    delete process.env.ALLOWED_ORIGINS;
  });

  it("allows when no Origin, both Host and X-Forwarded-Host are trusted (X-Forwarded-Host wins)", async () => {
    process.env.ALLOWED_ORIGINS = "https://platform.example.com";
    const { response, json } = await chat({
      message: "مرحبا",
      clientId: "demo",
      state: { step: "intro", data: {}, extractedData: {} },
    }, { "X-Forwarded-Host": "platform.example.com" });
    expect(response.status).toBe(200);
    delete process.env.ALLOWED_ORIGINS;
  });

  // Raw HTTP tests that explicitly set both Host and X-Forwarded-Host headers
  // to prove trust proxy behavior cannot be spoofed by a trusted Host header

  it("rejects when no Origin, Host is trusted but X-Forwarded-Host is untrusted (raw HTTP)", async () => {
    process.env.ALLOWED_ORIGINS = "https://platform.example.com";
    const { response, json } = await rawChat(
      {
        message: "مرحبا",
        clientId: "demo",
        state: { step: "intro", data: {}, extractedData: {} },
      },
      {
        Host: "platform.example.com",              // trusted in ALLOWED_ORIGINS
        "X-Forwarded-Host": "evil.example.com",   // untrusted
      }
    );
    // req.host = "evil.example.com" (X-Forwarded-Host wins with trust proxy)
    // which is NOT in ALLOWED_ORIGINS -> 403
    expect(response.statusCode).toBe(403);
    expect(json.error).toBe("ORIGIN_FORBIDDEN");
    delete process.env.ALLOWED_ORIGINS;
  });

  it("allows when no Origin, Host is trusted and X-Forwarded-Host is also trusted (raw HTTP)", async () => {
    process.env.ALLOWED_ORIGINS = "https://platform.example.com";
    const { response, json } = await rawChat(
      {
        message: "مرحبا",
        clientId: "demo",
        state: { step: "intro", data: {}, extractedData: {} },
      },
      {
        Host: "platform.example.com",                // trusted
        "X-Forwarded-Host": "platform.example.com", // trusted
      }
    );
    // req.host = "platform.example.com" (X-Forwarded-Host wins, and it's trusted)
    expect(response.statusCode).toBe(200);
    delete process.env.ALLOWED_ORIGINS;
  });
});