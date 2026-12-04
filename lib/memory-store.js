// In-memory fallback store used when DATABASE_URL is not configured.
// It mirrors the PostgreSQL tables and returns the same mapped shapes so the
// rest of the app does not need to branch on the storage backend.

import crypto from "node:crypto";
import { createDefaultTenant, DEFAULT_TENANT_CONFIG, DEFAULT_TENANT_ID } from "./tenant-defaults.js";
import { budgetToColumns, mapConversationRow, mapLeadRow, mapTenantRow } from "./lead-mapper.js";
import { normalizeStatus, statusVariants } from "./lead-status.js";

function seedTenant() {
  const tenant = createDefaultTenant();
  return {
    id: tenant.id,
    name: tenant.name,
    slug: tenant.slug,
    config: { ...tenant.config },
    status: tenant.status,
    subscription: tenant.subscription,
    template_id: "realestate",
    industry: "real-estate",
    attributes: {},
    allowed_origins: [],
    handoff_enabled: false,
    handoff_method: "email",
    handoff_email: null,
    handoff_webhook_url: null,
    handoff_on_status: "Hot",
    created_at: new Date(),
    updated_at: new Date(),
  };
}

const state = {
  tenants: [seedTenant()],
  leads: [],
  conversations: [],
};

export function resetMemoryStore() {
  state.tenants = [seedTenant()];
  state.leads = [];
  state.conversations = [];
}

function resolveTenantId(tenantId) {
  const candidate = String(tenantId || "").trim();
  if (!candidate) return DEFAULT_TENANT_ID;
  const found = state.tenants.find((t) => t.id === candidate || t.slug === candidate);
  return found ? found.id : DEFAULT_TENANT_ID;
}

function dateKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

export function listTenants() {
  return state.tenants.map(mapTenantRow);
}

export function getTenantById(id) {
  const tenantId = String(id || "");
  if (!tenantId) return null;
  return mapTenantRow(state.tenants.find((t) => t.id === tenantId) || null);
}

export function getTenantBySlug(slug) {
  const tenantSlug = String(slug || "");
  if (!tenantSlug) return null;
  return mapTenantRow(state.tenants.find((t) => t.slug === tenantSlug) || null);
}

export function getTenantByClientId(clientId) {
  const id = String(clientId || "");
  if (!id) return null;
  return mapTenantRow(
    state.tenants.find((t) => t.id === id) || state.tenants.find((t) => t.slug === id) || null,
  );
}

export function createTenant(tenant = {}) {
  const row = {
    id: tenant.id || crypto.randomUUID(),
    name: String(tenant.name || "Untitled Agency"),
    slug: String(tenant.slug || `agency-${Date.now()}`),
    config: { ...DEFAULT_TENANT_CONFIG, ...(tenant.config || {}) },
    status: tenant.status || "active",
    subscription: tenant.subscription || "trial",
    template_id: tenant.templateId || "realestate",
    industry: tenant.industry || "real-estate",
    attributes: tenant.attributes || {},
    allowed_origins: Array.isArray(tenant.allowedOrigins) ? tenant.allowedOrigins : [],
    handoff_enabled: Boolean(tenant.handoffEnabled),
    handoff_method: tenant.handoffMethod || "email",
    handoff_email: tenant.handoffEmail || null,
    handoff_webhook_url: tenant.handoffWebhookUrl || null,
    handoff_on_status: tenant.handoffOnStatus || "Hot",
    created_at: new Date(),
    updated_at: new Date(),
  };
  state.tenants.push(row);
  return mapTenantRow(row);
}

export function updateTenant(id, patch = {}) {
  const index = state.tenants.findIndex((t) => t.id === String(id || ""));
  if (index === -1) return null;
  const current = state.tenants[index];
  state.tenants[index] = {
    ...current,
    ...patch,
    id: current.id,
    config: { ...current.config, ...(patch.config || {}) },
    updated_at: new Date(),
  };
  return mapTenantRow(state.tenants[index]);
}

