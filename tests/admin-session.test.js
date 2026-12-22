import { describe, it, expect, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

describe("lib/admin — session cookie and version", () => {
  const originalEnv = { ...process.env };

  function setEnvAndReload(envOverrides) {
    process.env = { ...originalEnv, ...envOverrides };
    vi.resetModules();
    return import("../lib/admin.js");
  }

  it("issues a __Host- prefixed cookie in production", async () => {
    const { getAdminCookieName } = await setEnvAndReload({
      NODE_ENV: "production",
      ADMIN_SESSION_SECRET: "test-session-secret-with-enough-entropy",
      ADMIN_SESSION_VERSION: "1",
      ADMIN_PASSWORD: "admin",
    });
    expect(getAdminCookieName()).toBe("__Host-ys_ai_admin");
  });

  it("uses legacy cookie name in development", async () => {
    const { getAdminCookieName, LEGACY_ADMIN_COOKIE_NAME } = await setEnvAndReload({
      NODE_ENV: "development",
      ADMIN_SESSION_SECRET: "test-session-secret-with-enough-entropy",
      ADMIN_SESSION_VERSION: "1",
      ADMIN_PASSWORD: "admin",
    });
    expect(getAdminCookieName()).toBe("ys_ai_admin");
    expect(LEGACY_ADMIN_COOKIE_NAME).toBe("ys_ai_admin");
  });

  it("rejects a session minted with an older session version", async () => {
    const { createSessionToken } = await setEnvAndReload({
      NODE_ENV: "development",
      ADMIN_SESSION_SECRET: "test-session-secret-with-enough-entropy",
      ADMIN_SESSION_VERSION: "2",
      ADMIN_PASSWORD: "admin",
    });
    const token = createSessionToken();
    const { verifySessionToken } = await setEnvAndReload({
      NODE_ENV: "development",
      ADMIN_SESSION_SECRET: "test-session-secret-with-enough-entropy",
      ADMIN_SESSION_VERSION: "3",
      ADMIN_PASSWORD: "admin",
    });
    expect(verifySessionToken(token)).toBe(false);
  });

  it("accepts a session minted with the current session version", async () => {
    const { createSessionToken, verifySessionToken } = await setEnvAndReload({
      NODE_ENV: "development",
      ADMIN_SESSION_SECRET: "test-session-secret-with-enough-entropy",
      ADMIN_SESSION_VERSION: "1",
      ADMIN_PASSWORD: "admin",
    });
    const token = createSessionToken();
    expect(verifySessionToken(token)).toBe(true);
  });

  it("rejects a session with an invalid format", async () => {
    const { verifySessionToken } = await setEnvAndReload({
      NODE_ENV: "development",
      ADMIN_SESSION_SECRET: "test-session-secret-with-enough-entropy",
      ADMIN_SESSION_VERSION: "1",
      ADMIN_PASSWORD: "admin",
    });
    expect(verifySessionToken("invalid")).toBe(false);
    expect(verifySessionToken("not.a.token")).toBe(false);
  });

  function createStubRes() {
    const calls = { clearCookie: [] };
    return {
      calls,
      clearCookie(name, options) {
        calls.clearCookie.push({ name, options });
      },
    };
  }

  it("clears the admin cookie with production attributes (Secure, SameSite=None, HttpOnly, Path=/)", async () => {
    // The delete Set-Cookie must mirror setSessionCookie: browsers reject a
    // Set-Cookie without Secure for __Host- prefixed names, which would make
    // the deletion (logout/expiry clearing) silently fail.
    const { clearSessionCookie, LEGACY_ADMIN_COOKIE_NAME } = await setEnvAndReload({
      NODE_ENV: "production",
      ADMIN_SESSION_SECRET: "test-session-secret-with-enough-entropy",
      ADMIN_SESSION_VERSION: "1",
      ADMIN_PASSWORD: "admin",
    });
    const res = createStubRes();

    clearSessionCookie(res);

    // Both the current (__Host-) and the legacy cookie names are cleared.
    expect(res.calls.clearCookie).toHaveLength(2);
    const current = res.calls.clearCookie.find((c) => c.name === "__Host-ys_ai_admin");
    const legacy = res.calls.clearCookie.find((c) => c.name === LEGACY_ADMIN_COOKIE_NAME);
    expect(current).toBeTruthy();
    expect(legacy).toBeTruthy();
    for (const entry of [current, legacy]) {
      expect(entry.options.httpOnly).toBe(true);
      expect(entry.options.secure).toBe(true);
      expect(entry.options.sameSite).toBe("none");
      expect(entry.options.path).toBe("/");
    }
  });

  it("clears the admin cookie without Secure outside production", async () => {
    const { clearSessionCookie } = await setEnvAndReload({
      NODE_ENV: "development",
      ADMIN_SESSION_SECRET: "test-session-secret-with-enough-entropy",
      ADMIN_SESSION_VERSION: "1",
      ADMIN_PASSWORD: "admin",
    });
    const res = createStubRes();

    clearSessionCookie(res);

    expect(res.calls.clearCookie).toHaveLength(2);
    for (const entry of res.calls.clearCookie) {
      expect(entry.options.httpOnly).toBe(true);
      expect(entry.options.secure).toBe(false);
      expect(entry.options.sameSite).toBe("lax");
      expect(entry.options.path).toBe("/");
    }
  });
});