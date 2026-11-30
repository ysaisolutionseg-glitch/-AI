// Google Sheets service — REST API v4 via fetch (no googleapis package).
// JWT service account auth with in-memory token cache (expires every 3600s).
// When credentials are missing the module transparently uses the local JSON
// fallback store so the app keeps working without Google.

import crypto from "node:crypto";
import { config } from "./config.js";
import {
  formatBudget,
  saveLeadLocal,
  getLeadsLocal,
  getLeadLocal,
  updateLeadLocal,
  appendConversationLocal,
} from "./local-store.js";

const LEADS_SHEET = "Leads";
const CONVERSATIONS_SHEET = "Conversations";
const LEADS_HEADERS = [
  "Timestamp",
  "Name",
  "PropertyType",
  "Purpose",
  "Budget",
  "Location",
  "Phone",
  "Score",
  "Classification",
  "Status",
  "Source",
  "Transcript",
  "Summary",
  "Notes",
];
const CONVERSATIONS_HEADERS = ["LeadID", "Timestamp", "Role", "Message"];

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SHEETS_API_BASE = "https://sheets.googleapis.com";
const INT32_MAX = 2_147_483_647;

let cachedToken = { access_token: "", expires_at: 0 };
let cachedSpreadsheetId = "";

export function __resetTokenCache() {
  cachedToken = { access_token: "", expires_at: 0 };
  cachedSpreadsheetId = "";
}

/**
 * Whether Google Sheets credentials are configured.
 *
 * @returns {boolean}
 */
export function isSheetsConfigured() {
  return Boolean(config.google.clientEmail && config.google.privateKey);
}

/**
 * Deterministic, int32-safe sheet id derived from the sheet name.
 * `Date.now()` overflows the int32 range required by the Sheets API.
 *
 * @param {string} name
 * @returns {number}
 */
export function sheetIdFor(name) {
  let hash = 0;
  const value = String(name || "");
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) | 0;
  }
  return (Math.abs(hash) % (INT32_MAX - 1)) + 1;
}

function base64url(input) {
  return Buffer.from(JSON.stringify(input)).toString("base64url");
}

async function getAccessToken({ fetchImpl } = {}) {
  if (cachedToken.access_token && cachedToken.expires_at > Date.now() + 60_000) {
    return cachedToken.access_token;
  }
  const clientEmail = config.google.clientEmail;
  // Vercel/.env store the PEM with literal "\n" sequences; restore real newlines.
  const privateKey = String(config.google.privateKey || "").replace(/\\n/g, "\n");
  if (!clientEmail || !privateKey) {
    throw new Error("Google Sheets service account not configured");
  }
  const header = { alg: "RS256", typ: "JWT" };
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iss: clientEmail,
    scope: "https://www.googleapis.com/auth/spreadsheets",
    aud: TOKEN_URL,
    exp: now + 3600,
    iat: now,
  };
  const signingInput = `${base64url(header)}.${base64url(payload)}`;
  const signature = crypto.createSign("RSA-SHA256").update(signingInput).sign(privateKey);
  const jwt = `${signingInput}.${signature.toString("base64url")}`;
  const tokenRes = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }),
  });
  const tokenJson = await tokenRes.json();
  if (!tokenJson.access_token) {
    throw new Error("Failed to get Google Sheets access token");
  }
  const ttlSeconds = Number(tokenJson.expires_in) || 3600;
  cachedToken = { access_token: tokenJson.access_token, expires_at: Date.now() + ttlSeconds * 1000 };
  return cachedToken.access_token;
}

