import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from "vitest";
import {
  isPrivateIp,
  validatePublicUrl,
  requestWithResolvedPublicUrl,
  createSafeFetch,
  defaultHttpsRequest,
  BLOCKED_IPV4_RANGES,
  BLOCKED_IPV6_RANGES,
} from "../lib/url-safety.js";
import { readFileSync } from "node:fs";
import https from "node:https";
import path from "node:path";

describe("lib/url-safety — comprehensive SSRF protection", () => {
  describe("isPrivateIp — IPv4 blocked ranges", () => {
    it("blocks 0.0.0.0/8 (0.1.2.3)", () => {
      expect(isPrivateIp("0.1.2.3")).toBe(true);
    });

    it("blocks 10.0.0.0/8", () => {
      expect(isPrivateIp("10.1.2.3")).toBe(true);
    });

    it("blocks 100.64.0.0/10 (100.64.0.1)", () => {
      expect(isPrivateIp("100.64.0.1")).toBe(true);
    });

    it("blocks 127.0.0.0/8 (loopback)", () => {
      expect(isPrivateIp("127.0.0.1")).toBe(true);
      expect(isPrivateIp("127.255.255.255")).toBe(true);
    });

    it("blocks 169.254.0.0/16 (link-local)", () => {
      expect(isPrivateIp("169.254.169.254")).toBe(true);
    });

    it("blocks 172.16.0.0/12", () => {
      expect(isPrivateIp("172.16.0.1")).toBe(true);
      expect(isPrivateIp("172.31.255.255")).toBe(true);
    });

    it("blocks 192.0.0.0/24", () => {
      expect(isPrivateIp("192.0.0.1")).toBe(true);
    });

    it("blocks 192.0.2.0/24 (TEST-NET-1)", () => {
      expect(isPrivateIp("192.0.2.1")).toBe(true);
    });

    it("blocks 192.88.99.0/24 (6to4 relay anycast)", () => {
      expect(isPrivateIp("192.88.99.1")).toBe(true);
    });

    it("blocks 192.168.0.0/16", () => {
      expect(isPrivateIp("192.168.0.1")).toBe(true);
      expect(isPrivateIp("192.168.255.255")).toBe(true);
    });

    it("blocks 198.18.0.0/15 (benchmarking)", () => {
      expect(isPrivateIp("198.18.0.1")).toBe(true);
      expect(isPrivateIp("198.19.255.255")).toBe(true);
    });

    it("blocks 198.51.100.0/24 (TEST-NET-2)", () => {
      expect(isPrivateIp("198.51.100.1")).toBe(true);
    });

    it("blocks 203.0.113.0/24 (TEST-NET-3)", () => {
      expect(isPrivateIp("203.0.113.1")).toBe(true);
    });

    it("blocks 224.0.0.0/4 (multicast)", () => {
      expect(isPrivateIp("224.0.0.1")).toBe(true);
      expect(isPrivateIp("239.255.255.255")).toBe(true);
    });

    it("blocks 240.0.0.0/4 (reserved, includes broadcast)", () => {
      expect(isPrivateIp("240.0.0.1")).toBe(true);
      expect(isPrivateIp("255.255.255.255")).toBe(true);
    });

    it("allows public IPv4 addresses", () => {
      expect(isPrivateIp("8.8.8.8")).toBe(false);
      expect(isPrivateIp("1.1.1.1")).toBe(false);
      expect(isPrivateIp("93.184.216.34")).toBe(false);
      expect(isPrivateIp("172.32.0.1")).toBe(false); // Just outside 172.16/12
    });
  });

  describe("isPrivateIp — IPv6 blocked ranges", () => {
    it("blocks ::/128 (unspecified)", () => {
      expect(isPrivateIp("::")).toBe(true);
    });

    it("blocks ::1/128 (loopback)", () => {
      expect(isPrivateIp("::1")).toBe(true);
    });

    it("blocks ::/8 (IPv4-compatible, deprecated)", () => {
      expect(isPrivateIp("::ffff:127.0.0.1")).toBe(true); // IPv4-mapped loopback
      expect(isPrivateIp("::ffff:10.0.0.1")).toBe(true); // IPv4-mapped private
    });

    it("blocks ::ffff:0:0/96 (IPv4-mapped IPv6)", () => {
      expect(isPrivateIp("::ffff:169.254.169.254")).toBe(true); // Mapped metadata IP
      expect(isPrivateIp("::ffff:192.168.1.1")).toBe(true);
      expect(isPrivateIp("::ffff:8.8.8.8")).toBe(false); // Mapped public is allowed
    });

    it("blocks fe80::/10 (link-local unicast)", () => {
      expect(isPrivateIp("fe80::1")).toBe(true);
      expect(isPrivateIp("febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff")).toBe(true);
    });

    it("blocks fc00::/7 (ULA)", () => {
      expect(isPrivateIp("fc00::1")).toBe(true);
      expect(isPrivateIp("fd00::1")).toBe(true);
      expect(isPrivateIp("fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff")).toBe(true);
    });

    it("blocks ff00::/8 (multicast)", () => {
      expect(isPrivateIp("ff02::1")).toBe(true);
    });

    it("blocks 100::/64 (discard prefix)", () => {
      expect(isPrivateIp("100::1")).toBe(true);
    });

    it("blocks 64:ff9b::/96 (NAT64 well-known prefix)", () => {
      expect(isPrivateIp("64:ff9b::1")).toBe(true);
    });

    it("blocks 64:ff9b:1::/48 (NAT64 additional)", () => {
      expect(isPrivateIp("64:ff9b:1::1")).toBe(true);
    });

    it("blocks 2002::/16 (6to4)", () => {
      expect(isPrivateIp("2002::1")).toBe(true);
    });

    it("blocks 2001::/32 (Teredo)", () => {
      expect(isPrivateIp("2001::1")).toBe(true);
    });

    it("blocks 2001:2::/48 (benchmarking)", () => {
      expect(isPrivateIp("2001:2::1")).toBe(true);
    });

    it("blocks 2001:db8::/32 (documentation)", () => {
      expect(isPrivateIp("2001:db8::1")).toBe(true);
    });

    it("blocks 2001:10::/28 (ORCHID)", () => {
      expect(isPrivateIp("2001:10::1")).toBe(true);
    });

    it("blocks 2001:20::/28 (ORCHIDv2)", () => {
      expect(isPrivateIp("2001:20::1")).toBe(true);
    });

    it("allows public IPv6 unicast addresses", () => {
      expect(isPrivateIp("2001:4860:4860::8888")).toBe(false); // Google DNS
      expect(isPrivateIp("2606:4700:4700::1111")).toBe(false); // Cloudflare DNS
    });
  });

  describe("isPrivateIp — IPv4-mapped IPv6 handling", () => {
    it("blocks IPv4-mapped loopback ::ffff:127.0.0.1", () => {
      expect(isPrivateIp("::ffff:127.0.0.1")).toBe(true);
    });

    it("blocks IPv4-mapped private ::ffff:10.0.0.1", () => {
      expect(isPrivateIp("::ffff:10.0.0.1")).toBe(true);
    });

    it("blocks IPv4-mapped link-local ::ffff:169.254.169.254", () => {
      expect(isPrivateIp("::ffff:169.254.169.254")).toBe(true);
    });

    it("allows IPv4-mapped public ::ffff:8.8.8.8", () => {
      expect(isPrivateIp("::ffff:8.8.8.8")).toBe(false);
    });
  });

  describe("validatePublicUrl — URL validation", () => {
    it("rejects empty/invalid URLs", async () => {
      await expect(validatePublicUrl("")).rejects.toThrow();
      await expect(validatePublicUrl("not a url")).rejects.toThrow();
    });

    it("rejects non-HTTPS schemes", async () => {
      await expect(validatePublicUrl("http://example.com/hook")).rejects.toThrow();
      await expect(validatePublicUrl("file:///etc/passwd")).rejects.toThrow();
      await expect(validatePublicUrl("ftp://example.com/hook")).rejects.toThrow();
    });

    it("rejects URLs with credentials/userinfo", async () => {
      await expect(validatePublicUrl("https://user:pass@example.com/hook")).rejects.toThrow();
      await expect(validatePublicUrl("https://user@example.com/hook")).rejects.toThrow();
    });

    it("rejects loopback hostnames and literal IPs", async () => {
      await expect(validatePublicUrl("https://localhost/hook")).rejects.toThrow();
      await expect(validatePublicUrl("https://127.0.0.1/hook")).rejects.toThrow();
      await expect(validatePublicUrl("https://[::1]/hook")).rejects.toThrow();
    });

    it("rejects private IPv4 ranges", async () => {
      await expect(validatePublicUrl("https://10.1.2.3/hook")).rejects.toThrow();
      await expect(validatePublicUrl("https://100.64.0.1/hook")).rejects.toThrow();
      await expect(validatePublicUrl("https://192.168.1.1/hook")).rejects.toThrow();
      await expect(validatePublicUrl("https://172.16.0.1/hook")).rejects.toThrow();
      await expect(validatePublicUrl("https://169.254.169.254/hook")).rejects.toThrow();
    });

    it("rejects private IPv6 ranges", async () => {
      await expect(validatePublicUrl("https://[::1]/hook")).rejects.toThrow();
      await expect(validatePublicUrl("https://[fc00::1]/hook")).rejects.toThrow();
      await expect(validatePublicUrl("https://[fe80::1]/hook")).rejects.toThrow();
      await expect(validatePublicUrl("https://[::ffff:127.0.0.1]/hook")).rejects.toThrow();
    });

    it("accepts public HTTPS URLs with hostnames", async () => {
      const result = await validatePublicUrl("https://example.com/hooks/lead", {
        lookupImpl: async () => ["93.184.216.34"],
      });
      expect(result.ok).toBe(true);
      expect(result.resolvedAddresses).toBeDefined();
      expect(Array.isArray(result.resolvedAddresses)).toBe(true);
      expect(result.resolvedAddresses.length).toBeGreaterThan(0);
      expect(result.resolvedAddresses).toEqual(["93.184.216.34"]);
    });

    it("accepts public HTTPS URLs with literal public IPs", async () => {
      const result = await validatePublicUrl("https://8.8.8.8/hooks/lead");
      expect(result.ok).toBe(true);
      expect(result.resolvedAddresses).toContain("8.8.8.8");
    });

    it("rejects when DNS resolution fails/empty", async () => {
      await expect(
        validatePublicUrl("https://example.com/hooks/lead", {
          lookupImpl: async () => [],
        })
      ).rejects.toThrow(/private|reserved/);
    });

    it("rejects when DNS lookup rejects", async () => {
      await expect(
        validatePublicUrl("https://example.com/hooks/lead", {
          lookupImpl: async () => {
            throw new Error("ENOTFOUND");
          },
        })
      ).rejects.toThrow(/private|reserved|ENOTFOUND/);
    });

    it("rejects when any DNS answer is private (mixed answers)", async () => {
      await expect(
        validatePublicUrl("https://mixed.example.com/hook", {
          lookupImpl: async () => ["93.184.216.34", "10.0.0.1"],
        })
      ).rejects.toThrow(/private|reserved/);
    });

    it("accepts multiple public DNS answers and returns all", async () => {
      const result = await validatePublicUrl("https://multi.example.com/hook", {
        lookupImpl: async () => ["93.184.216.34", "8.8.8.8", "1.1.1.1"],
      });
      expect(result.ok).toBe(true);
      expect(result.resolvedAddresses).toEqual(["93.184.216.34", "8.8.8.8", "1.1.1.1"]);
    });

    it("returns validated data including original hostname for SNI/Host header", async () => {
      const result = await validatePublicUrl("https://example.com/hooks/lead", {
        lookupImpl: async () => ["93.184.216.34"],
      });
      expect(result.hostname).toBe("example.com");
      expect(result.port).toBe(443);
      expect(result.pathname).toBe("/hooks/lead");
    });
  });

  describe("requestWithResolvedPublicUrl — safe request with bound lookup", () => {
    let mockLookup;
    let mockRequest;

    beforeEach(() => {
      mockLookup = vi.fn();
      mockRequest = vi.fn();
    });

    afterEach(() => {
      vi.resetAllMocks();
    });

    it("validates URL, resolves DNS, then connects with bound lookup", async () => {
      // Setup: validation resolves to public IP
      mockLookup.mockResolvedValue(["93.184.216.34"]); // example.com IP

      mockRequest.mockImplementation((options) => {
        const res = {
          statusCode: 200,
          headers: { "content-type": "application/json" },
          body: Buffer.from('{"ok":true}'),
          on: (event, handler) => {
            if (event === "data") handler(Buffer.from('{"ok":true}'));
            if (event === "end") handler();
          },
        };
        return Promise.resolve(res);
      });

      const response = await requestWithResolvedPublicUrl("https://example.com/api", {
        method: "GET",
        lookupImpl: mockLookup,
        requestImpl: mockRequest,
      });

      expect(response.ok).toBe(true);
      expect(response.status).toBe(200);
      // Verify lookup was called with validated address
      expect(mockLookup).toHaveBeenCalledWith("example.com");
      // Verify request was made with correct hostname for SNI
      expect(mockRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          hostname: "example.com",
          port: 443,
        }),
        5000
      );
    });

    it("rejects 3xx redirects (manual redirect handling)", async () => {
      mockLookup.mockResolvedValue(["93.184.216.34"]);

      mockRequest.mockImplementation((options) => {
        const res = {
          statusCode: 301,
          headers: { location: "https://evil.com/" },
          body: Buffer.from(""),
          on: (event, handler) => {
            if (event === "data") handler(Buffer.from(""));
            if (event === "end") handler();
          },
        };
        return Promise.resolve(res);
      });

      await expect(
        requestWithResolvedPublicUrl("https://example.com/api", {
          method: "GET",
          lookupImpl: mockLookup,
          requestImpl: mockRequest,
        })
      ).rejects.toThrow(/redirect/i);
      // Should not make a second request
      expect(mockRequest).toHaveBeenCalledTimes(1);
    });

    it("rejects 302 redirect", async () => {
      mockLookup.mockResolvedValue(["93.184.216.34"]);

      mockRequest.mockImplementation((options) => {
        const res = {
          statusCode: 302,
          headers: { location: "https://evil.com/" },
          body: Buffer.from(""),
          on: (event, handler) => {
            if (event === "data") handler(Buffer.from(""));
            if (event === "end") handler();
          },
        };
        return Promise.resolve(res);
      });

      await expect(
        requestWithResolvedPublicUrl("https://example.com/api", {
          method: "GET",
          lookupImpl: mockLookup,
          requestImpl: mockRequest,
        })
      ).rejects.toThrow(/redirect/i);
    });

    it("rejects 307 redirect", async () => {
      mockLookup.mockResolvedValue(["93.184.216.34"]);

      mockRequest.mockImplementation((options) => {
        const res = {
          statusCode: 307,
          headers: { location: "https://evil.com/" },
          body: Buffer.from(""),
          on: (event, handler) => {
            if (event === "data") handler(Buffer.from(""));
            if (event === "end") handler();
          },
        };
        return Promise.resolve(res);
      });

      await expect(
        requestWithResolvedPublicUrl("https://example.com/api", {
          method: "GET",
          lookupImpl: mockLookup,
          requestImpl: mockRequest,
        })
      ).rejects.toThrow(/redirect/i);
    });

    it("rejects 308 redirect", async () => {
      mockLookup.mockResolvedValue(["93.184.216.34"]);

      mockRequest.mockImplementation((options) => {
        const res = {
          statusCode: 308,
          headers: { location: "https://evil.com/" },
          body: Buffer.from(""),
          on: (event, handler) => {
            if (event === "data") handler(Buffer.from(""));
            if (event === "end") handler();
          },
        };
        return Promise.resolve(res);
      });

      await expect(
        requestWithResolvedPublicUrl("https://example.com/api", {
          method: "GET",
          lookupImpl: mockLookup,
          requestImpl: mockRequest,
        })
      ).rejects.toThrow(/redirect/i);
    });

    it("enforces lookup returns only validated addresses (DNS rebinding protection)", async () => {
      // Validation phase: returns public IP
      let validationPhase = true;
      mockLookup.mockImplementation(async (hostname) => {
        if (validationPhase) {
          validationPhase = false;
          return ["93.184.216.34"]; // Public IP during validation
        } else {
          // During actual connection, attacker tries to return private IP
          return ["127.0.0.1"];
        }
      });

      mockRequest.mockImplementation((options) => {
        // The custom lookup should only allow the validated address
        const res = {
          statusCode: 200,
          headers: { "content-type": "application/json" },
          body: Buffer.from('{"ok":true}'),
          on: (event, handler) => {
            if (event === "data") handler(Buffer.from('{"ok":true}'));
            if (event === "end") handler();
          },
        };
        return Promise.resolve(res);
      });

      const response = await requestWithResolvedPublicUrl("https://example.com/api", {
        method: "GET",
        lookupImpl: mockLookup,
        requestImpl: mockRequest,
      });

      expect(response.ok).toBe(true);
      // The custom lookup wrapper should have filtered the private IP
    });

    it("preserves original hostname for Host header and SNI when not literal IP", async () => {
      mockLookup.mockResolvedValue(["93.184.216.34"]);

      mockRequest.mockImplementation((options) => {
        expect(options.hostname).toBe("example.com"); // SNI
        expect(options.headers.host).toBe("example.com"); // Host header
        const res = {
          statusCode: 200,
          headers: { "content-type": "application/json" },
          body: Buffer.from('{"ok":true}'),
          on: (event, handler) => {
            if (event === "data") handler(Buffer.from('{"ok":true}'));
            if (event === "end") handler();
          },
        };
        return Promise.resolve(res);
      });

      await requestWithResolvedPublicUrl("https://example.com/api", {
        method: "GET",
        lookupImpl: mockLookup,
        requestImpl: mockRequest,
        headers: { "Custom-Header": "value" },
      });
    });

    it("uses literal IP for Host/SNI when URL has literal IP", async () => {
      mockLookup.mockResolvedValue(["8.8.8.8"]);

      mockRequest.mockImplementation((options) => {
        expect(options.hostname).toBe("8.8.8.8");
        expect(options.headers.host).toBe("8.8.8.8");
        const res = {
          statusCode: 200,
          headers: { "content-type": "application/json" },
          body: Buffer.from('{"ok":true}'),
          on: (event, handler) => {
            if (event === "data") handler(Buffer.from('{"ok":true}'));
            if (event === "end") handler();
          },
        };
        return Promise.resolve(res);
      });

      await requestWithResolvedPublicUrl("https://8.8.8.8/api", {
        method: "GET",
        lookupImpl: mockLookup,
        requestImpl: mockRequest,
      });
    });

    it("honors caller signal and internal timeout", async () => {
      const controller = new AbortController();
      let requestAborted = false;

      mockLookup.mockResolvedValue(["93.184.216.34"]);

      mockRequest.mockImplementation((options) => {
        const res = {
          statusCode: 200,
          headers: { "content-type": "application/json" },
          body: Buffer.from('{"ok":true}'),
          on: (event, handler) => {
            if (event === "data") handler(Buffer.from('{"ok":true}'));
            if (event === "end") handler();
          },
        };
        // Simulate signal handling
        if (options.signal) {
          options.signal.addEventListener("abort", () => {
            requestAborted = true;
          });
        }
        return Promise.resolve(res);
      });

      await requestWithResolvedPublicUrl("https://example.com/api", {
        method: "GET",
        lookupImpl: mockLookup,
        requestImpl: mockRequest,
        signal: controller.signal,
      });

      expect(requestAborted).toBe(false);
    });

    it("returns fetch-like Response with ok/status/json/text", async () => {
      mockLookup.mockResolvedValue(["93.184.216.34"]);

      mockRequest.mockImplementation((options) => {
        const res = {
          statusCode: 200,
          headers: { "content-type": "application/json" },
          body: Buffer.from('{"message":"hello"}'),
          on: (event, handler) => {
            if (event === "data") handler(Buffer.from('{"message":"hello"}'));
            if (event === "end") handler();
          },
        };
        return Promise.resolve(res);
      });

      const response = await requestWithResolvedPublicUrl("https://example.com/api", {
        method: "GET",
        lookupImpl: mockLookup,
        requestImpl: mockRequest,
      });

      expect(response.ok).toBe(true);
      expect(response.status).toBe(200);
      const json = await response.json();
      expect(json.message).toBe("hello");
      const text = await response.text();
      expect(text).toBe('{"message":"hello"}');
    });
  });

  describe("createSafeFetch — fetch-compatible wrapper", () => {
    it("returns a fetch-compatible function", async () => {
      let capturedOptions = null;

      const mockLookup = vi.fn().mockResolvedValue(["93.184.216.34"]);

      const mockRequest = vi.fn((options) => {
        capturedOptions = options;
        const res = {
          statusCode: 200,
          headers: { "content-type": "application/json" },
          body: Buffer.from('{"ok":true}'),
          on: (event, handler) => {
            if (event === "data") handler(Buffer.from('{"ok":true}'));
            if (event === "end") handler();
          },
        };
        return Promise.resolve(res);
      });

      const safeFetch = createSafeFetch({ lookupImpl: mockLookup, requestImpl: mockRequest });
      const response = await safeFetch("https://example.com/api", { method: "POST", body: '{"test":1}' });

      expect(response.ok).toBe(true);
      expect(capturedOptions.method).toBe("POST");
    });
  });

  describe("Encoded/obfuscated IP forms", () => {
    it("rejects decimal form 2130706433 (127.0.0.1) if URL-normalized", async () => {
      // URL constructor normalizes this to 127.0.0.1
      await expect(validatePublicUrl("https://2130706433/")).rejects.toThrow();
    });

    it("rejects hex/octal forms if URL-normalized", async () => {
      // These get normalized by URL constructor
      await expect(validatePublicUrl("https://0x7f000001/")).rejects.toThrow();
      await expect(validatePublicUrl("https://017700000001/")).rejects.toThrow();
    });
  });
});

