// Comprehensive SSRF protection and safe connections
// Centralizes URL validation, DNS resolution with rebinding protection, and safe HTTP requests

import https from "node:https";
import { URL } from "node:url";
import ipaddr from "ipaddr.js";

// ============================================================================
// Blocked IP ranges (CIDR notation)
// ============================================================================

// IPv4 blocked ranges - all private, reserved, and special-use addresses
const BLOCKED_IPV4_RANGES = [
  "0.0.0.0/8",           // "This" network (RFC 1122)
  "10.0.0.0/8",          // Private (RFC 1918)
  "100.64.0.0/10",       // Carrier-grade NAT (RFC 6598)
  "127.0.0.0/8",         // Loopback (RFC 1122)
  "169.254.0.0/16",      // Link-local (RFC 3927)
  "172.16.0.0/12",       // Private (RFC 1918)
  "192.0.0.0/24",        // IETF protocol assignments (RFC 6890)
  "192.0.2.0/24",        // TEST-NET-1 (RFC 5737)
  "192.88.99.0/24",      // 6to4 relay anycast (RFC 3068)
  "192.168.0.0/16",      // Private (RFC 1918)
  "198.18.0.0/15",       // Benchmarking (RFC 2544)
  "198.51.100.0/24",     // TEST-NET-2 (RFC 5737)
  "203.0.113.0/24",      // TEST-NET-3 (RFC 5737)
  "224.0.0.0/4",         // Multicast (RFC 1112)
  "240.0.0.0/4",         // Reserved / future use (includes broadcast 255.255.255.255)
].map((cidr) => ipaddr.IPv4.parseCIDR(cidr));

// IPv6 blocked ranges - all private, reserved, and special-use addresses
const BLOCKED_IPV6_RANGES = [
  "::/128",              // Unspecified address (RFC 4291)
  "::1/128",             // Loopback (RFC 4291)
  "::/8",                // IPv4-compatible (deprecated, RFC 4291)
  "::ffff:0:0/96",       // IPv4-mapped IPv6 (RFC 4291) - we handle mapped specially
  "fe80::/10",           // Link-local unicast (RFC 4291)
  "fc00::/7",            // Unique local addresses - ULA (RFC 4193)
  "ff00::/8",            // Multicast (RFC 4291)
  "100::/64",            // Discard prefix (RFC 6666)
  "64:ff9b::/96",        // NAT64 well-known prefix (RFC 6052)
  "64:ff9b:1::/48",      // NAT64 additional prefix
  "2002::/16",           // 6to4 (RFC 3056)
  "2001::/32",           // Teredo (RFC 4380)
  "2001:2::/48",         // Benchmarking (RFC 5180)
  "2001:db8::/32",       // Documentation (RFC 3849)
  "2001:10::/28",        // ORCHID (RFC 4843)
  "2001:20::/28",        // ORCHIDv2 (RFC 7343)
].map((cidr) => ipaddr.IPv6.parseCIDR(cidr));

// Hostnames that are always blocked
const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "localhost6",
  "localhost6.localdomain6",
  "broadcasthost",
  "::1",
  "[::1]",
  "127.0.0.1",
  "0.0.0.0",
]);

// ============================================================================
// IP address classification
// ============================================================================

/**
 * Normalizes an IP address string (removes brackets from IPv6 literals)
 */
function normalizeIp(ip) {
  return String(ip || "").replace(/^\[|\]$/g, "").toLowerCase();
}

/**
 * Checks if an IPv4 address is in any blocked range
 */
function isBlockedIPv4(ip) {
  const normalized = normalizeIp(ip);
  if (!ipaddr.IPv4.isValid(normalized)) return true; // Invalid = blocked
  const addr = ipaddr.IPv4.parse(normalized);
  return BLOCKED_IPV4_RANGES.some((range) => addr.match(range));
}

/**
 * Checks if an IPv6 address is in any blocked range
 * Also handles IPv4-mapped IPv6 addresses
 */
