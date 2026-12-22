import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app, portalLoginStore } from "../src/server.js";
import { createTenant, createTenantUser, listAdminAudit, resetMockDb } from "./helpers/mock-db.js";
import { hashPassword } from "../lib/portal-auth.js";
import { listTenantUsersByTenant, memoryStoreState } from "../lib/memory-store.js";

const PASSWORD = "Secret123!";

let server;
let baseUrl;
let adminCookie;

beforeEach(async () => {
  resetMockDb();
  // Reset the portal login rate limit store between tests
  if (portalLoginStore && typeof portalLoginStore.clear === "function") {
    await portalLoginStore.clear();
  }
  server = app.listen(0);
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;

  const res = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "admin" }),
  });
  expect(res.status).toBe(200);
  adminCookie = (res.headers.get("set-cookie") || "").split(";")[0];
});

afterEach(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

function listAccounts(tenantId) {
  return fetch(`${baseUrl}/api/admin/tenants/${encodeURIComponent(tenantId)}/accounts`, {
    headers: { cookie: adminCookie },
  });
}

function createAccount(body, tenantId = "demo") {
  return fetch(`${baseUrl}/api/admin/tenants/${encodeURIComponent(tenantId)}/accounts`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: adminCookie },
    body: JSON.stringify(body),
  });
}

function resetPassword(userId, body) {
  return fetch(`${baseUrl}/api/admin/accounts/${encodeURIComponent(userId)}/reset-password`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: adminCookie },
    body: JSON.stringify(body),
  });
}

function setStatus(userId, body) {
  return fetch(`${baseUrl}/api/admin/accounts/${encodeURIComponent(userId)}/set-status`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: adminCookie },
    body: JSON.stringify(body),
  });
}