async function sheetsFetch({ path, method = "GET", body, fetchImpl } = {}) {
  const f = fetchImpl || fetch;
  const token = await getAccessToken({ fetchImpl: f });
  const res = await f(`${SHEETS_API_BASE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error?.message || `Google Sheets API error: ${res.status}`);
  }
  return json;
}

async function getSpreadsheetId({ fetchImpl } = {}) {
  // Cache the resolved id so we never create a second spreadsheet for the same
  // process when GOOGLE_SHEETS_ID is not configured.
  if (cachedSpreadsheetId) return cachedSpreadsheetId;
  const configuredId = config.google.spreadsheetId;
  if (configuredId) {
    const res = await sheetsFetch({ path: `/v4/spreadsheets/${configuredId}`, fetchImpl });
    if (res?.spreadsheetId) {
      cachedSpreadsheetId = configuredId;
      return configuredId;
    }
  }
  const res = await sheetsFetch({
    method: "POST",
    path: "/v4/spreadsheets",
    body: { properties: { title: "YS AI Solutions - Leads" } },
    fetchImpl,
  });
  const spreadsheetId = res?.spreadsheetId;
  if (!spreadsheetId) throw new Error("Failed to create Google Spreadsheet");
  await ensureSheets({ spreadsheetId, fetchImpl });
  cachedSpreadsheetId = spreadsheetId;
  return spreadsheetId;
}

async function ensureSheets({ spreadsheetId, fetchImpl } = {}) {
  const meta = await sheetsFetch({ path: `/v4/spreadsheets/${spreadsheetId}`, fetchImpl });
  const existing = new Set((meta?.sheets || []).map((s) => s?.properties?.title));
  for (const sheetName of [LEADS_SHEET, CONVERSATIONS_SHEET]) {
    if (!existing.has(sheetName)) {
      await sheetsFetch({
        method: "POST",
        path: `/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
        body: { requests: [{ addSheet: { properties: { title: sheetName, sheetId: sheetIdFor(sheetName) } } }] },
        fetchImpl,
      });
    }
  }
}

function rowToLead(row) {
  const values = row || [];
  const lead = {
    rowNumber: null,
    Timestamp: values[0],
    Name: values[1],
    PropertyType: values[2],
    Purpose: values[3],
    Budget: values[4],
    Location: values[5],
    Phone: values[6],
    Score: values[7],
    Classification: values[8],
    Status: values[9],
    Source: values[10],
    Transcript: values[11],
    Summary: values[12],
    Notes: values[13],
  };
  return lead;
}

function pickField(lead, camelKey, pascalKey) {
  const value = lead?.[camelKey] !== undefined ? lead[camelKey] : lead?.[pascalKey];
  return value === undefined || value === null ? "" : value;
}

async function saveLead(lead, deps = {}) {
  if (!isSheetsConfigured()) {
    return saveLeadLocal(lead);
  }
  const spreadsheetId = await getSpreadsheetId(deps);
  await ensureSheets({ spreadsheetId, fetchImpl: deps.fetchImpl });
  const values = [
    pickField(lead, "timestamp", "Timestamp") || new Date().toISOString(),
    pickField(lead, "name", "Name"),
    pickField(lead, "propertyType", "PropertyType"),
    pickField(lead, "purpose", "Purpose"),
    formatBudget(pickField(lead, "budget", "Budget")),
    pickField(lead, "location", "Location"),
    pickField(lead, "phone", "Phone"),
    pickField(lead, "score", "Score"),
    pickField(lead, "classification", "Classification"),
    pickField(lead, "status", "Status"),
    pickField(lead, "source", "Source"),
    pickField(lead, "transcript", "Transcript"),
    pickField(lead, "summary", "Summary"),
    pickField(lead, "notes", "Notes"),
  ];
  // RAW keeps phone leading zeros and ISO timestamps exactly as written.
  const res = await sheetsFetch({
    path: `/v4/spreadsheets/${spreadsheetId}/values/${LEADS_SHEET}!A1:append?valueInputOption=RAW`,
    method: "POST",
    body: { values: [values] },
    fetchImpl: deps.fetchImpl,
  });
  const updatedRange = res?.updates?.updatedRange;
  const match = String(updatedRange || "").match(/![A-Z]+(\d+)/);
  let row = match ? Number(match[1]) : null;
  if (!row) {
    const column = await sheetsFetch({
      path: `/v4/spreadsheets/${spreadsheetId}/values/${LEADS_SHEET}!A:A`,
      fetchImpl: deps.fetchImpl,
    });
    row = (column?.values?.length || 1) + 1;
  }
  return { success: true, row };
}

