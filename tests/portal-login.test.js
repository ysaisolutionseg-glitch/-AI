import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app, portalLoginStore } from "../src/server.js";
import { createTenantUser, resetMockDb, setTenantUserStatus } from "./helpers/mock-db.js";
import { getPortalCookieName, hashPassword } from "../lib/portal-auth.js";
import { getAdminCookieName } from "../lib/admin.js";

const PASSWORD = "Secret123!";

let server;
let baseUrl;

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
});

afterEach(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

async function seedTenantUser(email, password = PASSWORD) {
  const passwordHash = await hashPassword(password);
  return createTenantUser({ tenantId: "demo", email, passwordHash });
}

function portalLogin(body) {
  return fetch(`${baseUrl}/api/portal/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function portalChangePassword(body, cookie) {
  return fetch(`${baseUrl}/api/portal/change-password`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify(body),
  });
}

function firstCookie(res) {
  return (res.headers.get("set-cookie") || "").split(";")[0];
}

async function adminLoginCookie() {
  const res = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "admin" }),
  });
  expect(res.status).toBe(200);
  return firstCookie(res);
}

describe("portal login", () => {
  it("(a) logs in a seeded user, sets the portal cookie and returns the user without the hash", async () => {
    const user = await seedTenantUser("ali@x.com");

    const res = await portalLogin({ email: "ali@x.com", password: PASSWORD });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.user).toEqual({ email: "ali@x.com", tenantId: "demo" });
    // The password hash must never leak into the response.
    expect(JSON.stringify(body)).not.toContain(user.passwordHash);

    const setCookie = res.headers.get("set-cookie") || "";
    expect(setCookie).toContain(`${getPortalCookieName()}=`);
    expect(setCookie).toContain("HttpOnly");
  });

  it("(b) returns an identical 401 for an unknown email and a wrong password", async () => {
    await seedTenantUser("ali@x.com");

    const unknownRes = await portalLogin({ email: "nobody@x.com", password: "Whatever123!" });
    const wrongRes = await portalLogin({ email: "ali@x.com", password: "WrongPassword1!" });

    expect(unknownRes.status).toBe(401);
    expect(wrongRes.status).toBe(401);

    const unknownBody = await unknownRes.json();
    const wrongBody = await wrongRes.json();
    expect(unknownBody).toEqual(wrongBody);
    expect(unknownBody.error.code).toBe("INVALID_CREDENTIALS");
  });

  it('(c) logs in " Ali@X.COM " as the same account as ali@x.com', async () => {
    await seedTenantUser("ali@x.com");

    const res = await portalLogin({ email: "  Ali@X.COM  ", password: PASSWORD });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.user).toEqual({ email: "ali@x.com", tenantId: "demo" });
  });

  it("(d) locks the IP out with 429 PORTAL_LOCKED after 5 failed attempts", async () => {
    await seedTenantUser("ali@x.com");

    const statuses = [];
    for (let i = 0; i < 6; i += 1) {
      const res = await portalLogin({ email: "ali@x.com", password: `WrongPassword${i}!` });
      statuses.push(res.status);
    }
    // First 5 failures are 401, then 429 for lockout
    expect(statuses.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(statuses[5]).toBe(429);

    // Even the correct password is locked out until the window passes.
    const locked = await portalLogin({ email: "ali@x.com", password: PASSWORD });
    expect(locked.status).toBe(429);
    const body = await locked.json();
    expect(body.error.code).toBe("PORTAL_LOCKED");
    expect(body.error.retryAfterSeconds).toBeGreaterThan(0);
    expect(body.error.retryAfterSeconds).toBeLessThanOrEqual(900);
  });

  it('(e) rejects a status:"disabled" user even with the correct password', async () => {
    const user = await seedTenantUser("disabled@x.com");
    await setTenantUserStatus(user.id, "disabled");

    const res = await portalLogin({ email: "disabled@x.com", password: PASSWORD });

    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.code).toBe("INVALID_CREDENTIALS");
  });
});

describe("portal session namespace", () => {
  it("(f) rejects a portal route that carries only the admin cookie", async () => {
    const adminCookie = await adminLoginCookie();

    const res = await portalChangePassword(
      { currentPassword: PASSWORD, newPassword: "NewSecret1!" },
      adminCookie,
    );

    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.code).toBe("PORTAL_AUTH_REQUIRED");
  });

  it("(g) portal logout clears the portal cookie but leaves the admin cookie untouched", async () => {
    await seedTenantUser("ali@x.com");
    const adminCookie = await adminLoginCookie();

    const loginRes = await portalLogin({ email: "ali@x.com", password: PASSWORD });
    expect(loginRes.status).toBe(200);
    const portalCookie = firstCookie(loginRes);
    expect(portalCookie).toContain(`${getPortalCookieName()}=`);

    const logoutRes = await fetch(`${baseUrl}/api/portal/logout`, {
      method: "POST",
      headers: { cookie: `${adminCookie}; ${portalCookie}` },
    });
    expect(logoutRes.status).toBe(200);

    // The portal cookie is cleared (empty value, expired)...
    const setCookies = logoutRes.headers.getSetCookie();
    const portalClear = setCookies.find((cookie) =>
      cookie.startsWith(`${getPortalCookieName()}=`),
    );
    expect(portalClear).toBeTruthy();
    expect(portalClear).toContain("Expires=Thu, 01 Jan 1970");
    // ...and the portal logout never touches the admin cookie.
    expect(setCookies.some((cookie) => cookie.startsWith(`${getAdminCookieName()}=`))).toBe(
      false,
    );

    // The admin session survives the portal logout.
    const adminHealth = await fetch(`${baseUrl}/api/admin/health`, {
      headers: { cookie: adminCookie },
    });
    expect(adminHealth.status).toBe(200);
  });
});

describe("portal change-password", () => {
  it("(h) requires the current password and retires the old one", async () => {
    await seedTenantUser("pw@x.com", "OldSecret1!");

    const loginRes = await portalLogin({ email: "pw@x.com", password: "OldSecret1!" });
    expect(loginRes.status).toBe(200);
    const portalCookie = firstCookie(loginRes);

    // Wrong current password -> 400
    const wrongRes = await portalChangePassword(
      { currentPassword: "WrongCurrent1!", newPassword: "NewSecret1!" },
      portalCookie,
    );
    expect(wrongRes.status).toBe(400);

    // Correct current password -> 200
    const okRes = await portalChangePassword(
      { currentPassword: "OldSecret1!", newPassword: "NewSecret1!" },
      portalCookie,
    );
    expect(okRes.status).toBe(200);

    // Old password stops working; the new one works.
    const oldLogin = await portalLogin({ email: "pw@x.com", password: "OldSecret1!" });
    expect(oldLogin.status).toBe(401);
    const newLogin = await portalLogin({ email: "pw@x.com", password: "NewSecret1!" });
    expect(newLogin.status).toBe(200);
  });

  it("rejects a new password shorter than 8 characters", async () => {
    await seedTenantUser("pw@x.com", "OldSecret1!");
    const loginRes = await portalLogin({ email: "pw@x.com", password: "OldSecret1!" });
    expect(loginRes.status).toBe(200);
    const portalCookie = firstCookie(loginRes);

    const res = await portalChangePassword(
      { currentPassword: "OldSecret1!", newPassword: "short" },
      portalCookie,
    );
    expect(res.status).toBe(400);
  });

  it("treats passwords as opaque strings — a trailing space is part of the password", async () => {
    await seedTenantUser("ws@x.com", "OldSecret1!");
    const loginRes = await portalLogin({ email: "ws@x.com", password: "OldSecret1!" });
    expect(loginRes.status).toBe(200);
    const portalCookie = firstCookie(loginRes);

    // Raw length 11 >= 8: accepted, and the trailing space is stored as-is.
    const changeRes = await portalChangePassword(
      { currentPassword: "OldSecret1!", newPassword: "NewSecret1! " },
      portalCookie,
    );
    expect(changeRes.status).toBe(200);

    // The exact string (with the trailing space) logs in...
    const exactLogin = await portalLogin({ email: "ws@x.com", password: "NewSecret1! " });
    expect(exactLogin.status).toBe(200);

    // ...the same string without the space does not — nothing is trimmed.
    const trimmedLogin = await portalLogin({ email: "ws@x.com", password: "NewSecret1!" });
    expect(trimmedLogin.status).toBe(401);
    expect((await trimmedLogin.json()).error.code).toBe("INVALID_CREDENTIALS");
  });

  it("validates the RAW password length — a trailing space counts toward 8", async () => {
    await seedTenantUser("raw@x.com", "OldSecret1!");
    const loginRes = await portalLogin({ email: "raw@x.com", password: "OldSecret1!" });
    expect(loginRes.status).toBe(200);
    const portalCookie = firstCookie(loginRes);

    // Raw 7 characters: rejected (WEAK_PASSWORD).
    const shortRes = await portalChangePassword(
      { currentPassword: "OldSecret1!", newPassword: "1234567" },
      portalCookie,
    );
    expect(shortRes.status).toBe(400);
    expect((await shortRes.json()).error.code).toBe("WEAK_PASSWORD");

    // Raw 8 characters (trailing space): accepted — the space is part of the
    // password, consistent with admin create/reset and portal login.
    const okRes = await portalChangePassword(
      { currentPassword: "OldSecret1!", newPassword: "1234567 " },
      portalCookie,
    );
    expect(okRes.status).toBe(200);
  });
});

describe("portal session — invalid cookie handling", () => {
  it("rejects a forged portal cookie with 401 and clears the dead cookie", async () => {
    const res = await fetch(`${baseUrl}/api/portal/leads`, {
      headers: { cookie: "ys_portal=bogus.token" },
    });

    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.code).toBe("PORTAL_AUTH_REQUIRED");

    // The invalid cookie was present, so the response must clear it.
    const setCookies = res.headers.getSetCookie();
    const cleared = setCookies.find((cookie) =>
      cookie.startsWith(`${getPortalCookieName()}=`),
    );
    expect(cleared).toBeTruthy();
    expect(cleared).toContain("Expires=Thu, 01 Jan 1970");
  });

  it("a valid session cookie still reaches protected routes", async () => {
    await seedTenantUser("ali@x.com");
    const loginRes = await portalLogin({ email: "ali@x.com", password: PASSWORD });
    expect(loginRes.status).toBe(200);
    const portalCookie = firstCookie(loginRes);

    const res = await fetch(`${baseUrl}/api/portal/leads`, {
      headers: { cookie: portalCookie },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ leads: [], total: 0 });
  });
});

describe("tenant user data layer", () => {
  it("(i) rejects a duplicate email — trimmed and case-normalized — with EMAIL_TAKEN", async () => {
    // The real db-service module (memory fallback) — this file mocks it for
    // the server routes, so import the actual implementation here.
    const db = await vi.importActual("../lib/db-service.js");

    await db.createTenantUser({ tenantId: "demo", email: "ali@x.com", passwordHash: "hash-one" });

    await expect(
      db.createTenantUser({ tenantId: "demo", email: " Ali@X.COM ", passwordHash: "hash-two" }),
    ).rejects.toThrow("EMAIL_TAKEN");

    const stored = await db.getTenantUserByEmail("ALI@x.com");
    expect(stored).not.toBeNull();
    expect(stored.email).toBe("ali@x.com");
  });
});