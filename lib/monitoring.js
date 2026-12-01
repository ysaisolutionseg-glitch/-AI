// Monitoring — health check, ping, error tracking, slow request logging, daily summary.

import fs from "node:fs";
import path from "node:path";
import { listTenants } from "./tenant.js";
import { config } from "./config.js";
import { countLeadsToday } from "./db-service.js";
import { testConnection } from "./database.js";

const ERRORS_FILE = path.join(config.dataDir, "errors.json");
const SLOW_REQUESTS_FILE = path.join(config.dataDir, "slow-requests.json");

/**
 * Get the service health snapshot. Checks the database with `SELECT 1`.
 *
 * @returns {Promise<object>}
 */
export async function getHealth() {
  const database = await testConnection();
  const tenants = (await listTenants())?.length || 0;
  return {
    status: "ok",
    database: database?.connected ? "connected" : "disconnected",
    tenants,
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    version: process.env.npm_package_version || "0.0.0",
  };
}

/**
 * Get the uptime ping payload.
 *
 * @returns {string}
 */
export function getPing() {
  return "pong";
}

/**
 * Log an error entry for monitoring.
 *
 * @param {Error} error
 * @returns {void}
 */
export function logError(error) {
  try {
    const entry = {
      timestamp: new Date().toISOString(),
      message: error?.message || String(error),
      stack: error?.stack || "",
    };
    const existing = readJsonArray(ERRORS_FILE);
    existing.push(entry);
    fs.mkdirSync(path.dirname(ERRORS_FILE), { recursive: true });
    fs.writeFileSync(ERRORS_FILE, JSON.stringify(existing, null, 2));
  } catch (err) {
    console.error("Failed to write error log:", err?.message || err);
  }
}

/**
 * Log slow requests above the threshold.
 *
 * @param {object} params
 * @param {string} params.path
 * @param {string} params.method
 * @param {number} params.durationMs
 * @returns {void}
 */
export function logSlowRequest({ path: requestPath, method, durationMs }) {
  if (!durationMs || durationMs <= 1000) {
    return;
  }
  try {
    const entry = { timestamp: new Date().toISOString(), path: requestPath, method: method || "GET", durationMs };
    const existing = readJsonArray(SLOW_REQUESTS_FILE);
    existing.push(entry);
    fs.mkdirSync(path.dirname(SLOW_REQUESTS_FILE), { recursive: true });
    fs.writeFileSync(SLOW_REQUESTS_FILE, JSON.stringify(existing, null, 2));
  } catch (err) {
    console.error("Failed to write slow request log:", err?.message || err);
  }
}

/**
 * Get the daily summary counts.
 *
 * @returns {Promise<object>}
 */
export async function getDailySummary() {
  const errors = readJsonArray(ERRORS_FILE);
  const slowRequests = readJsonArray(SLOW_REQUESTS_FILE);
  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayErrors = errors.filter((e) => new Date(e?.timestamp) >= startOfDay).length;
  const todaySlow = slowRequests.filter((s) => new Date(s?.timestamp) >= startOfDay).length;
  const leadsToday = await countLeadsToday();
  return { date: startOfDay.toISOString(), leadsToday, errorsToday: todayErrors, slowRequestsToday: todaySlow };
}

function readJsonArray(filePath) {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    if (err?.code !== "ENOENT") {
      throw err;
    }
    return [];
  }
}
