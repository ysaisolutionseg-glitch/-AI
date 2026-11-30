// Local JSON fallback store — used when Google Sheets credentials are missing.
// Keeps the same PascalCase lead shape the Sheets API returns so callers do not
// need to branch on the storage backend.

import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";

const LEADS_FILE = "leads.json";
const CONVERSATIONS_FILE = "conversations.json";

function filePath(name) {
  return path.join(config.dataDir, name);
}

function readArray(name) {
  try {
    const raw = fs.readFileSync(filePath(name), "utf8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
    if (Array.isArray(parsed?.leads)) return parsed.leads;
    return [];
  } catch (err) {
    if (err?.code !== "ENOENT") {
      console.error(`Failed to read ${name}:`, err?.message || err);
    }
    return [];
  }
}

function writeArray(name, list) {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(filePath(name), JSON.stringify(list, null, 2));
}

function pickField(lead, camelKey, pascalKey) {
  const value = lead?.[camelKey] !== undefined ? lead[camelKey] : lead?.[pascalKey];
  return value === undefined || value === null ? "" : value;
}

export function formatBudget(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    if (value.ready === false) return "غير محدد";
    if (value.min !== undefined && value.min !== null && value.max !== undefined && value.max !== null) {
      return value.min === value.max ? String(value.min) : `${value.min}-${value.max}`;
    }
    if (value.amount !== undefined && value.amount !== null) {
      return String(value.amount);
    }
    return value.text ? String(value.text) : "";
  }
  return String(value);
}

/**
 * Normalize a camelCase or PascalCase lead into the stored (PascalCase) shape.
 *
 * @param {object} lead
 * @returns {object}
 */
export function toStoredLead(lead) {
  return {
    Timestamp: pickField(lead, "timestamp", "Timestamp") || new Date().toISOString(),
    Name: pickField(lead, "name", "Name"),
    PropertyType: pickField(lead, "propertyType", "PropertyType"),
    Purpose: pickField(lead, "purpose", "Purpose"),
    Budget: formatBudget(pickField(lead, "budget", "Budget")),
    Location: pickField(lead, "location", "Location"),
    Phone: pickField(lead, "phone", "Phone"),
    Score: pickField(lead, "score", "Score"),
    Classification: pickField(lead, "classification", "Classification"),
    Status: pickField(lead, "status", "Status"),
    Source: pickField(lead, "source", "Source"),
    Transcript: pickField(lead, "transcript", "Transcript"),
    Summary: pickField(lead, "summary", "Summary"),
    Notes: pickField(lead, "notes", "Notes"),
  };
}

export function saveLeadLocal(lead) {
  try {
    const leads = readArray(LEADS_FILE);
    leads.push(toStoredLead(lead));
    writeArray(LEADS_FILE, leads);
    return { success: true, row: leads.length + 1, fallback: true };
  } catch (err) {
    console.error("Local lead save failed:", err?.message || err);
    return { success: false, row: null, fallback: true, error: err?.message || String(err) };
  }
}

export function getLeadsLocal() {
  const leads = readArray(LEADS_FILE)
    .map((lead, index) => ({ ...lead, rowNumber: index + 2 }))
    .sort((a, b) => String(b?.Timestamp || "").localeCompare(String(a?.Timestamp || "")));
  return { leads, count: leads.length };
}

export function getLeadLocal(rowNumber) {
  const leads = readArray(LEADS_FILE);
  const index = Number(rowNumber) - 2;
  if (!Number.isInteger(index) || index < 0 || index >= leads.length) {
    return { lead: null };
  }
  return { lead: { ...leads[index], rowNumber: Number(rowNumber) } };
}

export function updateLeadLocal(rowNumber, patch) {
  const leads = readArray(LEADS_FILE);
  const index = Number(rowNumber) - 2;
  if (!Number.isInteger(index) || index < 0 || index >= leads.length) {
    return { success: false, lead: null };
  }
  const lead = { ...leads[index] };
  if (patch?.status !== undefined) lead.Status = patch.status;
  if (patch?.notes !== undefined) lead.Notes = patch.notes;
  leads[index] = lead;
  try {
    writeArray(LEADS_FILE, leads);
  } catch (err) {
    console.error("Local lead update failed:", err?.message || err);
    return { success: false, lead: null, fallback: true };
  }
  return { success: true, lead: { ...lead, rowNumber: Number(rowNumber) }, fallback: true };
}

export function appendConversationLocal(leadId, role, message) {
  try {
    const conversations = readArray(CONVERSATIONS_FILE);
    conversations.push({
      LeadID: leadId,
      Timestamp: new Date().toISOString(),
      Role: role,
      Message: message,
    });
    writeArray(CONVERSATIONS_FILE, conversations);
    return { success: true, fallback: true };
  } catch (err) {
    console.error("Local conversation save failed:", err?.message || err);
    return { success: false, fallback: true };
  }
}

export function countLeadsTodayLocal() {
  const startOfDay = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
  return readArray(LEADS_FILE).filter((lead) => new Date(lead?.Timestamp || 0) >= startOfDay).length;
}