function portalLogin(body) {
  return fetch(`${baseUrl}/api/portal/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function auditActions() {
  const res = await fetch(`${baseUrl}/api/admin/audit?limit=200`, {
    headers: { cookie: adminCookie },
  });
  expect(res.status).toBe(200);
  const audit = await res.json();
  return audit.entries.map((entry) => entry.action);
}

describe("admin tenant accounts — auth", () => {
  it("rejects all four routes without an admin session", async () => {
    const noCookie = {};
    adminCookie = noCookie.cookie; // simulate a missing session

    const listRes = await listAccounts("demo");
    const createRes = await createAccount({ email: "a@x.com", password: PASSWORD });
    const resetRes = await resetPassword("00000000-0000-4000-8000-000000000000", { password: PASSWORD });
    const statusRes = await setStatus("00000000-0000-4000-8000-000000000000", { status: "disabled" });

    for (const res of [listRes, createRes, resetRes, statusRes]) {
      expect(res.status).toBe(401);
      const body = await res.json();
      expect(body.error.code).toBe("ADMIN_AUTH_REQUIRED");
    }
  });
});

describe("admin tenant accounts — create and list", () => {
  it("creates an account, lists it, and the account can log in via the portal", async () => {
    const createRes = await createAccount({ email: "sales@DemoCo.com", password: PASSWORD });
    expect(createRes.status).toBe(201);
    const created = await createRes.json();
    expect(created.account.email).toBe("sales@democo.com");
    expect(created.account.status).toBe("active");
    expect(created.account.id).toBeTruthy();
    expect(created.account.createdAt).toBeTruthy();
    // The password hash must never leak into the response.
    expect(JSON.stringify(created)).not.toContain("passwordHash");
    expect(JSON.stringify(created)).not.toContain("scrypt$");

    const listRes = await listAccounts("demo");
    expect(listRes.status).toBe(200);
    const list = await listRes.json();
    const account = list.accounts.find((row) => row.email === "sales@democo.com");
    expect(account).toBeTruthy();
    // Exactly the Task 8 UI contract — no password hash, no extras.
    expect(Object.keys(account).sort()).toEqual(
      ["createdAt", "email", "id", "lastLoginAt", "status"],
    );
    expect(account.lastLoginAt).toBeNull();
    expect(JSON.stringify(list)).not.toContain("scrypt$");

    // The created account can log in through the portal route.
    const loginRes = await portalLogin({ email: "sales@democo.com", password: PASSWORD });
    expect(loginRes.status).toBe(200);
  });

  it("rejects a duplicate email with 409 EMAIL_TAKEN (case-insensitive)", async () => {
    const first = await createAccount({ email: "ali@x.com", password: PASSWORD });
    expect(first.status).toBe(201);

    const duplicate = await createAccount({ email: "ALI@X.com", password: PASSWORD });
    expect(duplicate.status).toBe(409);
    const body = await duplicate.json();
    expect(body.error.code).toBe("EMAIL_TAKEN");
  });

  it("rejects a password shorter than 8 characters with 400 WEAK_PASSWORD", async () => {
    const res = await createAccount({ email: "short@x.com", password: "short" });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("WEAK_PASSWORD");

    // Nothing was created.
    const listRes = await listAccounts("demo");
    const list = await listRes.json();
    expect(list.accounts).toHaveLength(0);
  });

  it("rejects an invalid email with 400 VALIDATION_FAILED", async () => {
    const res = await createAccount({ email: "not-an-email", password: PASSWORD });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("VALIDATION_FAILED");
  });

  it("rejects an unknown tenant with 404 TENANT_NOT_FOUND", async () => {
    const res = await createAccount({ email: "ghost@x.com", password: PASSWORD }, "no-such-tenant");
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.code).toBe("TENANT_NOT_FOUND");
  });

  it("scopes the list to the requested tenant, using the tenant id as-is", async () => {
    createTenant({ id: "ACME-01", name: "Acme" });
    await createTenantUser({
      tenantId: "demo",
      email: "demo@x.com",
      passwordHash: await hashPassword(PASSWORD),
    });
    await createTenantUser({
      tenantId: "ACME-01",
      email: "acme@x.com",
      passwordHash: await hashPassword(PASSWORD),
    });

    const demoRes = await listAccounts("demo");
    const demoList = await demoRes.json();
    expect(demoList.accounts.map((row) => row.email)).toEqual(["demo@x.com"]);

    const acmeRes = await listAccounts("ACME-01");
    const acmeList = await acmeRes.json();
    expect(acmeList.accounts.map((row) => row.email)).toEqual(["acme@x.com"]);
  });
});

describe("admin tenant accounts — reset-password", () => {
  it("retires the old password and lets the new one log in", async () => {
    const createRes = await createAccount({ email: "pw@x.com", password: "OldSecret1!" });
    expect(createRes.status).toBe(201);
    const { account } = await createRes.json();

    const resetRes = await resetPassword(account.id, { password: "NewSecret1!" });
    expect(resetRes.status).toBe(200);
    expect((await resetRes.json()).ok).toBe(true);

    const oldLogin = await portalLogin({ email: "pw@x.com", password: "OldSecret1!" });
    expect(oldLogin.status).toBe(401);
    const oldBody = await oldLogin.json();
    expect(oldBody.error.code).toBe("INVALID_CREDENTIALS");

    const newLogin = await portalLogin({ email: "pw@x.com", password: "NewSecret1!" });
    expect(newLogin.status).toBe(200);
  });

  it("answers 404 ACCOUNT_NOT_FOUND for an unknown user", async () => {
    const res = await resetPassword("00000000-0000-4000-8000-000000000000", { password: PASSWORD });
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.code).toBe("ACCOUNT_NOT_FOUND");
  });

  it("answers 404 ACCOUNT_NOT_FOUND (not 400) for an unknown user with a short password", async () => {
    // Existence is checked before password strength: a non-existent user can
    // never answer 400 WEAK_PASSWORD.
    const res = await resetPassword("00000000-0000-4000-8000-000000000000", { password: "short" });
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.code).toBe("ACCOUNT_NOT_FOUND");
  });

  it("answers 400 WEAK_PASSWORD for an existing user with a short password", async () => {
    const createRes = await createAccount({ email: "weak@x.com", password: PASSWORD });
    expect(createRes.status).toBe(201);
    const { account } = await createRes.json();

    const res = await resetPassword(account.id, { password: "short" });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("WEAK_PASSWORD");
  });
});

describe("admin tenant accounts — set-status", () => {
  it("disables the account (login 401) and re-enables it", async () => {
    const createRes = await createAccount({ email: "toggle@x.com", password: PASSWORD });
    expect(createRes.status).toBe(201);
    const { account } = await createRes.json();

    const disableRes = await setStatus(account.id, { status: "disabled" });
    expect(disableRes.status).toBe(200);
    const disabled = await disableRes.json();
    expect(disabled.ok).toBe(true);
    expect(disabled.account.status).toBe("disabled");

    // Disabled accounts fail portal login with the same generic error as any
    // other failure — no enumeration.
    const lockedOut = await portalLogin({ email: "toggle@x.com", password: PASSWORD });
    expect(lockedOut.status).toBe(401);
    expect((await lockedOut.json()).error.code).toBe("INVALID_CREDENTIALS");

    const enableRes = await setStatus(account.id, { status: "active" });
    expect(enableRes.status).toBe(200);
    const enabled = await enableRes.json();
    expect(enabled.account.status).toBe("active");

    const backIn = await portalLogin({ email: "toggle@x.com", password: PASSWORD });
    expect(backIn.status).toBe(200);
  });

  it("rejects an unknown status value with 400 INVALID_STATUS", async () => {
    const createRes = await createAccount({ email: "status@x.com", password: PASSWORD });
    const { account } = await createRes.json();

    const res = await setStatus(account.id, { status: "paused" });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("INVALID_STATUS");
  });

  it("answers 404 ACCOUNT_NOT_FOUND for an unknown user", async () => {
    const res = await setStatus("00000000-0000-4000-8000-000000000000", { status: "disabled" });
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.code).toBe("ACCOUNT_NOT_FOUND");
  });
});

describe("admin tenant accounts — audit", () => {
  it("records an admin_audit_log row for every successful write", async () => {
    const createRes = await createAccount({ email: "audit@x.com", password: PASSWORD });
    expect(createRes.status).toBe(201);
    const { account } = await createRes.json();
    expect((await resetPassword(account.id, { password: "NewSecret1!" })).status).toBe(200);
    expect((await setStatus(account.id, { status: "disabled" })).status).toBe(200);

    const actions = await auditActions();
    expect(actions).toContain("account.create");
    expect(actions).toContain("account.reset-password");
    expect(actions).toContain("account.set-status");
  });

  it("does not audit failed writes", async () => {
    expect((await createAccount({ email: "nope@x.com", password: "short" })).status).toBe(400);

    const actions = await auditActions();
    expect(actions.filter((action) => action.startsWith("account."))).toHaveLength(0);
  });
});

describe("memory store — listTenantUsersByTenant ordering", () => {
  // Focused on the memory backend: the result must be oldest-first by
  // created_at (mirroring the PostgreSQL ORDER BY created_at ASC) even when
  // insertion order is reversed.
  afterEach(() => {
    memoryStoreState.tenant_users.length = 0;
  });

  it("returns users oldest-first even when insertion order is reversed", () => {
    memoryStoreState.tenant_users.push(
      {
        id: "newer-user",
        tenant_id: "demo",
        email: "newer@x.com",
        password_hash: "hash-newer",
        role: "owner",
        status: "active",
        created_at: new Date("2026-01-02T00:00:00.000Z"),
        last_login_at: null,
      },
      {
        id: "older-user",
        tenant_id: "demo",
        email: "older@x.com",
        password_hash: "hash-older",
        role: "owner",
        status: "active",
        created_at: new Date("2026-01-01T00:00:00.000Z"),
        last_login_at: null,
      },
    );

    const rows = listTenantUsersByTenant("demo");
    expect(rows.map((row) => row.id)).toEqual(["older-user", "newer-user"]);
    expect(rows.map((row) => row.createdAt)).toEqual([
      "2026-01-01T00:00:00.000Z",
      "2026-01-02T00:00:00.000Z",
    ]);
  });
});