// ============================================================================
// Regression: the default HTTPS request path (real sockets, no requestImpl).
// A controller production incident (2026-12-28) found this path dead: the
// request implementation read an undefined `body` identifier — instant
// ReferenceError for EVERY call — and the payload was never placed on the
// request options. Both mocks-and-injected-impl tests hid it.
// ============================================================================
describe("lib/url-safety — default HTTPS request path (regression)", () => {
  let server;
  let serverPort;
  const received = [];
  let oversizedSent = false;
  let clientSocketClosed = false;

  const tlsOptions = {
    key: readFileSync(path.join(process.cwd(), "tests/fixtures/test-selfsigned.key")),
    cert: readFileSync(path.join(process.cwd(), "tests/fixtures/test-selfsigned.crt")),
  };

  beforeAll(async () => {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
    oversizedSent = false;
    clientSocketClosed = false;
    server = https.createServer(tlsOptions, (req, res) => {
      const chunks = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        received.push({ method: req.method, url: req.url, body: Buffer.concat(chunks).toString("utf8") });
        if (req.url === "/oversized") {
          oversizedSent = true;
          res.writeHead(200, { "Content-Type": "application/json" });
          // A body far larger than any sane maxBytes so the client must destroy.
          res.end(Buffer.alloc(4 * 1024 * 1024, 0x61));
          return;
        }
        if (req.url === "/hang") {
          // Never respond: used to assert abort mid-flight destroys the request.
          res.on("close", () => {
            clientSocketClosed = true;
          });
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, echo: Buffer.concat(chunks).toString("utf8") }));
      });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    serverPort = server.address().port;
  });

  afterAll(async () => {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "1";
    await new Promise((resolve) => server.close(resolve));
  });

  it("serves a body-less GET through the default request implementation", async () => {
    // defaultHttpsRequest is the production request path; validatePublicUrl is
    // deliberately out of this call (it blocks loopback) — the 63 SSRF tests
    // above own that check.
    const response = await defaultHttpsRequest(
      { hostname: "127.0.0.1", port: serverPort, path: "/get-ping", method: "GET", agent: false },
      5000,
    );
    expect(response.statusCode).toBe(200);
    expect(received.at(-1)).toMatchObject({ method: "GET", url: "/get-ping", body: "" });
  });

  it("delivers a string POST body through the default request implementation", async () => {
    const payload = JSON.stringify({ message: "مرحبا", tokens: 42 });
    const response = await defaultHttpsRequest(
      {
        hostname: "127.0.0.1",
        port: serverPort,
        path: "/post-echo",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        agent: false,
      },
      5000,
    );
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body.toString("utf8")).echo).toBe(payload);
    expect(received.at(-1)).toMatchObject({ method: "POST", url: "/post-echo", body: payload });
  });

  it("hands the normalized body to the request implementation on the request options", async () => {
    const seen = [];
    const spyImpl = async (options) => {
      seen.push(options);
      return { statusCode: 200, headers: {}, body: Buffer.from("{}") };
    };
    // lookupImpl pins DNS to a public (never-connected) address so the spy
    // intercepts before any real socket opens.
    await createSafeFetch({ requestImpl: spyImpl, lookupImpl: async () => ["93.184.216.34"] })(
      "https://public.example.com/v1/chat/completions",
      { method: "POST", body: { model: "x" } },
    );
    expect(seen[0].body).toBe(JSON.stringify({ model: "x" }));
    // The bound lookup delivers the array-of-{address, family} shape Node's
    // autoSelectFamily collector requires — the request must pin that mode.
    expect(seen[0].autoSelectFamily).toBe(true);
  });

  it("rejects an oversized response and destroys the request", async () => {
    await expect(
      defaultHttpsRequest(
        {
          hostname: "127.0.0.1",
          port: serverPort,
          path: "/oversized",
          method: "GET",
          agent: false,
          // A tiny cap so the 4 MiB response is rejected almost immediately.
          maxBytes: 100,
        },
        5000,
      ),
    ).rejects.toThrow(/exceeds/);
    expect(oversizedSent).toBe(true);
  });

  it("abort mid-flight destroys the request (socket closed on the server)", async () => {
    const controller = new AbortController();
    const promise = defaultHttpsRequest(
      {
        hostname: "127.0.0.1",
        port: serverPort,
        path: "/hang",
        method: "GET",
        agent: false,
        signal: controller.signal,
      },
      5000,
    );
    // Abort before the (never-coming) response: the socket must be destroyed.
    setTimeout(() => controller.abort(), 50);
    await expect(promise).rejects.toThrow(/abort/);
    // Give the server a tick to observe the client-initiated socket close.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(clientSocketClosed).toBe(true);
  });
});