async function getLeads(deps = {}) {
  if (!isSheetsConfigured()) {
    return getLeadsLocal();
  }
  const spreadsheetId = await getSpreadsheetId(deps);
  const res = await sheetsFetch({
    path: `/v4/spreadsheets/${spreadsheetId}/values/${LEADS_SHEET}!A2:N`,
    fetchImpl: deps.fetchImpl,
  });
  const rows = res?.values || [];
  const leads = rows
    .map((row, index) => ({ row, rowNumber: index + 2 }))
    .filter(({ row }) => Array.isArray(row) && row.some((value) => value !== "" && value !== null && value !== undefined))
    .map(({ row, rowNumber }) => ({ ...rowToLead(row), rowNumber }))
    .sort((a, b) => String(b?.Timestamp || "").localeCompare(String(a?.Timestamp || "")));
  return { leads, count: leads.length };
}

async function getLead(rowNumber, deps = {}) {
  if (!isSheetsConfigured()) {
    return getLeadLocal(rowNumber);
  }
  const spreadsheetId = await getSpreadsheetId(deps);
  const res = await sheetsFetch({
    path: `/v4/spreadsheets/${spreadsheetId}/values/${LEADS_SHEET}!A${rowNumber}:N${rowNumber}`,
    fetchImpl: deps.fetchImpl,
  });
  const row = res?.values?.[0];
  if (!Array.isArray(row)) return { lead: null };
  const lead = rowToLead(row);
  lead.rowNumber = rowNumber;
  return { lead };
}

async function updateLeadRow(rowNumber, patch, deps = {}) {
  if (!isSheetsConfigured()) {
    return updateLeadLocal(rowNumber, patch);
  }
  const spreadsheetId = await getSpreadsheetId(deps);
  const current = await sheetsFetch({
    path: `/v4/spreadsheets/${spreadsheetId}/values/${LEADS_SHEET}!A${rowNumber}:N${rowNumber}`,
    fetchImpl: deps.fetchImpl,
  });
  const row = [...(current?.values?.[0] || [])];
  const apply = (key, value) => {
    const idx = LEADS_HEADERS.indexOf(key);
    if (idx >= 0) row[idx] = value;
  };
  if (patch?.status !== undefined) apply("Status", patch.status);
  if (patch?.notes !== undefined) apply("Notes", patch.notes);
  await sheetsFetch({
    method: "PUT",
    path: `/v4/spreadsheets/${spreadsheetId}/values/${LEADS_SHEET}!A${rowNumber}:N${rowNumber}?valueInputOption=RAW`,
    body: { values: [row] },
    fetchImpl: deps.fetchImpl,
  });
  const updated = rowToLead(row);
  updated.rowNumber = rowNumber;
  return { success: true, lead: updated };
}

async function updateLeadStatus(rowNumber, newStatus, deps = {}) {
  return updateLeadRow(rowNumber, { status: newStatus }, deps);
}

async function appendConversation(leadId, role, message, deps = {}) {
  if (!isSheetsConfigured()) {
    return appendConversationLocal(leadId, role, message);
  }
  const spreadsheetId = await getSpreadsheetId(deps);
  await sheetsFetch({
    path: `/v4/spreadsheets/${spreadsheetId}/values/${CONVERSATIONS_SHEET}!A1:append?valueInputOption=RAW`,
    method: "POST",
    body: { values: [[leadId, new Date().toISOString(), role, message]] },
    fetchImpl: deps.fetchImpl,
  });
  return { success: true };
}

export { LEADS_SHEET, CONVERSATIONS_SHEET, LEADS_HEADERS, CONVERSATIONS_HEADERS };
export { saveLead, getLeads, getLead, updateLeadRow, updateLeadStatus, appendConversation };
