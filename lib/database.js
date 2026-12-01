// PostgreSQL connection pool (Neon). When DATABASE_URL is not configured the
// app runs on the in-memory fallback store instead of crashing.
//
// On Vercel, Fluid Compute reuses function instances, so the pool must be
// attached to the function instance or idle connections are not reused.

import pg from "pg";
import { attachDatabasePool } from "@vercel/functions";

const { Pool } = pg;

const connectionString = String(process.env.DATABASE_URL || "").trim();
const nodeEnv = process.env.NODE_ENV || "development";

// SSL is required by Neon in production. PGSSL lets local runs override it.
const useSsl =
  process.env.PGSSL === "true" || (process.env.PGSSL !== "false" && nodeEnv === "production");

let pool = null;

if (connectionString) {
  pool = new Pool({
    connectionString,
    ssl: useSsl ? { rejectUnauthorized: false } : false,
    max: Number(process.env.PG_POOL_MAX || 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });

  // Fluid Compute: keep the instance alive long enough for the pool to recycle.
  attachDatabasePool(pool);

  pool.on("error", (err) => {
    console.error(
      JSON.stringify({ event: "pg_pool_error", message: err?.message || String(err) }),
    );
  });
}

export function isDatabaseConfigured() {
  return Boolean(pool);
}

export async function query(text, params) {
  if (!pool) {
    throw new Error("DATABASE_URL is not configured");
  }
  return pool.query(text, params);
}

export async function getClient() {
  if (!pool) {
    throw new Error("DATABASE_URL is not configured");
  }
  return pool.connect();
}

export async function testConnection() {
  if (!pool) {
    return { connected: false, reason: "DATABASE_URL is not configured" };
  }
  try {
    await pool.query("SELECT 1");
    return { connected: true };
  } catch (err) {
    console.error(
      JSON.stringify({ event: "database_health_failed", message: err?.message || String(err) }),
    );
    return { connected: false, reason: err?.message || String(err) };
  }
}

export async function closePool() {
  if (!pool) return;
  const current = pool;
  pool = null;
  await current.end();
}

export { pool };
