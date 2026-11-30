import fs from "node:fs";
import os from "node:os";
import path from "node:path";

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

process.on("exit", () => {
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
});
