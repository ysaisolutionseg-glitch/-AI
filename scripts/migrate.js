// Migration entry point — `npm run migrate`.
//
// Run this as a deploy step, before the new build starts serving traffic:
//   1. pull the production environment
//   2. npm run migrate
//   3. deploy / promote the new build
//
// The runtime only verifies the schema version; it never applies migrations.

import { run, SCHEMA_VERSION } from "../lib/migrate.js";

try {
  const result = await run();
  if (!result.migrated) {
    console.warn(`Migration skipped: ${result.reason || "unknown reason"}`);
    process.exit(0);
  }
  console.log(`Schema version ${result.version} applied (expected ${SCHEMA_VERSION}).`);
  process.exit(0);
} catch (err) {
  console.error(`Migration failed: ${err?.message || err}`);
  process.exit(1);
}