function isBlockedIPv6(ip) {
  const normalized = normalizeIp(ip);
  if (!ipaddr.IPv6.isValid(normalized)) return true; // Invalid = blocked

  // Handle IPv4-mapped IPv6 addresses (::ffff:x.x.x.x)
  const addr = ipaddr.IPv6.parse(normalized);
  if (addr.isIPv4MappedAddress()) {
    const ipv4 = addr.toIPv4Address().toString();
    return isBlockedIPv4(ipv4);
  }

  return BLOCKED_IPV6_RANGES.some((range) => addr.match(range));
}

/**
 * Main function: checks if an IP address (v4 or v6) is private/reserved/blocked
 * @param {string} ip - IP address string
 * @returns {boolean} true if blocked, false if public
 */
function isPrivateIp(ip) {
  const normalized = normalizeIp(ip);
  if (!normalized) return true;

  if (ipaddr.IPv4.isValid(normalized)) {
    return isBlockedIPv4(normalized);
  }
  if (ipaddr.IPv6.isValid(normalized)) {
    return isBlockedIPv6(normalized);
  }
  // Not a valid IP = blocked (fail closed)
  return true;
}

// ============================================================================
// DNS resolution with injectable lookup
// ============================================================================

/**
 * Resolves all addresses for a hostname using injected or default lookup
 * @param {string} hostname - Hostname to resolve
 * @param {Function} [lookupImpl] - Optional custom lookup function (hostname) => Promise<string[]>
 * @returns {Promise<string[]>} Array of resolved IP addresses
 */
async function resolveAllAddresses(hostname, lookupImpl) {
  const host = normalizeIp(hostname);

  // If it's already an IP literal, return it directly (no DNS needed)
  if (ipaddr.IPv4.isValid(host) || ipaddr.IPv6.isValid(host)) {
    return [host];
  }

  if (lookupImpl) {
    const addresses = await lookupImpl(hostname);
    return Array.isArray(addresses) ? addresses.map(normalizeIp) : [];
  }

  // Default: use Node's dns.promises.lookup with all: true
  const dns = await import("node:dns");
  try {
    const records = await dns.promises.lookup(hostname, { all: true, verbatim: true });
    return records.map((r) => normalizeIp(r.address));
  } catch {
    return [];
  }
}

/**
 * Validates that all resolved addresses are public
 * @param {string[]} addresses - Resolved IP addresses
 * @returns {boolean} true if all are public, false if any blocked
 */
function allAddressesPublic(addresses) {
  if (!addresses || addresses.length === 0) return false; // Fail closed: no addresses = blocked
  return addresses.every((addr) => !isPrivateIp(addr));
}

// ============================================================================
// Public URL validation
// ============================================================================

/**
 * Validates a URL for public HTTPS access
 * Performs DNS resolution and checks all addresses against blocked ranges
 *
 * @param {string} url - URL to validate
 * @param {Object} [options] - Options
 * @param {Function} [options.lookupImpl] - Custom DNS lookup (hostname) => Promise<string[]>
 * @returns {Promise<Object>} Validated URL data for safe connection
 * @throws {Error} If URL is invalid, non-HTTPS, blocked, or DNS fails
 */
async function validatePublicUrl(url, options = {}) {
  const { lookupImpl } = options;

  // Parse URL
  let parsed;
  try {
    parsed = new URL(String(url || ""));
  } catch {
    throw new Error("Invalid URL");
  }

  // HTTPS only
  if (parsed.protocol !== "https:") {
    throw new Error("URL must use HTTPS");
  }

  // No credentials/userinfo
  if (parsed.username || parsed.password) {
    throw new Error("URL must not contain credentials");
  }

  // Hostname validation
  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) {
    throw new Error("URL must have a hostname");
  }

  // Block explicit hostnames
  if (BLOCKED_HOSTNAMES.has(hostname)) {
    throw new Error("Hostname is blocked");
  }

  // Resolve all addresses
  const addresses = await resolveAllAddresses(hostname, lookupImpl);

  // Check all addresses are public
  if (!allAddressesPublic(addresses)) {
    throw new Error("URL resolves to private or reserved address");
  }

  // Determine port
  const port = parsed.port ? parseInt(parsed.port, 10) : 443;
  if (port < 1 || port > 65535) {
    throw new Error("Invalid port");
  }

  // Return validated connection data
  return {
    ok: true,
    hostname,                    // Original hostname for SNI/Host header
    port,                        // Port to connect to
    pathname: parsed.pathname + parsed.search, // Full path with query
    resolvedAddresses: addresses, // All validated public addresses
    isIpLiteral: ipaddr.IPv4.isValid(hostname) || ipaddr.IPv6.isValid(hostname),
  };
}

