import { describe, it, expect, vi, afterEach } from "vitest";
import crypto from "node:crypto";

describe("lib/portal-auth — portal session primitives", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.useRealTimers();
    vi.resetModules();
  });

  function setEnvAndReload(envOverrides) {
    process.env = { ...originalEnv };
    for (const [key, value] of Object.entries(envOverrides)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    vi.resetModules();
    return import("../lib/portal-auth.js");
  }

  function createStubRes() {
    const calls = { cookie: [], clearCookie: [] };
    return {
      calls,
      cookie(name, value, options) {
        calls.cookie.push({ name, value, options });
      },
      clearCookie(name, options) {
        calls.clearCookie.push({ name, options });
      },
    };
  }

  describe("hashPassword / verifyPassword", () => {
    it("verifies a password against its own hash", async () => {
      const { hashPassword, verifyPassword } = await setEnvAndReload({});

      const hash = await hashPassword("correct horse battery staple");

      expect(hash).toMatch(/^scrypt\$16384\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
      await expect(verifyPassword("correct horse battery staple", hash)).resolves.toBe(true);
    });

    it("rejects a wrong password", async () => {
      const { hashPassword, verifyPassword } = await setEnvAndReload({});

      const hash = await hashPassword("correct horse battery staple");

      await expect(verifyPassword("wrong password", hash)).resolves.toBe(false);
    });

    it("produces a different hash for the same password each time (random salt)", async () => {
      const { hashPassword } = await setEnvAndReload({});

      const first = await hashPassword("same-password");
      const second = await hashPassword("same-password");

      expect(first).not.toBe(second);
    });

    it.each([
      ["empty string", ""],
      ["random text", "not-a-scrypt-hash"],
      ["wrong scheme", "bcrypt$16384$8$1$c2FsdA==$aGFzaA=="],
      ["missing parts", "scrypt$16384$8$1$c2FsdA=="],
      ["non-numeric cost", "scrypt$abc$8$1$c2FsdA==$aGFzaA=="],
      ["empty hash part", "scrypt$16384$8$1$c2FsdA==$"],
      ["garbage base64", "scrypt$16384$8$1$$$"],
      ["absurd memory cost", "scrypt$268435456$8$1$c2FsdA==$aGFzaA=="],
    ])("resolves false without throwing for malformed stored value: %s", async (_label, stored) => {
      const { verifyPassword } = await setEnvAndReload({});

      await expect(verifyPassword("any-password", stored)).resolves.toBe(false);
    });

    it("resolves false for non-string stored values", async () => {
      const { verifyPassword } = await setEnvAndReload({});

      await expect(verifyPassword("any-password", null)).resolves.toBe(false);
      await expect(verifyPassword("any-password", undefined)).resolves.toBe(false);
      await expect(verifyPassword("any-password", 12345)).resolves.toBe(false);
      await expect(verifyPassword("any-password", { hash: "nope" })).resolves.toBe(false);
    });

    it("resolves false for a non-string password", async () => {
      const { hashPassword, verifyPassword } = await setEnvAndReload({});

      const hash = await hashPassword("correct horse battery staple");

      await expect(verifyPassword(undefined, hash)).resolves.toBe(false);
      await expect(verifyPassword(42, hash)).resolves.toBe(false);
    });
  });

  describe("session tokens", () => {
    const tenantUser = { id: "tenant-user-1", tenantId: "tenant-1" };

    it("roundtrips a token back to its tenant user identity", async () => {
      const { createSessionToken, verifySessionToken } = await setEnvAndReload({});

      const token = createSessionToken(tenantUser);

      expect(verifySessionToken(token)).toEqual({
        tenantUserId: "tenant-user-1",
        tenantId: "tenant-1",
      });
    });

    it("mints a base64url payload with an HMAC-SHA256 signature", async () => {
      const { createSessionToken, getPortalSessionSecret } = await setEnvAndReload({});

      const token = createSessionToken(tenantUser);
      const [encoded, sig] = token.split(".");
      expect(encoded).toBeTruthy();
      expect(sig).toBeTruthy();
      // base64url alphabet only
      expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(sig).toMatch(/^[A-Za-z0-9_-]+$/);

      const expectedSig = crypto
        .createHmac("sha256", getPortalSessionSecret())
        .update(encoded)
        .digest("base64url");
      expect(sig).toBe(expectedSig);
    });

    it("embeds the session version and issued-at in the payload", async () => {
      const { createSessionToken } = await setEnvAndReload({ PORTAL_SESSION_VERSION: "7" });

      const token = createSessionToken(tenantUser);
      const [encoded] = token.split(".");
      const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));

      expect(payload.v).toBe("7");
      expect(payload.tenantUserId).toBe("tenant-user-1");
      expect(payload.tenantId).toBe("tenant-1");
      expect(payload.iat).toBeTypeOf("number");
    });

    it("returns null when one payload character is flipped", async () => {
      const { createSessionToken, verifySessionToken } = await setEnvAndReload({});

      const token = createSessionToken(tenantUser);
      const [encoded, sig] = token.split(".");
      const flipped = (encoded[0] === "e" ? "f" : "e") + encoded.slice(1);

      expect(verifySessionToken(`${flipped}.${sig}`)).toBeNull();
    });

    it("returns null when the signature is flipped", async () => {
      const { createSessionToken, verifySessionToken } = await setEnvAndReload({});

      const token = createSessionToken(tenantUser);
      const [encoded, sig] = token.split(".");
      const flippedSig = (sig[0] === "A" ? "B" : "A") + sig.slice(1);

      expect(verifySessionToken(`${encoded}.${flippedSig}`)).toBeNull();
    });

    it("returns null for malformed or missing tokens", async () => {
      const { verifySessionToken } = await setEnvAndReload({});

      expect(verifySessionToken("")).toBeNull();
      expect(verifySessionToken("no-dot-here")).toBeNull();
      expect(verifySessionToken("a.b")).toBeNull();
      expect(verifySessionToken(null)).toBeNull();
      expect(verifySessionToken(undefined)).toBeNull();
      expect(verifySessionToken(42)).toBeNull();
    });

    it("returns null for an expired token", async () => {
      vi.useFakeTimers();
      const now = Date.now();
      vi.setSystemTime(now);
      const { createSessionToken, verifySessionToken } = await setEnvAndReload({});

      const token = createSessionToken(tenantUser);
      vi.setSystemTime(now + 8 * 24 * 60 * 60 * 1000); // session max age is 7 days

      expect(verifySessionToken(token)).toBeNull();
    });

    it("rejects a token minted under an older portal session version", async () => {
      const { createSessionToken } = await setEnvAndReload({ PORTAL_SESSION_VERSION: "1" });
      const token = createSessionToken(tenantUser);

      const { verifySessionToken } = await setEnvAndReload({ PORTAL_SESSION_VERSION: "2" });

      expect(verifySessionToken(token)).toBeNull();
    });

    it("rejects a token minted with a different secret", async () => {
      const { createSessionToken } = await setEnvAndReload({
        PORTAL_SESSION_SECRET: "secret-one-0123456789abcdef",
      });
      const token = createSessionToken(tenantUser);

      const { verifySessionToken } = await setEnvAndReload({
        PORTAL_SESSION_SECRET: "secret-two-0123456789abcdef",
      });

      expect(verifySessionToken(token)).toBeNull();
    });
  });

  describe("getPortalSessionSecret", () => {
    it("uses PORTAL_SESSION_SECRET when set", async () => {
      const { getPortalSessionSecret } = await setEnvAndReload({
        PORTAL_SESSION_SECRET: "explicit-portal-secret",
        ADMIN_SESSION_SECRET: "admin-secret",
      });

      expect(getPortalSessionSecret()).toBe("explicit-portal-secret");
    });

    it("falls back to a key derived from ADMIN_SESSION_SECRET", async () => {
      const { getPortalSessionSecret } = await setEnvAndReload({
        PORTAL_SESSION_SECRET: undefined,
        ADMIN_SESSION_SECRET: "test-session-secret-with-enough-entropy",
      });

      const expected = `derived:${crypto
        .createHash("sha256")
        .update("test-session-secret-with-enough-entropy:portal")
        .digest("hex")}`;
      expect(getPortalSessionSecret()).toBe(expected);
    });

    it("derives a different fallback per admin secret", async () => {
      const first = await setEnvAndReload({
        PORTAL_SESSION_SECRET: undefined,
        ADMIN_SESSION_SECRET: "first-admin-secret",
      });
      const firstSecret = first.getPortalSessionSecret();

      const second = await setEnvAndReload({
        PORTAL_SESSION_SECRET: undefined,
        ADMIN_SESSION_SECRET: "second-admin-secret",
      });
      const secondSecret = second.getPortalSessionSecret();

      expect(firstSecret).not.toBe(secondSecret);
    });
  });

  describe("cookies", () => {
    it("uses the __Host- prefixed cookie name in production", async () => {
      const { getPortalCookieName } = await setEnvAndReload({ NODE_ENV: "production" });

      expect(getPortalCookieName()).toBe("__Host-ys_portal");
    });

    it("uses the plain cookie name outside production", async () => {
      const { getPortalCookieName } = await setEnvAndReload({ NODE_ENV: "development" });

      expect(getPortalCookieName()).toBe("ys_portal");
    });

    it("sets the session cookie with HttpOnly, SameSite=Lax, Path=/ and Secure in production", async () => {
      const { setSessionCookie, getPortalCookieName } = await setEnvAndReload({
        NODE_ENV: "production",
      });
      const res = createStubRes();

      setSessionCookie(res, "token-value");

      expect(res.calls.cookie).toHaveLength(1);
      const { name, value, options } = res.calls.cookie[0];
      expect(name).toBe(getPortalCookieName());
      expect(name).toBe("__Host-ys_portal");
      expect(value).toBe("token-value");
      expect(options.httpOnly).toBe(true);
      expect(options.sameSite).toBe("lax");
      expect(options.secure).toBe(true);
      expect(options.path).toBe("/");
      expect(options.maxAge).toBe(7 * 24 * 60 * 60 * 1000);
    });

    it("sets the session cookie without Secure outside production", async () => {
      const { setSessionCookie } = await setEnvAndReload({ NODE_ENV: "development" });
      const res = createStubRes();

      setSessionCookie(res, "token-value");

      const { name, options } = res.calls.cookie[0];
      expect(name).toBe("ys_portal");
      expect(options.httpOnly).toBe(true);
      expect(options.sameSite).toBe("lax");
      expect(options.secure).toBe(false);
      expect(options.path).toBe("/");
    });

    it("clears the session cookie by name", async () => {
      const { clearSessionCookie, getPortalCookieName } = await setEnvAndReload({
        NODE_ENV: "development",
      });
      const res = createStubRes();

      clearSessionCookie(res);

      expect(res.calls.clearCookie).toHaveLength(1);
      expect(res.calls.clearCookie[0].name).toBe(getPortalCookieName());
    });

    it("clears the session cookie with HttpOnly, SameSite=Lax, Path=/ and Secure in production", async () => {
      // The delete Set-Cookie must mirror setSessionCookie: browsers reject a
      // Set-Cookie without Secure for __Host- prefixed names, which would
      // make the deletion (logout/expiry clearing) silently fail.
      const { clearSessionCookie, getPortalCookieName } = await setEnvAndReload({
        NODE_ENV: "production",
      });
      const res = createStubRes();

      clearSessionCookie(res);

      expect(res.calls.clearCookie).toHaveLength(1);
      const { name, options } = res.calls.clearCookie[0];
      expect(name).toBe(getPortalCookieName());
      expect(name).toBe("__Host-ys_portal");
      expect(options.httpOnly).toBe(true);
      expect(options.sameSite).toBe("lax");
      expect(options.secure).toBe(true);
      expect(options.path).toBe("/");
    });

    it("clears the session cookie without Secure outside production", async () => {
      const { clearSessionCookie } = await setEnvAndReload({ NODE_ENV: "development" });
      const res = createStubRes();

      clearSessionCookie(res);

      const { name, options } = res.calls.clearCookie[0];
      expect(name).toBe("ys_portal");
      expect(options.httpOnly).toBe(true);
      expect(options.sameSite).toBe("lax");
      expect(options.secure).toBe(false);
      expect(options.path).toBe("/");
    });
  });
});
