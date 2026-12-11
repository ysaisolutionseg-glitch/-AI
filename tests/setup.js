import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { vi } from "vitest";

// The tenant mutation routes emit operational metrics through
// @vercel/functions, and the Neon integration (lib/database.js) calls
// attachDatabasePool() on the opt-in path. Mock the module for every test
// file so tests can assert on the metric() calls and the real
// implementation never runs outside Vercel.
vi.mock("@vercel/functions", () => ({ metric: vi.fn(), attachDatabasePool: vi.fn() }));

// Vitest runs each test file in its own worker; give each worker a unique
// temporary data directory so parallel tests cannot clobber each other.
const dataDir = path.join(
  os.tmpdir(),
  "ys-test-data",
  `${process.pid}-${Math.random().toString(36).slice(2, 8)}`,
);

fs.mkdirSync(dataDir, { recursive: true });
process.env.DATA_DIR = dataDir;
process.env.NODE_ENV = "test";

// Never let dotenv/config pick up the developer's real .env during tests.
process.env.DOTENV_CONFIG_PATH = path.join(dataDir, "no.env");

// Deterministic admin credentials for tests. Production has no defaults.
process.env.ADMIN_PASSWORD = "admin";
process.env.ADMIN_SESSION_SECRET = "test-session-secret-with-enough-entropy";

// Unit tests run against the in-memory fallback store. To exercise the real
// Neon integration test, provide YSP_TEST_DATABASE_URL instead of DATABASE_URL
// so no unit test accidentally talks to production.
if (process.env.YSP_TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.YSP_TEST_DATABASE_URL;
} else {
  delete process.env.DATABASE_URL;
}

process.on("exit", () => {
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
});
