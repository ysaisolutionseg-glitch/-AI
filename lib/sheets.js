// Google Sheets service — REST API v4 via fetch (no googleapis package).
// JWT service account auth with in-memory token cache (expires every 3600s).

import crypto from "node:crypto";
import { config } from "./config.js";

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

let cachedToken = { access_token: "", expires_at: 0 };

function base64url(input) {
  return Buffer.from(JSON.stringify(input)).toString("base64url");
}

async function getAccessToken({ fetchImpl } = {}) {
  if (cachedToken.access_token && cachedToken.expires_at > Date.now() + 60_000) {
    return cachedToken.access_token;
  }
  const clientEmail = config.google.clientEmail;
  const privateKey = config.google.privateKey;
  if (!clientEmail || !privateKey) {
    throw new Error("Google Sheets service account not configured");
  }
  const header = { alg: "RS256", typ: "JWT" };
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iss: clientEmail,
    scope: "https://www.googleapis.com/auth/spreadsheets",
    aud: "https://sheets.googleapis.com",
    exp: now + 3600,
    iat: now,
  };
  const signingInput = `${base64url(header)}.${base64url(payload)}`;
  const signature = crypto.createSign("RSA-SHA256").update(signingInput).sign(privateKey);
  const jwt = `${signingInput}.${signature.toString("base64url")}`;
  const tokenRes = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }),
  });
  const tokenJson = await tokenRes.json();
  if (!tokenJson.access_token) {
    throw new Error("Failed to get Google Sheets access token");
  }
  cachedToken = { access_token: tokenJson.access_token, expires_at: now + 3600 };
  return cachedToken.access_token;
}

async function sheetsFetch({ path, method = "GET", body, fetchImpl } = {}) {
  const f = fetchImpl || fetch;
  const token = await getAccessToken({ fetchImpl: f });
  const res = await f(`https://sheets.googleapis.com/v4${path}`, {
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
  const configuredId = config.google.spreadsheetId;
  if (configuredId) {
    const res = await sheetsFetch({ path: `/v4/spreadsheets/${configuredId}`, fetchImpl });
    if (res?.spreadsheetId) return configuredId;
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
        body: { requests: [{ addSheet: { properties: { title: sheetName, sheetId: Date.now() } } }] },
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

async function saveLead(lead, deps = {}) {
  const spreadsheetId = await getSpreadsheetId(deps);
  await ensureSheets({ spreadsheetId, fetchImpl: deps.fetchImpl });
  const values = [
    lead.Timestamp ?? new Date().toISOString(),
    lead.Name,
    lead.PropertyType,
    lead.Purpose,
    lead.Budget,
    lead.Location,
    lead.Phone,
    lead.Score,
    lead.Classification,
    lead.Status,
    lead.Source,
    lead.Transcript ?? "",
    lead.Summary ?? "",
    lead.Notes ?? "",
  ];
  const res = await sheetsFetch({
    path: `/v4/spreadsheets/${spreadsheetId}/values/${LEADS_SHEET}!A2:append`,
    method: "POST",
    body: { values: [values] },
    fetchImpl: deps.fetchImpl,
  });
  const appended = res?.updates?.updatedRows ?? 1;
  const lastRow = await sheetsFetch({
    path: `/v4/spreadsheets/${spreadsheetId}/values/${LEADS_SHEET}!A:A`,
    fetchImpl: deps.fetchImpl,
  });
  const lastRowCount = lastRow?.values?.[0]?.length ?? 1;
  return { success: true, row: lastRowCount + appended - 1 };
}

async function getLeads(deps = {}) {
  const spreadsheetId = await getSpreadsheetId(deps);
  const res = await sheetsFetch({
    path: `/v4/spreadsheets/${spreadsheetId}/values/${LEADS_SHEET}!A2:N`,
    fetchImpl: deps.fetchImpl,
  });
  const rows = res?.values || [];
  const leads = rows
    .filter((r) => Array.isArray(r) && r.length > 0)
    .map((r, index) => ({ ...rowToLead(r), rowNumber: index + 2 }))
    .sort((a, b) => String(b?.Timestamp || "").localeCompare(String(a?.Timestamp || "")));
  return { leads, count: leads.length };
}

async function getLead(rowNumber, deps = {}) {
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
    path: `/v4/spreadsheets/${spreadsheetId}/values/${LEADS_SHEET}!A${rowNumber}:N${rowNumber}`,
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
  const spreadsheetId = await getSpreadsheetId(deps);
  await sheetsFetch({
    path: `/v4/spreadsheets/${spreadsheetId}/values/${CONVERSATIONS_SHEET}!A2:append`,
    method: "POST",
    body: { values: [[leadId, new Date().toISOString(), role, message]] },
    fetchImpl: deps.fetchImpl,
  });
  return { success: true };
}

export { LEADS_SHEET, CONVERSATIONS_SHEET, LEADS_HEADERS, CONVERSATIONS_HEADERS };
export { saveLead, getLeads, getLead, updateLeadRow, updateLeadStatus, appendConversation };