// ============================================================================
// Safe HTTP request with bound lookup (DNS rebinding protection)
// ============================================================================

/**
 * Creates a custom lookup function that only returns addresses from the validated set
 * @param {string[]} validatedAddresses - Addresses validated during URL validation
 * @param {string} expectedHostname - Expected hostname (for assertion)
 * @returns {Function} Custom lookup function for https.request
 */
function createBoundLookup(validatedAddresses, expectedHostname) {
  return (hostname, options, callback) => {
    // Assert the requested hostname matches what we validated
    if (hostname !== expectedHostname) {
      return callback(new Error(`Lookup hostname mismatch: expected ${expectedHostname}, got ${hostname}`));
    }

    // Filter to only validated addresses that match the requested family
    const family = options.family || 0; // 0 = both, 4 = IPv4, 6 = IPv6
    let allowed = validatedAddresses.filter((addr) => {
      if (family === 4) return ipaddr.IPv4.isValid(addr);
      if (family === 6) return ipaddr.IPv6.isValid(addr);
      return true;
    });

    if (allowed.length === 0) {
      return callback(new Error("No validated addresses available for requested address family"));
    }

    // Modern Node (≥20, autoSelectFamily default true) collects lookup
    // results as an ARRAY of { address, family } — the classic
    // (err, address, family) shape makes Node read `.address` off a string
    // and abort with "Invalid IP address: undefined" before any socket opens.
    callback(null, allowed.map((addr) => ({
      address: addr,
      family: ipaddr.IPv6.isValid(addr) ? 6 : 4,
    })));
  };
}

/**
 * Maximum response body size before the connection is destroyed.
 * Overridable per-request via options.maxBytes, or globally via the
 * MAX_HTTP_RESPONSE_BYTES environment variable (default: 2 MiB).
 */
const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

/**
 * Makes a safe HTTPS request with DNS rebinding protection and no redirect following
 *
 * @param {string} url - URL to request (must be pre-validated or will be validated)
 * @param {Object} options - Request options
 * @param {string} [options.method="GET"] - HTTP method
 * @param {Object} [options.headers={}] - Request headers
 * @param {string|Buffer} [options.body] - Request body
 * @param {number} [options.timeoutMs=5000] - Request timeout
 * @param {AbortSignal} [options.signal] - Abort signal
 * @param {Function} [options.lookupImpl] - Custom DNS lookup for validation phase
 * @param {Function} [options.requestImpl] - Custom request implementation (for testing)
 * @returns {Promise<Response>} Fetch-like Response object
 */
