import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import path from "node:path";
import { resolveBackupFilePath } from "../lib/backup.js";
import { isOriginAllowed } from "../lib/security.js";
import { verifyAdminPassword, createSessionToken, COOKIE_NAME } from "../lib/admin.js";
import { buildLeadsCSV } from "../public/csv.js";

// Must run before config.js is imported (vi.hoisted executes before imports).
vi.hoisted(() => {
  process.env.CHAT_RATE_LIMIT_MAX = "2";
  process.env.CHAT_RATE_LIMIT_WINDOW_MS = "60000";
});

const originalAllowedOrigins = process.env.ALLOWED_ORIGINS;
const originalAppUrl = process.env.APP_URL;

afterEach(() => {
  if (originalAllowedOrigins === undefined) delete process.env.ALLOWED_ORIGINS;
  else process.env.ALLOWED_ORIGINS = originalAllowedOrigins;
  if (originalAppUrl === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = originalAppUrl;
});

describe("lib/backup — restore path allowlist (SSRF / traversal)", () => {
  const backupsDir = path.join("/srv/app", "data", "backups");

  it("accepts a plain backup file name inside data/backups", () => {
    const resolved = resolveBackupFilePath("ys-backup-2026-11-30.zip", backupsDir);
    expect(resolved).toBe(path.join(backupsDir, "ys-backup-2026-11-30.zip"));
  });

  it("rejects absolute paths", () => {
    expect(() => resolveBackupFilePath("/etc/passwd", backupsDir)).toThrow(/data\/backups/);
    expect(() => resolveBackupFilePath("C:\\Windows\\win.ini", backupsDir)).toThrow();
  });

  it("rejects parent-directory traversal", () => {
    expect(() => resolveBackupFilePath("../../etc/passwd.zip", backupsDir)).toThrow(/data\/backups/);
    expect(() => resolveBackupFilePath("..%2f..%2fsecret.zip", backupsDir)).toThrow();
  });

  it("rejects nested paths and non-zip files", () => {
    expect(() => resolveBackupFilePath("nested/file.zip", backupsDir)).toThrow();
    expect(() => resolveBackupFilePath("backup.tar.gz", backupsDir)).toThrow(/zip/);
    expect(() => resolveBackupFilePath("", backupsDir)).toThrow(/required/);
  });
});

describe("lib/security — CORS origin allowlist", () => {
  it("rejects arbitrary *.vercel.app origins", () => {
    process.env.ALLOWED_ORIGINS = "https://ys-ai.vercel.app";
    expect(isOriginAllowed("https://evil.vercel.app")).toBe(false);
    expect(isOriginAllowed("https://attacker-ys-ai.vercel.app")).toBe(false);
  });

  it("allows only explicitly configured origins", () => {
    process.env.ALLOWED_ORIGINS = "https://ys-ai.vercel.app, https://app.example.com/";
    expect(isOriginAllowed("https://ys-ai.vercel.app")).toBe(true);
    expect(isOriginAllowed("https://app.example.com")).toBe(true);
    expect(isOriginAllowed("https://other.example.com")).toBe(false);
  });

  it("allows localhost and APP_URL", () => {
    delete process.env.ALLOWED_ORIGINS;
    process.env.APP_URL = "https://ys-ai.vercel.app/";
    expect(isOriginAllowed("http://localhost:3000")).toBe(true);
    expect(isOriginAllowed("https://ys-ai.vercel.app")).toBe(true);
    expect(isOriginAllowed("https://evil.vercel.app")).toBe(false);
  });
});

describe("lib/admin — constant-time password verification", () => {
  it("accepts the configured password", () => {
    expect(verifyAdminPassword(process.env.ADMIN_PASSWORD || "admin")).toBe(true);
  });

  it("rejects wrong, empty, and non-string passwords without throwing", () => {
    expect(verifyAdminPassword("wrong")).toBe(false);
    expect(verifyAdminPassword("")).toBe(false);
    expect(verifyAdminPassword(undefined)).toBe(false);
    expect(verifyAdminPassword({ length: 5 })).toBe(false);
  });
});

describe("public/csv — formula injection guard", () => {
  it("prefixes dangerous cells with an apostrophe", () => {
    const csv = buildLeadsCSV([
      {
        Timestamp: "2026-11-30T10:00:00.000Z",
        Name: "=HYPERLINK(\"http://evil\",\"x\")",
        Phone: "+201008920677",
        PropertyType: "@SUM(1+1)",
        Purpose: "-1+1",
        Budget: 3000000,
        Location: "التجمع الخامس",
        Score: 90,
        Classification: "Hot",
        Status: "New Lead",
        Summary: "safe",
      },
    ]);
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).toContain("'+201008920677");
    expect(csv).toContain("'@SUM(1+1)");
    expect(csv).toContain("'-1+1");
    expect(csv).toContain(",3000000,");
  });
});

// ---- Server-level tests (dynamic import so env is applied first) ----------

let app;
let server;
let baseUrl;
let adminCookie;

beforeAll(async () => {
  ({ app } = await import("../src/server.js"));
  server = app.listen(0);
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;
  adminCookie = `${COOKIE_NAME}=${createSessionToken()}`;
});

afterAll(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  delete process.env.CHAT_RATE_LIMIT_MAX;
  delete process.env.CHAT_RATE_LIMIT_WINDOW_MS;
});

describe("POST /api/admin/restore — SSRF protection", () => {
  beforeEach(() => {});

  it("rejects an absolute path outside data/backups", async () => {
    const res = await fetch(`${baseUrl}/api/admin/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ filePath: "/etc/passwd" }),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("INVALID_BACKUP_PATH");
  });

  it("rejects traversal and non-zip file names", async () => {
    for (const filePath of ["../../data/tenants.json", "nested/file.zip", "notes.txt"]) {
      const res = await fetch(`${baseUrl}/api/admin/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: adminCookie },
        body: JSON.stringify({ filePath }),
      });
      expect(res.status).toBe(400);
    }
  });
});

describe("chat rate limit — keyed by IP, not client-supplied sessionId", () => {
  it("shares the limit across different sessionIds from the same IP", async () => {
    const headers = { "Content-Type": "application/json", "X-Forwarded-For": "10.9.9.9" };
    const send = (sessionId) =>
      fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers,
        body: JSON.stringify({ message: "مرحبا", sessionId }),
      });

    const first = await send("session-a");
    const second = await send("session-b");
    const third = await send("session-c");

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(third.status).toBe(429);
  });
});

describe("public/admin.html — escaped lead rendering", () => {
  it("escapes lead fields instead of interpolating raw HTML", async () => {
    const res = await fetch(`${baseUrl}/admin.html`);
    const body = await res.text();
    // The dashboard script lives in /admin.js so the CSP can allow it without
    // 'unsafe-inline'. The escaping guarantees are asserted on that file.
    const scriptRes = await fetch(`${baseUrl}/admin.js`);
    const script = await scriptRes.text();

    expect(body).not.toContain("${lead.Name");
    expect(body).not.toContain("${lead.Notes");
    expect(scriptRes.status).toBe(200);
    expect(script).toContain("function escapeHtml");
    expect(script).toContain("escapeHtml(lead.Name");
    expect(script).not.toContain("${lead.Name");
    expect(script).not.toContain("${lead.Notes");
  });
});
