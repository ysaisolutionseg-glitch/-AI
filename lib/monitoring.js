// Monitoring — health check, ping, error tracking, slow request logging, daily summary.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listTenants } from "./tenant.js";
import { config } from "./config.js";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ERRORS_FILE = path.join(projectRoot, "data", "errors.json");
const SLOW_REQUESTS_FILE = path.join(projectRoot, "data", "slow-requests.json");

/**
 * Get the service health snapshot.
 *
 * @returns {object}
 */
export function getHealth() {
  const tenants = listTenants().length;
  const sheetsConnected = Boolean(config.google.clientEmail && config.google.privateKey);
  return {
    status: "ok",
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    version: process.env.npm_package_version || "0.0.0",
    sheets: sheetsConnected ? "connected" : "fallback",
    tenants,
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
 * @returns {object}
 */
export function getDailySummary() {
  const errors = readJsonArray(ERRORS_FILE);
  const slowRequests = readJsonArray(SLOW_REQUESTS_FILE);
  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayErrors = errors.filter((e) => new Date(e?.timestamp) >= startOfDay).length;
  const todaySlow = slowRequests.filter((s) => new Date(s?.timestamp) >= startOfDay).length;
  const leads = countLeadsToday();
  return { date: startOfDay.toISOString(), leadsToday: leads, errorsToday: todayErrors, slowRequestsToday: todaySlow };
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

function countLeadsToday() {
  // Leads are persisted via Google Sheets in production; local JSON is used in dev/demo.
  // This is a lightweight placeholder read of any local leads file.
  const candidates = [
    path.join(process.cwd(), "data", "leads.json"),
    path.join(process.cwd(), "data", "leads-local.json"),
  ];
  for (const candidate of candidates) {
    try {
      const raw = fs.readFileSync(candidate, "utf8");
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : parsed?.leads;
      if (Array.isArray(list)) {
        const startOfDay = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
        return list.filter((l) => new Date(l?.Timestamp || 0) >= startOfDay).length;
      }
    } catch (err) {
      if (err?.code !== "ENOENT") {
        throw err;
      }
    }
  }
  return 0;
}