async function requestWithResolvedPublicUrl(url, options = {}) {
  const {
    method = "GET",
    headers = {},
    body,
    timeoutMs = 5000,
    signal,
    lookupImpl,
    requestImpl,
  } = options;

  // Step 1: Validate URL and resolve addresses
  const validated = await validatePublicUrl(url, { lookupImpl });

  // Step 2: Create bound lookup that only allows validated addresses
  const boundLookup = createBoundLookup(validated.resolvedAddresses, validated.hostname);

  // Step 3: Prepare request options
  const requestOptions = {
    hostname: validated.hostname,
    port: validated.port,
    path: validated.pathname,
    method,
    // The request implementation reads the payload from here; the default
    // https request writes it after the headers (options.body below).
    body,
    headers: {
      "User-Agent": "YS-AI-Solutions/1.0",
      ...headers,
      // Ensure Host header matches original hostname (not IP)
      host: validated.hostname,
    },
    // Critical: custom lookup binds to validated addresses only
    lookup: boundLookup,
    // The bound lookup delivers the array-of-{address, family} shape, which
    // Node's multi-address (happy-eyeballs) collector expects; pin it so the
    // contract holds on every Node that ships autoSelectFamily.
    autoSelectFamily: true,
    // For literal IPs, SNI should be the IP; for hostnames, use hostname
    servername: validated.isIpLiteral ? undefined : validated.hostname,
    // Disable agent to avoid connection pooling across different validated sets
    agent: false,
    // Response size bound enforced by defaultHttpsRequest
    maxBytes: Number(process.env.MAX_HTTP_RESPONSE_BYTES || DEFAULT_MAX_RESPONSE_BYTES),
    // Pass the caller signal through so defaultHttpsRequest destroys req on abort
    signal,
  };

  // Step 4: Execute request (with injected or default implementation).
  // defaultHttpsRequest owns the abort signal (wires it to req.destroy()) and
  // cleans up listeners/timers on settle; no dead `aborted` flag is kept here.
  const doRequest = requestImpl || defaultHttpsRequest;

  const response = await doRequest(requestOptions, timeoutMs);

  // Step 5: Check for redirects (3xx) - reject and never follow
  if (response.statusCode >= 300 && response.statusCode < 400) {
    throw new Error(`Redirect not allowed: ${response.statusCode}`);
  }

  // Step 6: Return fetch-like Response
  return createFetchLikeResponse(response);
}

/**
 * Default HTTPS request implementation using node:https.
 * Returns a Promise that resolves with a response object.
 *
 * Resource bounds:
 *   - maxBytes (default 2 MiB, or MAX_HTTP_RESPONSE_BYTES env): the response
 *     body is destroyed and the promise rejects cleanly once exceeded.
 *   - AbortSignal: wiring the caller signal to req.destroy() on abort, so an
 *     aborted call releases the socket instead of running to completion.
 *   - Listeners and the timeout are always cleaned up on settle/abort.
 *
 * @param {Object} options - https.request options (+ maxBytes, signal)
 * @param {number} [options.maxBytes] - max response bytes (env fallback)
 * @param {AbortSignal} [options.signal] - caller abort signal
 * @param {number} timeoutMs - request timeout in ms
 * @returns {Promise<{statusCode:number, headers:Object, body:Buffer}>}
 */
function defaultHttpsRequest(options, timeoutMs) {
  const body = options.body;
  const maxBytes = options.maxBytes ?? Number(process.env.MAX_HTTP_RESPONSE_BYTES || DEFAULT_MAX_RESPONSE_BYTES);
  const signal = options.signal;

  return new Promise((resolve, reject) => {
    let settled = false;

    const settle = (value, isError) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (signal) {
        signal.removeEventListener("abort", onSignalAbort);
      }
      if (isError) reject(value); else resolve(value);
    };

    const req = https.request(options, (res) => {
      const chunks = [];
      let total = 0;
      let resListenersDropped = false;

      const dropResListeners = () => {
        if (resListenersDropped) return;
        resListenersDropped = true;
        res.removeListener("data", onData);
        res.removeListener("end", onEnd);
        res.removeListener("error", onResError);
        res.removeListener("aborted", onResAborted);
      };

      const onData = (chunk) => {
        total += chunk.length;
        if (total > maxBytes) {
          dropResListeners();
          req.destroy(new Error(`Response body exceeds ${maxBytes} bytes`));
          settle(new Error(`Response body exceeds ${maxBytes} bytes`), true);
          return;
        }
        chunks.push(chunk);
      };

      const onEnd = () => {
        dropResListeners();
        settle({
          statusCode: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks),
        }, false);
      };

      const onResError = (err) => {
        dropResListeners();
        settle(err, true);
      };

      const onResAborted = () => {
        dropResListeners();
        settle(new Error("Response aborted"), true);
      };

      res.on("data", onData);
      res.on("end", onEnd);
      res.on("error", onResError);
      res.on("aborted", onResAborted);
    });

    const timeout = setTimeout(() => {
      req.destroy(new Error("Request timeout"));
      settle(new Error("Request timeout"), true);
    }, timeoutMs);

    req.on("close", () => clearTimeout(timeout));

    req.on("error", (err) => {
      settle(err, true);
    });

    const onSignalAbort = () => {
      req.destroy(new Error("Request aborted"));
      settle(new Error("Request aborted"), true);
    };

    if (signal) {
      if (signal.aborted) {
        onSignalAbort();
        return;
      }
      signal.addEventListener("abort", onSignalAbort);
    }

    if (body) {
      req.write(body);
    }
    req.end();
  });
}