export function saveLead(lead = {}) {
  const tenantId = resolveTenantId(lead.tenantId ?? lead.tenant_id);
  const budget = budgetToColumns(lead.budget ?? lead.Budget);
  const now = new Date();
  const status = String(lead.status ?? lead.Status ?? "new").trim() || "new";
  const row = {
    id: crypto.randomUUID(),
    tenant_id: tenantId,
    name: String(lead.name ?? lead.Name ?? "").trim(),
    property_type: lead.propertyType ?? lead.property_type ?? lead.PropertyType ?? null,
    purpose: lead.purpose ?? lead.Purpose ?? null,
    budget_min: budget.min,
    budget_max: budget.max,
    budget_currency: lead.budgetCurrency ?? lead.budget_currency ?? "EGP",
    location: lead.location ?? lead.Location ?? null,
    phone: String(lead.phone ?? lead.Phone ?? "").trim(),
    score: Number(lead.score ?? lead.Score ?? 0) || 0,
    classification: lead.classification ?? lead.Classification ?? "Unqualified",
    status,
    source: lead.source ?? lead.Source ?? "chat",
    utm_source: lead.utmSource ?? lead.utm_source ?? null,
    utm_campaign: lead.utmCampaign ?? lead.utm_campaign ?? null,
    transcript: lead.transcript ?? lead.Transcript ?? null,
    summary: lead.summary ?? lead.Summary ?? null,
    notes: lead.notes ?? lead.Notes ?? null,
    attributes: lead.attributes && typeof lead.attributes === "object" ? lead.attributes : {},
    contacted_at: normalizeStatus(status) === "contacted" ? now : null,
    status_changed_at: now,
    handoff_status: lead.handoffStatus ?? lead.HandoffStatus ?? null,
    handoff_sent_at: lead.handoffSentAt ?? lead.HandoffSentAt ?? null,
    handoff_error: lead.handoffError ?? lead.HandoffError ?? null,
    handoff_method: lead.handoffMethod ?? lead.HandoffMethod ?? null,
    created_at: now,
    updated_at: now,
  };
  state.leads.push(row);
  return { success: true, id: row.id };
}