/**
 * Creates a fetch-like Response object from a Node HTTP response
 */
function createFetchLikeResponse(nodeResponse) {
  const { statusCode, headers, body } = nodeResponse;
  const text = body.toString("utf8");

  return {
    ok: statusCode >= 200 && statusCode < 300,
    status: statusCode,
    statusText: httpStatusText(statusCode),
    headers: new Headers(headers),
    async json() {
      return JSON.parse(text);
    },
    async text() {
      return text;
    },
    async blob() {
      return new Blob([body]);
    },
    async arrayBuffer() {
      return body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength);
    },
  };
}

// HTTP status text mapping
function httpStatusText(code) {
  const texts = {
    200: "OK",
    201: "Created",
    204: "No Content",
    301: "Moved Permanently",
    302: "Found",
    307: "Temporary Redirect",
    308: "Permanent Redirect",
    400: "Bad Request",
    401: "Unauthorized",
    403: "Forbidden",
    404: "Not Found",
    500: "Internal Server Error",
    502: "Bad Gateway",
    503: "Service Unavailable",
    504: "Gateway Timeout",
  };
  return texts[code] || "Unknown";
}

// ============================================================================
// createSafeFetch - fetch-compatible wrapper
// ============================================================================

/**
 * Creates a fetch-compatible function that uses the safe request path
 * @param {Object} deps - Dependencies
 * @param {Function} [deps.lookupImpl] - Custom DNS lookup for validation
 * @param {Function} [deps.requestImpl] - Custom request implementation
 * @returns {Function} Fetch-compatible function
 */
function createSafeFetch(deps = {}) {
  const { lookupImpl, requestImpl } = deps;

  return async function safeFetch(url, options = {}) {
    const { method = "GET", headers = {}, body, signal, timeoutMs } = options;

    return requestWithResolvedPublicUrl(url, {
      method,
      headers,
      body: body ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
      signal,
      timeoutMs,
      lookupImpl,
      requestImpl,
    });
  };
}

// ============================================================================
// URL redaction for safe logging
// ============================================================================

/**
 * Redacts a URL for safe logging - returns only origin + pathname
 * Drops username, password, query string, and hash fragment.
 * For invalid/unparseable URLs, returns a non-sensitive placeholder.
 *
 * @param {string} url - URL to redact
 * @returns {string} Redacted URL or placeholder
 */
export function redactUrlForLog(url) {
  if (!url || typeof url !== "string") {
    return "[redacted-url]";
  }
  try {
    const parsed = new URL(url);
    // Return origin + pathname only (no query, hash, username, password)
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return "[redacted-url]";
  }
}

// ============================================================================
// Exports
// ============================================================================

export {
  BLOCKED_IPV4_RANGES,
  BLOCKED_IPV6_RANGES,
  BLOCKED_HOSTNAMES,
  validatePublicUrl,
  requestWithResolvedPublicUrl,
  createSafeFetch,
  defaultHttpsRequest,
  isPrivateIp,
};