export function getLeads(filters = {}) {
  const {
    tenantId,
    classification,
    status,
    from,
    to,
    search,
    limit = 100,
    offset = 0,
  } = filters;

  let rows = state.leads.slice();
  if (tenantId) rows = rows.filter((row) => row.tenant_id === tenantId);
  if (classification) rows = rows.filter((row) => row.classification === classification);
  if (status) {
    const variants = statusVariants(status).map((value) => value.toLowerCase());
    rows = rows.filter((row) => variants.includes(String(row.status || "").toLowerCase()));
  } else rows = rows.filter((row) => row.status !== "Deleted");
  if (from) rows = rows.filter((row) => dateKey(row.created_at) >= String(from));
  if (to) rows = rows.filter((row) => dateKey(row.created_at) <= String(to));
  if (search) {
    const q = String(search).trim().toLowerCase();
    rows = rows.filter((row) =>
      [row.name, row.phone, row.location, row.property_type, row.purpose]
        .filter(Boolean)
        .map((value) => String(value))
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }

  rows.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  const count = rows.length;
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  return { leads: rows.slice(safeOffset, safeOffset + safeLimit).map(mapLeadRow), count };
}

export function getLead(id) {
  const row = state.leads.find((lead) => lead.id === String(id || ""));
  return { lead: mapLeadRow(row || null) };
}

const UPDATE_FIELDS = {
  status: "status",
  notes: "notes",
  summary: "summary",
  classification: "classification",
  score: "score",
  name: "name",
  phone: "phone",
  location: "location",
  propertyType: "property_type",
  property_type: "property_type",
  purpose: "purpose",
  source: "source",
  utmSource: "utm_source",
  utm_source: "utm_source",
  utmCampaign: "utm_campaign",
  utm_campaign: "utm_campaign",
  transcript: "transcript",
  handoffStatus: "handoff_status",
  handoff_status: "handoff_status",
  handoffSentAt: "handoff_sent_at",
  handoff_sent_at: "handoff_sent_at",
  handoffError: "handoff_error",
  handoff_error: "handoff_error",
  handoffMethod: "handoff_method",
  handoff_method: "handoff_method",
};

export function updateLead(id, updates = {}) {
  const index = state.leads.findIndex((lead) => lead.id === String(id || ""));
  if (index === -1) return { success: false, lead: null };
  const row = { ...state.leads[index] };
  for (const [key, column] of Object.entries(UPDATE_FIELDS)) {
    if (Object.prototype.hasOwnProperty.call(updates, key)) {
      row[column] = updates[key];
    }
  }
  if (Object.prototype.hasOwnProperty.call(updates, "status")) {
    row.status = String(updates.status ?? "").trim();
    row.status_changed_at = new Date();
    if (normalizeStatus(row.status) === "contacted" && !row.contacted_at) {
      row.contacted_at = new Date();
    }
  }
  row.updated_at = new Date();
  state.leads[index] = row;
  return { success: true, lead: mapLeadRow(row) };
}

export function deleteLead(id) {
  return updateLead(id, { status: "Deleted" });
}

export function saveConversation(leadId, tenantId, role, message) {
  const row = {
    id: crypto.randomUUID(),
    lead_id: leadId || null,
    tenant_id: resolveTenantId(tenantId),
    role: String(role || "user"),
    message: String(message ?? ""),
    created_at: new Date(),
  };
  state.conversations.push(row);
  return { success: true, id: row.id };
}

export function getConversations(leadId) {
  const conversations = state.conversations
    .filter((row) => row.lead_id === String(leadId || ""))
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
    .map(mapConversationRow);
  return { conversations };
}

export function getAnalytics(tenantId, days = 7) {
  const windowDays = Math.max(Number(days) || 7, 1);
  const since = Date.now() - windowDays * 24 * 60 * 60 * 1000;
  const rows = state.leads.filter(
    (row) =>
      row.status !== "Deleted" &&
      (!tenantId || row.tenant_id === tenantId) &&
      new Date(row.created_at).getTime() >= since,
  );

  const byClassification = {};
  const byStatus = {};
  const bySource = {};
  const byDayMap = {};
  for (const row of rows) {
    byClassification[row.classification || "Unqualified"] =
      (byClassification[row.classification || "Unqualified"] || 0) + 1;
    byStatus[row.status || "New Lead"] = (byStatus[row.status || "New Lead"] || 0) + 1;
    bySource[row.source || "chat"] = (bySource[row.source || "chat"] || 0) + 1;
    const day = dateKey(row.created_at);
    byDayMap[day] = (byDayMap[day] || 0) + 1;
  }

  return {
    total: rows.length,
    byClassification,
    byStatus,
    bySource,
    byDay: Object.entries(byDayMap)
      .map(([date, count]) => ({ date, count }))
      .sort((a, b) => a.date.localeCompare(b.date)),
  };
}

export function countLeadsToday() {
  const startOfDay = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
  return state.leads.filter((lead) => new Date(lead?.created_at || lead?.createdAt || 0) >= startOfDay).length;
}

export function exportSnapshot() {
  return {
    tenants: state.tenants.map((row) => ({ ...row })),
    leads: state.leads.map((row) => ({ ...row })),
    conversations: state.conversations.map((row) => ({ ...row })),
    exportedAt: new Date().toISOString(),
  };
}

export function restoreSnapshot(snapshot = {}) {
  if (Array.isArray(snapshot.tenants)) {
    state.tenants = snapshot.tenants.map((row) => ({
      ...row,
      created_at: row.created_at ? new Date(row.created_at) : new Date(),
      updated_at: row.updated_at ? new Date(row.updated_at) : new Date(),
    }));
  }
  if (Array.isArray(snapshot.leads)) {
    state.leads = snapshot.leads.map((row) => ({
      ...row,
      created_at: row.created_at ? new Date(row.created_at) : new Date(),
      updated_at: row.updated_at ? new Date(row.updated_at) : new Date(),
    }));
  }
  if (Array.isArray(snapshot.conversations)) {
    state.conversations = snapshot.conversations.map((row) => ({
      ...row,
      created_at: row.created_at ? new Date(row.created_at) : new Date(),
    }));
  }
  return {
    restored: {
      tenants: state.tenants.length,
      leads: state.leads.length,
      conversations: state.conversations.length,
    },
  };
}
