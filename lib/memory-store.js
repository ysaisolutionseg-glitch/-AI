// In-memory fallback store used when DATABASE_URL is not configured.
// It mirrors the PostgreSQL tables and returns the same mapped shapes so the
// rest of the app does not need to branch on the storage backend.

import crypto from "node:crypto";
import { createDefaultTenant, DEFAULT_TENANT_CONFIG, DEFAULT_TENANT_ID } from "./tenant-defaults.js";
import { budgetToColumns, mapChannelConfigRow, mapChannelSessionRow, mapConversationRow, mapFollowupJobRow, mapKnowledgeFileRow, mapKnowledgeChunkRow, mapKnowledgeRowRow, mapLeadRow, mapTenantRow, mapTenantUserRow } from "./lead-mapper.js";
import { normalizeStatus, statusVariants } from "./lead-status.js";
import {
  DEFAULT_FOLLOWUP_MAX_TOUCHES,
  DEFAULT_QUIET_HOURS,
  buildFollowupSchedule,
  validateQuietHours,
} from "./followup.js";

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
    followup_enabled: false,
    followup_sequence: [],
    followup_quiet_hours: { ...DEFAULT_QUIET_HOURS },
    followup_max_touches: DEFAULT_FOLLOWUP_MAX_TOUCHES,
    created_at: new Date(),
    updated_at: new Date(),
  };
}

const state = {
  tenants: [seedTenant()],
  leads: [],
  conversations: [],
  followup_jobs: [],
  channel_configs: [],
  channel_sessions: [],
  knowledge_files: [],
  knowledge_rows: [],
  knowledge_chunks: [],
  projects: [],
  units: [],
  llmUsage: new Map(),
  tenant_users: [],
  notifications: [],
  llmEvents: [],
  knowledgeGaps: [],
};

export function resetMemoryStore() {
  state.tenants = [seedTenant()];
  state.leads = [];
  state.conversations = [];
  state.followup_jobs = [];
  state.channel_configs = [];
  state.channel_sessions = [];
  state.knowledge_files = [];
  state.knowledge_rows = [];
  state.knowledge_chunks = [];
  state.projects = [];
  state.units = [];
  state.llmUsage.clear();
  state.admin_audit_log = [];
  state.tenant_users = [];
  state.notifications = [];
  state.llmEvents = [];
  state.knowledgeGaps = [];
}

export function resolveTenantId(tenantId) {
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

/**
 * Generate a free `agency-<timestamp>` slug for tenants created without one,
 * so the store never returns null for a slug the caller did not choose.
 *
 * @returns {string}
 */
function nextFreeAgencySlug() {
  const taken = new Set(state.tenants.map((row) => row.slug));
  const stamp = Date.now();
  let candidate = `agency-${stamp}`;
  for (let suffix = 2; taken.has(candidate); suffix += 1) {
    candidate = `agency-${stamp}-${suffix}`;
  }
  return candidate;
}

export function createTenant(tenant = {}) {
  const slug = String(tenant.slug || "").trim() || nextFreeAgencySlug();
  // Mirror the SQL UNIQUE constraint: a conflicting slug surfaces as null so
  // the caller can retry a fresh auto-slug or answer 409, and a duplicate
  // slug can never be persisted.
  if (state.tenants.some((row) => row.slug === slug)) {
    return null;
  }
  const row = {
    id: tenant.id || crypto.randomUUID(),
    name: String(tenant.name || "Untitled Agency"),
    slug,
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
    followup_enabled: Boolean(tenant.followupEnabled),
    followup_sequence: Array.isArray(tenant.followupSequence) ? tenant.followupSequence : [],
    followup_quiet_hours:
      tenant.followupQuietHours && typeof tenant.followupQuietHours === "object"
        ? tenant.followupQuietHours
        : { ...DEFAULT_QUIET_HOURS },
    followup_max_touches: Number.isFinite(Number(tenant.followupMaxTouches))
      ? Number(tenant.followupMaxTouches)
      : DEFAULT_FOLLOWUP_MAX_TOUCHES,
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

/**
 * Extract the tenant-scoped idempotency key of a lead (design §7.2). Only a
 * non-empty string counts; blank or non-string values are ignored so the
 * PostgreSQL partial index and this store agree on what is keyed.
 *
 * @param {object} lead
 * @returns {string | null}
 */
export function extractIdempotencyKey(lead = {}) {
  const attributes = lead.attributes;
  if (!attributes || typeof attributes !== "object") return null;
  const key = attributes.idempotency_key;
  if (typeof key !== "string") return null;
  const trimmed = key.trim();
  return trimmed || null;
}

export function saveLead(lead = {}) {
  const tenantId = resolveTenantId(lead.tenantId ?? lead.tenant_id);
  // Mirror the tenant-scoped unique index on leads (tenant_id,
  // attributes->>'idempotency_key'): a replayed key never creates a second
  // lead and surfaces as an explicit duplicate result instead of an insert.
  const idempotencyKey = extractIdempotencyKey(lead);
  if (idempotencyKey) {
    const existing = state.leads.find(
      (row) =>
        row.tenant_id === tenantId &&
        String(row.attributes?.idempotency_key ?? "").trim() === idempotencyKey,
    );
    if (existing) {
      return { success: false, duplicate: true, id: existing.id };
    }
  }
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

/**
 * Raw lead rows for analytics reports (no pagination, hidden deleted leads).
 *
 * One row per lead (weight 1 for the count-weighted report builders), each
 * carrying a `phone_count` presence indicator (0/1) so memory and the SQL
 * backend agree on phone-presence aggregation for the /api/analytics funnel.
 *
 * @param {object} [filters]
 * @returns {object[]}
 */
export function getLeadsForAnalytics({ tenantId, from, to } = {}) {
  let rows = state.leads.filter((row) => row.status !== "Deleted");
  if (tenantId) rows = rows.filter((row) => row.tenant_id === tenantId);
  if (from) rows = rows.filter((row) => dateKey(row.created_at) >= String(from));
  if (to) rows = rows.filter((row) => dateKey(row.created_at) <= String(to));
  return rows.map((row) => ({
    status: row.status,
    classification: row.classification,
    source: row.source,
    location: row.location,
    created_at: row.created_at,
    phone_count: String(row.phone ?? "").trim() ? 1 : 0,
  }));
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
    if (["won", "lost", "deleted"].includes(normalizeStatus(row.status))) {
      cancelFollowupsForLead(row.id, "lead-closed");
    }
  }
  row.updated_at = new Date();
  state.leads[index] = row;
  return { success: true, lead: mapLeadRow(row) };
}

export function deleteLead(id) {
  return updateLead(id, { status: "Deleted" });
}

export function saveConversation(leadId, tenantId, role, message, meta = {}) {
  const row = {
    id: crypto.randomUUID(),
    lead_id: leadId || null,
    tenant_id: resolveTenantId(tenantId),
    role: String(role || "user"),
    message: String(message ?? ""),
    channel: String(meta.channel || "web").trim().toLowerCase() || "web",
    external_user_id:
      meta.externalUserId === undefined || meta.externalUserId === null
        ? null
        : String(meta.externalUserId),
    external_message_id:
      meta.externalMessageId === undefined || meta.externalMessageId === null
        ? null
        : String(meta.externalMessageId),
    state: meta.state && typeof meta.state === "object" ? { ...meta.state } : {},
    created_at: new Date(),
  };
  state.conversations.push(row);
  if (row.role === "user" && row.lead_id) {
    cancelFollowupsForLead(row.lead_id, "replied");
  }
  return { success: true, id: row.id };
}

/**
 * Schedule the configured follow-up sequence for a lead. Pending jobs are
 * replaced, while already sent touches are kept, so repeated calls stay
 * idempotent.
 *
 * @param {object} params
 * @param {string} params.leadId
 * @param {string} [params.tenantId]
 * @param {object} [params.settings]
 * @param {Date | string} [params.now]
 * @param {Date | string} [params.startAt]
 * @returns {{scheduled: number, jobs: object[]}}
 */
export function scheduleFollowupsForLead({
  leadId,
  tenantId,
  settings,
  now = new Date(),
  startAt,
} = {}) {
  const lead = state.leads.find((row) => row.id === String(leadId || ""));
  if (!lead) return { scheduled: 0, jobs: [] };
  const resolvedTenantId = resolveTenantId(tenantId || lead.tenant_id);
  const tenant = state.tenants.find((row) => row.id === resolvedTenantId);
  const enabled = Boolean(settings?.enabled ?? tenant?.followup_enabled ?? tenant?.followupEnabled);
  if (!enabled) return { scheduled: 0, jobs: [] };
  const sequence = settings?.sequence ?? tenant?.followup_sequence ?? tenant?.followupSequence ?? [];
  const maxTouches =
    settings?.maxTouches ??
    tenant?.followup_max_touches ??
    tenant?.followupMaxTouches ??
    DEFAULT_FOLLOWUP_MAX_TOUCHES;
  const quietValidation = validateQuietHours(
    settings?.quietHours ?? tenant?.followup_quiet_hours ?? tenant?.followupQuietHours,
  );
  const schedule = buildFollowupSchedule({
    sequence,
    maxTouches,
    startAt: startAt || now,
    quietHours: quietValidation.ok ? quietValidation.quietHours : DEFAULT_QUIET_HOURS,
  });
  if (schedule.length === 0) return { scheduled: 0, jobs: [] };

  const existingTouches = new Set(
    state.followup_jobs
      .filter((job) => job.lead_id === lead.id)
      .map((job) => job.touch_index),
  );
  const timestamp = now instanceof Date ? now : new Date(now);

  const created = [];
  for (const touch of schedule) {
    if (existingTouches.has(touch.touchIndex)) continue;
    const job = {
      id: crypto.randomUUID(),
      tenant_id: resolvedTenantId,
      lead_id: lead.id,
      touch_index: touch.touchIndex,
      delay_hours: touch.delayHours,
      channel: touch.channel,
      message_ar: touch.messageAr,
      message_en: touch.messageEn || null,
      status: "pending",
      attempts: 0,
      scheduled_at: touch.scheduledAt,
      sent_at: null,
      last_error: null,
      created_at: timestamp,
      updated_at: timestamp,
    };
    state.followup_jobs.push(job);
    created.push(job);
  }
  return { scheduled: created.length, jobs: created.map(mapFollowupJobRow) };
}

/**
 * Cancel every pending follow-up for a lead (used when the lead replies or
 * closes).
 *
 * @param {string} leadId
 * @param {string} [reason]
 * @returns {{cancelled: number}}
 */
export function cancelFollowupsForLead(leadId, reason = "cancelled") {
  const id = String(leadId || "");
  let cancelled = 0;
  const now = new Date();
  state.followup_jobs = state.followup_jobs.map((job) => {
    if (job.lead_id !== id || job.status !== "pending") return job;
    cancelled += 1;
    return { ...job, status: "cancelled", last_error: reason, updated_at: now };
  });
  return { cancelled };
}

/**
 * List follow-up jobs, optionally filtered.
 *
 * @param {object} [filters]
 * @returns {{jobs: object[]}}
 */
export function getFollowupJobs({ leadId, tenantId, status, limit } = {}) {
  let rows = [...state.followup_jobs];
  if (leadId) rows = rows.filter((job) => job.lead_id === String(leadId));
  if (tenantId) rows = rows.filter((job) => job.tenant_id === String(tenantId));
  if (status) rows = rows.filter((job) => job.status === status);
  rows.sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at));
  if (limit) rows = rows.slice(0, Math.max(Number(limit) || 0, 0));
  return { jobs: rows.map(mapFollowupJobRow) };
}

/**
 * Atomically claim due jobs for the cron processor.
 *
 * @param {object} [params]
 * @returns {{jobs: object[]}}
 */
export function claimDueFollowupJobs({ now = new Date(), limit = 50 } = {}) {
  const cutoff = now instanceof Date ? now : new Date(now);
  const due = state.followup_jobs
    .filter((job) => job.status === "pending" && new Date(job.scheduled_at) <= cutoff)
    .sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at))
    .slice(0, Math.max(Number(limit) || 0, 0));
  const claimed = [];
  for (const job of due) {
    const stored = state.followup_jobs.find((row) => row.id === job.id);
    if (!stored || stored.status !== "pending") continue;
    stored.status = "sending";
    stored.attempts += 1;
    stored.updated_at = new Date();
    claimed.push(mapFollowupJobRow(stored));
  }
  return { jobs: claimed };
}

/**
 * Update a follow-up job after an attempted send.
 *
 * @param {string} id
 * @param {object} patch
 * @returns {{success: boolean, job: object | null}}
 */
export function updateFollowupJob(id, patch = {}) {
  const index = state.followup_jobs.findIndex((job) => job.id === String(id || ""));
  if (index === -1) return { success: false, job: null };
  const row = { ...state.followup_jobs[index] };
  if (patch.status !== undefined) row.status = String(patch.status);
  if (patch.attempts !== undefined) row.attempts = Number(patch.attempts) || 0;
  if (patch.sentAt !== undefined) row.sent_at = patch.sentAt;
  if (patch.lastError !== undefined) row.last_error = patch.lastError;
  if (patch.scheduledAt !== undefined) row.scheduled_at = patch.scheduledAt;
  row.updated_at = new Date();
  state.followup_jobs[index] = row;
  return { success: true, job: mapFollowupJobRow(row) };
}

export function getConversations(leadId, options = {}) {
  const channel = String(options.channel || "").trim().toLowerCase();
  const targetLeadId = leadId ? String(leadId) : null;
  const conversations = state.conversations
    .filter((row) => (row.lead_id ?? null) === targetLeadId)
    .filter((row) => !channel || String(row.channel || "web").toLowerCase() === channel)
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
    .map(mapConversationRow);
  return { conversations };
}

/**
 * Last N conversation rows of one (tenant, channel, external user) key, in
 * chronological order — the web chat path feeds this to the provider as the
 * turn's history so the model sees the recent conversation. Bounded by
 * `limit` (1..50); an empty/missing user yields no rows.
 *
 * @param {object} input
 * @param {string} input.tenantId
 * @param {string} [input.channel="web"]
 * @param {string} input.externalUserId
 * @param {number} [input.limit=10]
 * @returns {{conversations: object[]}} chronological rows
 */
export function getRecentConversations({ tenantId, channel = "web", externalUserId, limit = 10 } = {}) {
  const resolved = resolveTenantId(tenantId);
  const key = String(channel || "web").trim().toLowerCase() || "web";
  const userId = String(externalUserId ?? "").trim();
  if (!userId) return { conversations: [] };
  const safeLimit = Math.min(Math.max(Number(limit) || 10, 1), 50);
  const conversations = state.conversations
    .filter(
      (row) =>
        row.tenant_id === resolved &&
        String(row.channel || "web").toLowerCase() === key &&
        String(row.external_user_id ?? "") === userId,
    )
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
    .slice(-safeLimit)
    .map(mapConversationRow);
  return { conversations };
}

/**
 * Find the first conversation persisted for one inbound channel message id.
 * Channel webhooks are redelivered by providers, so this lookup powers the
 * (tenant, channel, external_message_id) dedupe before a message is processed.
 *
 * @param {object} input
 * @param {string} input.tenantId
 * @param {string} input.channel
 * @param {string} input.externalMessageId
 * @returns {object|null}
 */
export function findConversationByExternalMessageId({ tenantId, channel, externalMessageId } = {}) {
  const id = String(externalMessageId ?? "").trim();
  if (!id) return null;
  const resolved = resolveTenantId(tenantId);
  const key = String(channel || "").trim().toLowerCase();
  const row = state.conversations.find(
    (candidate) =>
      candidate.tenant_id === resolved &&
      String(candidate.channel || "web").toLowerCase() === key &&
      String(candidate.external_message_id ?? "").trim() === id,
  );
  return mapConversationRow(row || null);
}

// ---- Channel configs and sessions ------------------------------------------

/**
 * List the channel configurations of a tenant.
 *
 * @param {string} tenantId
 * @returns {object[]}
 */
export function listChannelConfigs(tenantId) {
  const resolved = resolveTenantId(tenantId);
  return state.channel_configs
    .filter((row) => row.tenant_id === resolved)
    .sort((a, b) => a.channel.localeCompare(b.channel))
    .map(mapChannelConfigRow);
}

/**
 * Read one channel configuration.
 *
 * @param {string} tenantId
 * @param {string} channel
 * @returns {object|null}
 */
export function getChannelConfig(tenantId, channel) {
  const resolved = resolveTenantId(tenantId);
  const key = String(channel || "").trim().toLowerCase();
  const row = state.channel_configs.find(
    (candidate) => candidate.tenant_id === resolved && candidate.channel === key,
  );
  return mapChannelConfigRow(row || null);
}

/**
 * Create or patch a channel configuration. Omitted fields keep their value.
 *
 * @param {string} tenantId
 * @param {string} channel
 * @param {object} [input]
 * @returns {object|null}
 */
export function upsertChannelConfig(tenantId, channel, { config, enabled } = {}) {
  const resolved = resolveTenantId(tenantId);
  const key = String(channel || "").trim().toLowerCase();
  if (!key) return null;
  const now = new Date();
  const index = state.channel_configs.findIndex(
    (row) => row.tenant_id === resolved && row.channel === key,
  );
  if (index === -1) {
    const row = {
      id: crypto.randomUUID(),
      tenant_id: resolved,
      channel: key,
      config: config && typeof config === "object" ? { ...config } : {},
      enabled: enabled === undefined ? true : Boolean(enabled),
      created_at: now,
      updated_at: now,
    };
    state.channel_configs.push(row);
    return mapChannelConfigRow(row);
  }
  const current = state.channel_configs[index];
  const row = {
    ...current,
    config:
      config && typeof config === "object" ? { ...config } : current.config,
    enabled: enabled === undefined ? current.enabled : Boolean(enabled),
    updated_at: now,
  };
  state.channel_configs[index] = row;
  return mapChannelConfigRow(row);
}

/**
 * Delete a channel configuration.
 *
 * @param {string} tenantId
 * @param {string} channel
 * @returns {{deleted: boolean}}
 */
export function deleteChannelConfig(tenantId, channel) {
  const resolved = resolveTenantId(tenantId);
  const key = String(channel || "").trim().toLowerCase();
  const before = state.channel_configs.length;
  state.channel_configs = state.channel_configs.filter(
    (row) => !(row.tenant_id === resolved && row.channel === key),
  );
  return { deleted: state.channel_configs.length !== before };
}

/**
 * Read one conversation session for (tenant, channel, external user).
 *
 * @param {string} tenantId
 * @param {string} channel
 * @param {string} externalUserId
 * @returns {object|null}
 */
export function getChannelSession(tenantId, channel, externalUserId) {
  const resolved = resolveTenantId(tenantId);
  const key = String(channel || "").trim().toLowerCase();
  const userId = String(externalUserId ?? "").trim();
  const row = state.channel_sessions.find(
    (candidate) =>
      candidate.tenant_id === resolved &&
      candidate.channel === key &&
      candidate.external_user_id === userId,
  );
  return mapChannelSessionRow(row || null);
}

/**
 * Create or patch a conversation session. Omitted fields keep their value.
 *
 * @param {object} input
 * @returns {object|null}
 */
export function upsertChannelSession({
  tenantId,
  channel,
  externalUserId,
  leadId,
  state: sessionState,
  optedOut,
  lastInboundAt,
  lastOutboundAt,
} = {}) {
  const resolved = resolveTenantId(tenantId);
  const key = String(channel || "").trim().toLowerCase();
  const userId = String(externalUserId ?? "").trim();
  if (!key || !userId) return null;
  const now = new Date();
  const index = state.channel_sessions.findIndex(
    (row) =>
      row.tenant_id === resolved && row.channel === key && row.external_user_id === userId,
  );
  if (index === -1) {
    const row = {
      id: crypto.randomUUID(),
      tenant_id: resolved,
      channel: key,
      external_user_id: userId,
      lead_id: leadId || null,
      state: sessionState && typeof sessionState === "object" ? { ...sessionState } : {},
      opted_out: Boolean(optedOut),
      bot_paused: false,
      paused_by: null,
      paused_at: null,
      last_inbound_at: lastInboundAt || null,
      last_outbound_at: lastOutboundAt || null,
      created_at: now,
      updated_at: now,
    };
    state.channel_sessions.push(row);
    return mapChannelSessionRow(row);
  }
  const current = state.channel_sessions[index];
  const row = {
    ...current,
    lead_id: leadId === undefined ? current.lead_id : leadId || null,
    state:
      sessionState && typeof sessionState === "object"
        ? { ...sessionState }
        : current.state,
    opted_out: optedOut === undefined ? current.opted_out : Boolean(optedOut),
    last_inbound_at: lastInboundAt === undefined ? current.last_inbound_at : lastInboundAt || null,
    last_outbound_at:
      lastOutboundAt === undefined ? current.last_outbound_at : lastOutboundAt || null,
    updated_at: now,
  };
  state.channel_sessions[index] = row;
  return mapChannelSessionRow(row);
}

/**
 * Set the human-takeover pause state of one session, scoped by tenant.
 * Pausing records who paused and when; resuming clears all three fields.
 *
 * @param {string} tenantId
 * @param {string} sessionId
 * @param {object} input
 * @param {boolean} input.paused
 * @param {string} [input.by]
 * @returns {object|null}
 */
export function setChannelSessionPause(tenantId, sessionId, { paused, by } = {}) {
  const resolved = resolveTenantId(tenantId);
  const id = String(sessionId ?? "").trim();
  if (!id) return null;
  const index = state.channel_sessions.findIndex(
    (row) => row.id === id && row.tenant_id === resolved,
  );
  if (index === -1) return null;
  const shouldPause = Boolean(paused);
  const now = new Date();
  const row = {
    ...state.channel_sessions[index],
    bot_paused: shouldPause,
    paused_by: shouldPause ? String(by ?? "admin").trim() || "admin" : null,
    paused_at: shouldPause ? now : null,
    updated_at: now,
  };
  state.channel_sessions[index] = row;
  return mapChannelSessionRow(row);
}

/**
 * Attach earlier (lead-less) transcript rows of one channel user to a lead
 * once that lead is created, so the full conversation is auditable.
 *
 * @param {object} input
 * @returns {{linked: number}}
 */
export function linkConversationsToLead({ tenantId, channel, externalUserId, leadId } = {}) {
  if (!leadId) return { linked: 0 };
  const resolved = resolveTenantId(tenantId);
  const key = String(channel || "").trim().toLowerCase();
  const userId = String(externalUserId ?? "").trim();
  let linked = 0;
  state.conversations = state.conversations.map((row) => {
    if (
      row.lead_id === null &&
      row.tenant_id === resolved &&
      String(row.channel || "web").toLowerCase() === key &&
      String(row.external_user_id ?? "") === userId
    ) {
      linked += 1;
      return { ...row, lead_id: String(leadId) };
    }
    return row;
  });
  return { linked };
}

/**
 * Count leads and messages attributed to a channel.
 *
 * @param {string} tenantId
 * @param {string} channel
 * @returns {{leads: number, messages: number}}
 */
export function getChannelStats(tenantId, channel) {
  const resolved = resolveTenantId(tenantId);
  const key = String(channel || "").trim().toLowerCase();
  const leads = state.leads.filter(
    (row) =>
      row.tenant_id === resolved &&
      row.status !== "Deleted" &&
      String(row.source || "").toLowerCase() === key,
  ).length;
  const messages = state.conversations.filter(
    (row) =>
      row.tenant_id === resolved && String(row.channel || "web").toLowerCase() === key,
  ).length;
  return { leads, messages };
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

// ---- LLM usage and provider counts (admin usage/overview APIs) --------------

/**
 * List in-memory llm_usage rows whose stored UTC date string falls inside
 * [from, to] (inclusive). The comparison is a plain `YYYY-MM-DD` string
 * comparison — never Date parsing — so monthly aggregation boundaries match
 * the PostgreSQL path exactly. Rows are normalized to the same camelCase
 * shape `{ tenantId, date, tokens, messages, cost, byProvider }` and sorted
 * by tenantId then date.
 *
 * @param {{from?: string, to?: string}} [range]
 * @returns {object[]}
 */
export function listLLMUsageInRange({ from, to } = {}) {
  const rows = [];
  for (const entry of state.llmUsage.values()) {
    if (!entry || typeof entry.date !== "string") continue;
    if (from && entry.date < String(from)) continue;
    if (to && entry.date > String(to)) continue;
    rows.push({
      tenantId: entry.tenantId,
      date: entry.date,
      tokens: Number(entry.tokens) || 0,
      messages: Number(entry.messages) || 0,
      cost: Number(entry.cost) || 0,
      byProvider:
        entry.byProvider && typeof entry.byProvider === "object" ? { ...entry.byProvider } : {},
    });
  }
  rows.sort((a, b) => {
    if (a.tenantId !== b.tenantId) return a.tenantId < b.tenantId ? -1 : 1;
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return 0;
  });
  return rows;
}

/**
 * AI provider registry counts. The in-memory store has no ai_providers table
 * (the registry is PostgreSQL-only), so it always reports zeros.
 *
 * @returns {{total: number, enabled: number}}
 */
export function getProviderCounts() {
  return { total: 0, enabled: 0 };
}

export function exportSnapshot() {
  return {
    tenants: state.tenants.map((row) => ({ ...row })),
    leads: state.leads.map((row) => ({ ...row })),
    conversations: state.conversations.map((row) => ({ ...row })),
    followupJobs: state.followup_jobs.map((row) => ({ ...row })),
    channelConfigs: state.channel_configs.map((row) => ({ ...row })),
    channelSessions: state.channel_sessions.map((row) => ({ ...row })),
    knowledgeFiles: state.knowledge_files.map((row) => ({
      ...row,
      file_data: row.file_data ? Buffer.from(row.file_data).toString("base64") : null,
    })),
    knowledgeRows: state.knowledge_rows.map((row) => ({ ...row })),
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
  if (Array.isArray(snapshot.followupJobs)) {
    state.followup_jobs = snapshot.followupJobs.map((row) => ({
      ...row,
      scheduled_at: row.scheduled_at ? new Date(row.scheduled_at) : new Date(),
      sent_at: row.sent_at ? new Date(row.sent_at) : null,
      created_at: row.created_at ? new Date(row.created_at) : new Date(),
      updated_at: row.updated_at ? new Date(row.updated_at) : new Date(),
    }));
  }
  if (Array.isArray(snapshot.channelConfigs)) {
    state.channel_configs = snapshot.channelConfigs.map((row) => ({
      ...row,
      config: row.config && typeof row.config === "object" ? { ...row.config } : {},
      created_at: row.created_at ? new Date(row.created_at) : new Date(),
      updated_at: row.updated_at ? new Date(row.updated_at) : new Date(),
    }));
  }
  if (Array.isArray(snapshot.channelSessions)) {
    state.channel_sessions = snapshot.channelSessions.map((row) => ({
      ...row,
      state: row.state && typeof row.state === "object" ? { ...row.state } : {},
      last_inbound_at: row.last_inbound_at ? new Date(row.last_inbound_at) : null,
      last_outbound_at: row.last_outbound_at ? new Date(row.last_outbound_at) : null,
      created_at: row.created_at ? new Date(row.created_at) : new Date(),
      updated_at: row.updated_at ? new Date(row.updated_at) : new Date(),
    }));
  }
  if (Array.isArray(snapshot.knowledgeFiles)) {
    state.knowledge_files = snapshot.knowledgeFiles.map((row) => ({
      ...row,
      columns: Array.isArray(row.columns) ? row.columns : [],
      mapping: row.mapping && typeof row.mapping === "object" ? { ...row.mapping } : {},
      metadata: row.metadata && typeof row.metadata === "object" ? { ...row.metadata } : {},
      errors: Array.isArray(row.errors) ? row.errors : [],
      file_data: row.file_data ? Buffer.from(row.file_data, "base64") : null,
      created_at: row.created_at ? new Date(row.created_at) : new Date(),
      updated_at: row.updated_at ? new Date(row.updated_at) : new Date(),
    }));
  }
  if (Array.isArray(snapshot.knowledgeRows)) {
    state.knowledge_rows = snapshot.knowledgeRows.map((row) => ({
      ...row,
      data: row.data && typeof row.data === "object" ? { ...row.data } : {},
      created_at: row.created_at ? new Date(row.created_at) : new Date(),
    }));
  }
  return {
    restored: {
      tenants: state.tenants.length,
      leads: state.leads.length,
      conversations: state.conversations.length,
      followupJobs: state.followup_jobs.length,
      channelConfigs: state.channel_configs.length,
      channelSessions: state.channel_sessions.length,
      knowledgeFiles: state.knowledge_files.length,
      knowledgeRows: state.knowledge_rows.length,
    },
  };
}

function knowledgeTenantId(tenantId) {
  const candidate = String(tenantId || "").trim();
  return candidate || DEFAULT_TENANT_ID;
}

// ---- Knowledge base -------------------------------------------------------

function knowledgeFileColumns(input = {}) {
  return {
    name: String(input.name ?? input.originalName ?? "file").trim() || "file",
    original_name: String(input.originalName ?? input.name ?? "file").trim() || "file",
    file_type: String(input.fileType ?? "xlsx").trim().toLowerCase(),
    mime_type: input.mimeType ?? null,
    size_bytes: Number(input.sizeBytes ?? 0) || 0,
    row_count: Number(input.rowCount ?? 0) || 0,
    error_count: Number(input.errorCount ?? 0) || 0,
    columns: Array.isArray(input.columns) ? input.columns : [],
    mapping: input.mapping && typeof input.mapping === "object" ? { ...input.mapping } : {},
    metadata: input.metadata && typeof input.metadata === "object" ? { ...input.metadata } : {},
    errors: Array.isArray(input.errors) ? input.errors : [],
    checksum: input.checksum ? String(input.checksum) : null,
    status: String(input.status ?? "ready"),
    file_data: Buffer.isBuffer(input.buffer) ? input.buffer : input.fileData || null,
    chunks_count: Number(input.chunksCount ?? input.chunks_count ?? 0) || 0,
    embedding_model: input.embeddingModel ?? input.embedding_model ?? null,
    embedding_dimension: input.embeddingDimension ?? input.embedding_dimension ? Number(input.embeddingDimension ?? input.embedding_dimension) : null,
    vector_indexed_at: input.vectorIndexedAt ?? input.vector_indexed_at ?? null,
  };
}

/**
 * Create a knowledge file. A repeated tenant checksum updates the existing row
 * so a re-upload is idempotent instead of creating a duplicate.
 *
 * @param {object} input
 * @returns {object}
 */
export function createKnowledgeFile(input = {}) {
  const tenantId = resolveTenantId(input.tenantId);
  const values = knowledgeFileColumns(input);
  const now = new Date();
  const existing = values.checksum
    ? state.knowledge_files.find(
        (row) => row.tenant_id === tenantId && row.checksum === values.checksum,
      )
    : null;
  if (existing) {
    Object.assign(existing, values, { updated_at: now });
    return mapKnowledgeFileRow(existing);
  }
  const row = {
    id: crypto.randomUUID(),
    tenant_id: tenantId,
    ...values,
    created_at: now,
    updated_at: now,
  };
  state.knowledge_files.push(row);
  return mapKnowledgeFileRow(row);
}

/**
 * List the knowledge files of a tenant, newest first.
 *
 * @param {string} tenantId
 * @returns {object[]}
 */
export function listKnowledgeFiles(tenantId) {
  const resolved = knowledgeTenantId(tenantId);
  return state.knowledge_files
    .filter((row) => row.tenant_id === resolved)
    .sort((a, b) => b.created_at - a.created_at)
    .map(mapKnowledgeFileRow);
}

/**
 * Read one knowledge file inside its tenant.
 *
 * @param {string} tenantId
 * @param {string} id
 * @returns {object|null}
 */
export function getKnowledgeFile(tenantId, id) {
  const resolved = knowledgeTenantId(tenantId);
  const row = state.knowledge_files.find(
    (candidate) => candidate.tenant_id === resolved && candidate.id === String(id),
  );
  return mapKnowledgeFileRow(row || null);
}

/**
 * Look up a knowledge file by tenant checksum for idempotent re-import.
 *
 * @param {string} tenantId
 * @param {string} checksum
 * @returns {object|null}
 */
export function getKnowledgeFileByChecksum(tenantId, checksum) {
  const resolved = knowledgeTenantId(tenantId);
  const row = state.knowledge_files.find(
    (candidate) => candidate.tenant_id === resolved && candidate.checksum === String(checksum),
  );
  return mapKnowledgeFileRow(row || null);
}

/**
 * Patch a knowledge file. Camel-case patch keys map onto their columns.
 *
 * @param {string} tenantId
 * @param {string} id
 * @param {object} patch
 * @returns {object|null}
 */
export function updateKnowledgeFile(tenantId, id, patch = {}) {
  const resolved = knowledgeTenantId(tenantId);
  const row = state.knowledge_files.find(
    (candidate) => candidate.tenant_id === resolved && candidate.id === String(id),
  );
  if (!row) return null;
  const mapping = {
    name: "name",
    originalName: "original_name",
    fileType: "file_type",
    mimeType: "mime_type",
    sizeBytes: "size_bytes",
    rowCount: "row_count",
    errorCount: "error_count",
    columns: "columns",
    mapping: "mapping",
    metadata: "metadata",
    errors: "errors",
    checksum: "checksum",
    status: "status",
  };
  for (const [key, value] of Object.entries(patch)) {
    const column = mapping[key];
    if (!column) continue;
    row[column] = value;
  }
  row.updated_at = new Date();
  return mapKnowledgeFileRow(row);
}

/**
 * Hard-delete a knowledge file and its rows.
 *
 * @param {string} tenantId
 * @param {string} id
 * @returns {{deleted: boolean}}
 */
export function deleteKnowledgeFile(tenantId, id) {
  const resolved = knowledgeTenantId(tenantId);
  const index = state.knowledge_files.findIndex(
    (candidate) => candidate.tenant_id === resolved && candidate.id === String(id),
  );
  if (index === -1) return { deleted: false };
  state.knowledge_files.splice(index, 1);
  state.knowledge_rows = state.knowledge_rows.filter(
    (row) => !(row.tenant_id === resolved && row.file_id === String(id)),
  );
  return { deleted: true };
}

/**
 * Replace every row of a knowledge file atomically.
 *
 * @param {string} tenantId
 * @param {string} fileId
 * @param {object[]} rows
 * @returns {{inserted: number}}
 */
export function replaceKnowledgeRows(tenantId, fileId, rows = []) {
  const resolved = knowledgeTenantId(tenantId);
  state.knowledge_rows = state.knowledge_rows.filter(
    (row) => !(row.tenant_id === resolved && row.file_id === String(fileId)),
  );
  const now = new Date();
  for (const row of rows) {
    state.knowledge_rows.push({
      id: crypto.randomUUID(),
      tenant_id: resolved,
      file_id: String(fileId),
      row_index: Number(row.rowIndex ?? row.row_index ?? 0) || 0,
      data: row.data && typeof row.data === "object" ? { ...row.data } : {},
      search_text: String(row.searchText ?? row.search_text ?? ""),
      created_at: now,
    });
  }
  return { inserted: rows.length };
}

/**
 * Read a page of rows for one file inside its tenant.
 *
 * @param {string} tenantId
 * @param {string} fileId
 * @param {{limit?: number, offset?: number}} [options]
 * @returns {{rows: object[], total: number}}
 */
export function getKnowledgeRows(tenantId, fileId, { limit = 100, offset = 0 } = {}) {
  const resolved = knowledgeTenantId(tenantId);
  const rows = state.knowledge_rows
    .filter((row) => row.tenant_id === resolved && row.file_id === String(fileId))
    .sort((a, b) => a.row_index - b.row_index);
  const start = Math.max(0, Number(offset) || 0);
  const end = start + Math.max(0, Number(limit) || 0);
  return {
    rows: rows.slice(start, end).map(mapKnowledgeRowRow),
    total: rows.length,
  };
}

/**
 * Search knowledge rows of one tenant. Every term must appear in the row text.
 *
 * @param {string} tenantId
 * @param {{terms?: string[], limit?: number}} [options]
 * @returns {object[]}
 */
export function searchKnowledgeRows(tenantId, { terms = [], limit = 5 } = {}) {
  const resolved = knowledgeTenantId(tenantId);
  const normalized = terms
    .map((term) => String(term || "").trim().toLowerCase())
    .filter(Boolean);
  if (normalized.length === 0) return [];
  const max = Math.max(1, Number(limit) || 5);
  return state.knowledge_rows
    .filter((row) => row.tenant_id === resolved)
    .filter((row) => {
      const text = String(row.search_text || "").toLowerCase();
      return normalized.every((term) => text.includes(term));
    })
    .slice(0, max)
    .map(mapKnowledgeRowRow);
}

/**
 * Count the knowledge files of a tenant.
 *
 * @param {string} tenantId
 * @returns {number}
 */
export function countKnowledgeFiles(tenantId) {
  const resolved = knowledgeTenantId(tenantId);
  return state.knowledge_files.filter((row) => row.tenant_id === resolved).length;
}

/**
 * Read the original upload bytes of a file inside its tenant. Used only for
 * re-indexing; the public mapper never exposes this buffer.
 *
 * @param {string} tenantId
 * @param {string} id
 * @returns {Buffer|null}
 */
export function getKnowledgeFileData(tenantId, id) {
  const resolved = knowledgeTenantId(tenantId);
  const row = state.knowledge_files.find(
    (candidate) => candidate.tenant_id === resolved && candidate.id === String(id),
  );
  if (!row || !row.file_data) return null;
  return Buffer.isBuffer(row.file_data) ? Buffer.from(row.file_data) : Buffer.from(row.file_data);
}

// ---- Knowledge chunks (pgvector) -------------------------------------------

/**
 * Create knowledge chunks for a file.
 * @param {string} tenantId
 * @param {string} fileId
 * @param {object[]} chunks - Array of { chunkIndex, content, embedding?, tokens }
 * @returns {{inserted: number}}
 */
export function createKnowledgeChunks(tenantId, fileId, chunks = []) {
  const resolved = knowledgeTenantId(tenantId);
  const now = new Date();
  for (const chunk of chunks) {
    state.knowledge_chunks.push({
      id: crypto.randomUUID(),
      tenant_id: resolved,
      file_id: String(fileId),
      chunk_index: Number(chunk.chunkIndex ?? 0),
      content: String(chunk.content ?? ""),
      embedding: chunk.embedding || null, // In-memory store doesn't do vector search
      tokens: Number(chunk.tokens ?? 0),
      created_at: now,
    });
  }
  return { inserted: chunks.length };
}

/**
 * Read a page of chunks for one file inside its tenant.
 * @param {string} tenantId
 * @param {string} fileId
 * @param {{limit?: number, offset?: number}} [options]
 * @returns {{rows: object[], total: number}}
 */
export function getKnowledgeChunks(tenantId, fileId, { limit = 100, offset = 0 } = {}) {
  const resolved = knowledgeTenantId(tenantId);
  const chunks = state.knowledge_chunks
    .filter((chunk) => chunk.tenant_id === resolved && chunk.file_id === String(fileId))
    .sort((a, b) => a.chunk_index - b.chunk_index);
  const start = Math.max(0, Number(offset) || 0);
  const end = start + Math.max(0, Number(limit) || 0);
  return {
    rows: chunks.slice(start, end).map(mapKnowledgeChunkRow),
    total: chunks.length,
  };
}

/**
 * Delete all chunks for a file.
 * @param {string} tenantId
 * @param {string} fileId
 * @returns {{deleted: number}}
 */
export function deleteKnowledgeChunks(tenantId, fileId) {
  const resolved = knowledgeTenantId(tenantId);
  const before = state.knowledge_chunks.length;
  state.knowledge_chunks = state.knowledge_chunks.filter(
    (chunk) => !(chunk.tenant_id === resolved && chunk.file_id === String(fileId)),
  );
  return { deleted: before - state.knowledge_chunks.length };
}

/**
 * Search knowledge chunks by embedding vector (cosine similarity).
 * In-memory fallback: simple text search on content.
 * @param {string} tenantId
 * @param {{embedding?: number[], query?: string, limit?: number}} options
 * @returns {object[]}
 */
export function searchKnowledgeChunks(tenantId, { embedding, query, limit = 5 } = {}) {
  const resolved = knowledgeTenantId(tenantId);
  const max = Math.max(1, Number(limit) || 5);
  let chunks = state.knowledge_chunks.filter((chunk) => chunk.tenant_id === resolved);

  if (embedding && Array.isArray(embedding) && embedding.length > 0) {
    // In-memory: no vector search, fall back to text search if query provided
    if (query) {
      const terms = String(query).toLowerCase().split(/\s+/).filter(Boolean);
      chunks = chunks.filter((chunk) =>
        terms.every((term) => chunk.content.toLowerCase().includes(term)),
      );
    }
  } else if (query) {
    const terms = String(query).toLowerCase().split(/\s+/).filter(Boolean);
    chunks = chunks.filter((chunk) =>
      terms.every((term) => chunk.content.toLowerCase().includes(term)),
    );
  }

  return chunks.slice(0, max).map((chunk) => ({
    ...mapKnowledgeChunkRow(chunk),
    score: 0.9, // Mock score for in-memory fallback
  }));
}

/**
 * Set vector indexed timestamp on a knowledge file.
 * @param {string} tenantId
 * @param {string} fileId
 * @returns {object|null}
 */
export function setKnowledgeFileVectorIndexed(tenantId, fileId) {
  const resolved = knowledgeTenantId(tenantId);
  const row = state.knowledge_files.find(
    (candidate) => candidate.tenant_id === resolved && candidate.id === String(fileId),
  );
  if (!row) return null;
  row.vector_indexed_at = new Date();
  row.updated_at = new Date();
  return mapKnowledgeFileRow(row);
}

// ---- Admin audit log --------------------------------------------------------

if (!state.admin_audit_log) {
  state.admin_audit_log = [];
}

export function insertAdminAudit({ actor, action, tenantId, target, details, requestId, ip }) {
  const entry = {
    id: crypto.randomUUID(),
    actor: actor || "admin",
    action,
    tenant_id: tenantId || null,
    target: target || null,
    details: details || null,
    request_id: requestId || crypto.randomBytes(8).toString("hex"),
    ip: ip || null,
    created_at: new Date(),
  };
  state.admin_audit_log.unshift(entry); // newest first
  return entry;
}

export function listAdminAudit({ limit = 100, offset = 0, actor, action, tenantId } = {}) {
  let entries = state.admin_audit_log;
  if (actor) {
    entries = entries.filter((e) => e.actor === actor);
  }
  if (action) {
    entries = entries.filter((e) => e.action === action);
  }
  if (tenantId) {
    entries = entries.filter((e) => e.tenant_id === tenantId);
  }
  const total = entries.length;
  entries = entries.slice(offset, offset + limit);
  return {
    entries: entries.map((e) => ({
      id: e.id,
      actor: e.actor,
      action: e.action,
      tenantId: e.tenant_id,
      target: e.target,
      details: e.details ? JSON.parse(e.details) : null,
      requestId: e.request_id,
      ip: e.ip,
      createdAt: e.created_at,
    })),
    total,
  };
}

// ---- Catalog v1 (in-memory fallback) ----------------------------------------

function mapUnitRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    projectId: row.project_id,
    externalId: row.external_id,
    name: row.name,
    propertyType: row.property_type,
    purpose: row.purpose,
    areaM2: row.area_m2 ? Number(row.area_m2) : null,
    bedrooms: row.bedrooms ? Number(row.bedrooms) : null,
    bathrooms: row.bathrooms ? Number(row.bathrooms) : null,
    finishing: row.finishing,
    price: row.price ? Number(row.price) : null,
    downPaymentPct: row.down_payment_pct ? Number(row.down_payment_pct) : null,
    installmentYears: row.installment_years ? Number(row.installment_years) : null,
    installmentFreq: row.installment_freq,
    maturityPayments: row.maturity_payments || [],
    availability: row.availability,
    description: row.description,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapProjectRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    location: row.location,
    developer: row.developer,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function searchUnits({
  tenantId,
  projectId,
  propertyType,
  purpose,
  minPrice,
  maxPrice,
  minArea,
  maxArea,
  bedrooms,
  bathrooms,
  availability,
  locationText,
  limit = 20,
  offset = 0,
} = {}) {
  let rows = state.units.filter((row) => row.tenant_id === tenantId);

  if (projectId) rows = rows.filter((row) => row.project_id === projectId);
  if (propertyType) rows = rows.filter((row) => row.property_type === propertyType);
  if (purpose) rows = rows.filter((row) => row.purpose === purpose);
  if (minPrice !== undefined && minPrice !== null) rows = rows.filter((row) => (row.price || 0) >= minPrice);
  if (maxPrice !== undefined && maxPrice !== null) rows = rows.filter((row) => (row.price || 0) <= maxPrice);
  if (minArea !== undefined && minArea !== null) rows = rows.filter((row) => (row.area_m2 || 0) >= minArea);
  if (maxArea !== undefined && maxArea !== null) rows = rows.filter((row) => (row.area_m2 || 0) <= maxArea);
  if (bedrooms !== undefined && bedrooms !== null) rows = rows.filter((row) => (row.bedrooms || 0) === bedrooms);
  if (bathrooms !== undefined && bathrooms !== null) rows = rows.filter((row) => (row.bathrooms || 0) === bathrooms);
  if (availability) rows = rows.filter((row) => row.availability === availability);
  if (locationText) {
    const text = String(locationText).toLowerCase();
    rows = rows.filter((row) =>
      (row.name || "").toLowerCase().includes(text) ||
      (row.description || "").toLowerCase().includes(text)
    );
  }

  rows.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  const total = rows.length;
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  return { units: rows.slice(safeOffset, safeOffset + safeLimit).map(mapUnitRow), total };
}

export function searchProjects({
  tenantId,
  status,
  locationText,
  limit = 20,
  offset = 0,
} = {}) {
  let rows = state.projects.filter((row) => row.tenant_id === tenantId);

  if (status) rows = rows.filter((row) => row.status === status);
  if (locationText) {
    const text = String(locationText).toLowerCase();
    rows = rows.filter((row) =>
      (row.name || "").toLowerCase().includes(text) ||
      (row.description || "").toLowerCase().includes(text) ||
      (row.location || "").toLowerCase().includes(text)
    );
  }

  rows.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  const total = rows.length;
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  return { projects: rows.slice(safeOffset, safeOffset + safeLimit).map(mapProjectRow), total };
}

export function getUnitByExternalId(tenantId, externalId) {
  const row = state.units.find(
    (row) => row.tenant_id === tenantId && row.external_id === externalId
  );
  return mapUnitRow(row || null);
}

export function getUnitsByExternalIds(tenantId, externalIds) {
  if (!externalIds?.length) return [];
  const idSet = new Set(externalIds);
  // Ordered by external_id to mirror the PostgreSQL path (ORDER BY external_id).
  return state.units
    .filter((row) => row.tenant_id === tenantId && idSet.has(row.external_id))
    .sort((a, b) => (a.external_id < b.external_id ? -1 : a.external_id > b.external_id ? 1 : 0))
    .map(mapUnitRow);
}

export function getProjectById(tenantId, projectId) {
  const row = state.projects.find(
    (row) => row.tenant_id === tenantId && row.id === projectId
  );
  return mapProjectRow(row || null);
}

export function getProjectBySlug(tenantId, slug) {
  const row = state.projects.find(
    (row) => row.tenant_id === tenantId && row.slug === slug
  );
  return mapProjectRow(row || null);
}

export function upsertProject({ tenantId, name, slug, description, location, developer, status = "active" } = {}) {
  const resolved = resolveTenantId(tenantId);
  const now = new Date();
  const index = state.projects.findIndex((row) => row.tenant_id === resolved && row.slug === slug);
  if (index === -1) {
    const row = {
      id: crypto.randomUUID(),
      tenant_id: resolved,
      name,
      slug,
      description,
      location,
      developer,
      status,
      created_at: now,
      updated_at: now,
    };
    state.projects.push(row);
    return mapProjectRow(row);
  }
  const current = state.projects[index];
  const row = {
    ...current,
    name,
    description,
    location,
    developer,
    status,
    updated_at: now,
  };
  state.projects[index] = row;
  return mapProjectRow(row);
}

export function upsertUnit({
  tenantId,
  projectId,
  externalId,
  name,
  propertyType,
  purpose,
  areaM2,
  bedrooms,
  bathrooms,
  finishing,
  price,
  downPaymentPct,
  installmentYears,
  installmentFreq,
  maturityPayments = [],
  availability = "available",
  description,
} = {}) {
  const resolved = resolveTenantId(tenantId);
  const now = new Date();
  const index = state.units.findIndex((row) => row.tenant_id === resolved && row.external_id === externalId);
  const row = {
    id: index === -1 ? crypto.randomUUID() : state.units[index].id,
    tenant_id: resolved,
    project_id: projectId || null,
    external_id: externalId,
    name,
    property_type: propertyType,
    purpose,
    area_m2: areaM2,
    bedrooms: bedrooms,
    bathrooms: bathrooms,
    finishing,
    price,
    down_payment_pct: downPaymentPct,
    installment_years: installmentYears,
    installment_freq: installmentFreq,
    maturity_payments: maturityPayments,
    availability,
    description,
    created_at: index === -1 ? now : state.units[index].created_at,
    updated_at: now,
  };
  if (index === -1) {
    state.units.push(row);
  } else {
    state.units[index] = row;
  }
  return mapUnitRow(row);
}

export function markUnitsNotInListAsReserved(tenantId, externalIds) {
  if (!externalIds?.length) return { updated: 0 };
  const resolved = resolveTenantId(tenantId);
  const idSet = new Set(externalIds);
  let updated = 0;
  const now = new Date();
  state.units = state.units.map((row) => {
    if (row.tenant_id === resolved && !idSet.has(row.external_id)) {
      updated += 1;
      return { ...row, availability: "reserved", updated_at: now };
    }
    return row;
  });
  return { updated };
}

export function updateKnowledgeFileSyncInfo(tenantId, fileId, { lastSyncedAt, contentHash } = {}) {
  const resolved = resolveTenantId(tenantId);
  const row = state.knowledge_files.find(
    (candidate) => candidate.tenant_id === resolved && candidate.id === String(fileId)
  );
  if (!row) return null;
  if (lastSyncedAt) row.last_synced_at = lastSyncedAt;
  if (contentHash) row.content_hash = contentHash;
  row.updated_at = new Date();
  return mapKnowledgeFileRow(row);
}

// ---- Tenant users (client portal) ------------------------------------------
// Mirror of the PostgreSQL `tenant_users` table (migration v5). Login is by
// email alone, so the email is globally unique and always stored trimmed +
// lowercased — "Ali@X.COM " and "ali@x.com" are one account.

function normalizeTenantUserEmail(email) {
  return String(email || "").trim().toLowerCase();
}

export function createTenantUser({ tenantId, email, passwordHash } = {}) {
  const normalizedEmail = normalizeTenantUserEmail(email);
  const normalizedTenantId = String(tenantId || "").trim();
  if (!normalizedTenantId || !normalizedEmail || !passwordHash) {
    throw new Error("INVALID_INPUT");
  }
  // Mirror the SQL UNIQUE (email) constraint: a conflicting email throws
  // EMAIL_TAKEN instead of persisting a second row for the same account.
  if (state.tenant_users.some((row) => row.email === normalizedEmail)) {
    throw new Error("EMAIL_TAKEN");
  }
  const row = {
    id: crypto.randomUUID(),
    tenant_id: normalizedTenantId,
    email: normalizedEmail,
    password_hash: String(passwordHash),
    role: "owner",
    status: "active",
    created_at: new Date(),
    last_login_at: null,
  };
  state.tenant_users.push(row);
  return mapTenantUserRow(row);
}

export function getTenantUserByEmail(email) {
  const normalizedEmail = normalizeTenantUserEmail(email);
  if (!normalizedEmail) return null;
  return mapTenantUserRow(
    state.tenant_users.find((row) => row.email === normalizedEmail) || null,
  );
}

export function getTenantUserById(id) {
  const userId = String(id || "");
  if (!userId) return null;
  return mapTenantUserRow(state.tenant_users.find((row) => row.id === userId) || null);
}

export function setTenantUserStatus(userId, status) {
  if (status !== "active" && status !== "disabled") {
    throw new Error("INVALID_STATUS");
  }
  const row = state.tenant_users.find((candidate) => candidate.id === String(userId || ""));
  if (!row) return null;
  row.status = status;
  return mapTenantUserRow(row);
}

export function updateTenantUserPassword(userId, passwordHash) {
  const row = state.tenant_users.find((candidate) => candidate.id === String(userId || ""));
  if (!row) return null;
  row.password_hash = String(passwordHash);
  return mapTenantUserRow(row);
}

export function touchTenantUserLogin(userId) {
  const row = state.tenant_users.find((candidate) => candidate.id === String(userId || ""));
  if (!row) return;
  row.last_login_at = new Date();
}

export function listTenantUsersByTenant(tenantId) {
  const id = String(tenantId || "").trim();
  if (!id) return [];
  // Oldest first, mirroring the PostgreSQL ORDER BY created_at ASC. Sort the
  // filtered copy explicitly (never rely on insertion order) so the result is
  // deterministic even if the underlying array is ever mutated out of order.
  // Array#sort is stable, so equal timestamps keep their relative order.
  return state.tenant_users
    .filter((row) => row.tenant_id === id)
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
    .map(mapTenantUserRow);
}

// ---- Notifications (client portal) ----------------------------------------
// Mirror of the PostgreSQL `notifications` table (migration v6). Rows are
// tenant-scoped; `read_at` NULL means unread. The mapped shape omits
// tenantId — the portal API contract pins the row keys the UI consumes.

function notificationTimestamp(value) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : value;
}

function mapNotificationRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body ?? null,
    leadId: row.lead_id ?? null,
    channel: row.channel,
    readAt: notificationTimestamp(row.read_at),
    createdAt: notificationTimestamp(row.created_at),
  };
}

export function createNotification({ tenantId, type, title, body, leadId, channel } = {}) {
  const row = {
    id: crypto.randomUUID(),
    tenant_id: resolveTenantId(tenantId),
    type: String(type || "system"),
    title: String(title ?? ""),
    body: body === undefined || body === null ? null : String(body),
    lead_id: leadId || null,
    channel: String(channel || "portal"),
    read_at: null,
    created_at: new Date(),
  };
  state.notifications.push(row);
  return mapNotificationRow(row);
}

export function listNotifications(tenantId, { unreadOnly = false, limit = 20, offset = 0 } = {}) {
  const id = resolveTenantId(tenantId);
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  // Newest first, mirroring the PostgreSQL ORDER BY created_at DESC.
  return state.notifications
    .filter((row) => row.tenant_id === id && (!unreadOnly || row.read_at === null))
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(safeOffset, safeOffset + safeLimit)
    .map(mapNotificationRow);
}

export function markNotificationRead(tenantId, notificationId) {
  const id = String(notificationId ?? "").trim();
  if (!id) return null;
  const row = state.notifications.find(
    (candidate) => candidate.id === id && candidate.tenant_id === resolveTenantId(tenantId),
  );
  if (!row) return null;
  // COALESCE semantics: an already-read row keeps its original read time, so
  // marking twice is an idempotent no-op.
  if (!row.read_at) row.read_at = new Date();
  return mapNotificationRow(row);
}

export function countUnreadNotifications(tenantId) {
  const id = resolveTenantId(tenantId);
  return state.notifications.filter((row) => row.tenant_id === id && row.read_at === null).length;
}

// ---- LLM events + knowledge gaps (AI model layer) ---------------------------
// Mirrors the PostgreSQL `llm_events` and `knowledge_gaps` tables (migration
// v7). `llm_events` is a deliberately tenant-optional audit log (no foreign
// keys); `knowledge_gaps` is tenant-scoped and read/answered only through its
// own tenant — a foreign gap id answers null, never a distinguishable error.

function isoTimestamp(value) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : value;
}

// Defense in depth: callers sanitize `detail` before storing it, but the
// store also stringifies and truncates so no oversized or structured payload
// ever reaches the row (keys/raw bodies must never land here either).
function normalizeEventDetail(detail) {
  if (detail === null || detail === undefined) return null;
  let text;
  if (typeof detail === "string") {
    text = detail;
  } else {
    try {
      text = JSON.stringify(detail);
    } catch {
      text = String(detail);
    }
  }
  return String(text).slice(0, 500);
}

function mapLLMEventRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    tenantId: row.tenant_id ?? null,
    providerId: row.provider_id ?? null,
    providerName: row.provider_name ?? null,
    model: row.model ?? null,
    eventType: row.event_type,
    detail: row.detail ?? null,
    createdAt: isoTimestamp(row.created_at),
  };
}

function mapKnowledgeGapRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    question: row.question,
    answer: row.answer ?? null,
    status: row.status,
    channel: row.channel,
    leadId: row.lead_id ?? null,
    conversationId: row.conversation_id ?? null,
    answeredBy: row.answered_by ?? null,
    closedAt: isoTimestamp(row.closed_at),
    createdAt: isoTimestamp(row.created_at),
  };
}

// Inclusive [from, to] range check on a row timestamp. Missing bounds are
// unbounded; an unparseable bound is ignored rather than dropping rows.
function timestampInRange(value, from, to) {
  if (!value) return false;
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return false;
  if (from) {
    const fromTime = new Date(from).getTime();
    if (!Number.isNaN(fromTime) && time < fromTime) return false;
  }
  if (to) {
    const toTime = new Date(to).getTime();
    if (!Number.isNaN(toTime) && time > toTime) return false;
  }
  return true;
}

export function insertLLMEvent({
  tenantId = null,
  providerId = null,
  providerName = null,
  model = null,
  eventType,
  detail = null,
} = {}) {
  const type = String(eventType ?? "").trim();
  if (!type) throw new Error("EVENT_TYPE_REQUIRED");
  const row = {
    id: crypto.randomUUID(),
    // Canonical "no tenant": "" normalizes to NULL (mirrors db-service).
    tenant_id: tenantId ? String(tenantId) : null,
    provider_id: providerId ?? null,
    provider_name: providerName ? String(providerName) : null,
    model: model ? String(model) : null,
    event_type: type,
    detail: normalizeEventDetail(detail),
    created_at: new Date(),
  };
  state.llmEvents.push(row);
  return mapLLMEventRow(row);
}

export function listLLMEvents({ tenantId, eventType, from, to, limit = 50 } = {}) {
  // Mirror db-service.listLLMEvents: undefined/null skip the tenant filter;
  // an empty-string tenantId selects the global bucket (tenant_id IS NULL OR
  // tenant_id = ''); any other string is an exact match.
  const globalBucket = tenantId === "";
  const tenant = globalBucket || tenantId === undefined || tenantId === null
    ? null
    : String(tenantId);
  const type = eventType ? String(eventType) : null;
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 500);
  // Newest first, mirroring the PostgreSQL ORDER BY created_at DESC.
  return state.llmEvents
    .filter((row) => {
      if (globalBucket) {
        if (row.tenant_id !== null && row.tenant_id !== "") return false;
      } else if (tenant !== null && row.tenant_id !== tenant) {
        return false;
      }
      if (type && row.event_type !== type) return false;
      return timestampInRange(row.created_at, from, to);
    })
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(0, safeLimit)
    .map(mapLLMEventRow);
}

export function createKnowledgeGap({
  tenantId,
  question,
  channel = "web",
  leadId = null,
  conversationId = null,
} = {}) {
  const tenant = String(tenantId ?? "").trim();
  if (!tenant) throw new Error("TENANT_REQUIRED");
  const text = String(question ?? "").trim();
  if (!text) throw new Error("QUESTION_REQUIRED");
  const row = {
    id: crypto.randomUUID(),
    tenant_id: resolveTenantId(tenant),
    question: text,
    answer: null,
    status: "open",
    channel: String(channel || "web"),
    lead_id: leadId || null,
    conversation_id: conversationId || null,
    answered_by: null,
    closed_at: null,
    created_at: new Date(),
  };
  state.knowledgeGaps.push(row);
  return mapKnowledgeGapRow(row);
}

export function getKnowledgeGap(tenantId, gapId) {
  const id = String(gapId ?? "").trim();
  if (!id) return null;
  const row = state.knowledgeGaps.find(
    (candidate) => candidate.id === id && candidate.tenant_id === resolveTenantId(tenantId),
  );
  return mapKnowledgeGapRow(row || null);
}

export function closeKnowledgeGap({ tenantId, gapId, answer, answeredBy = null } = {}) {
  const id = String(gapId ?? "").trim();
  if (!id) return null;
  const row = state.knowledgeGaps.find(
    (candidate) => candidate.id === id && candidate.tenant_id === resolveTenantId(tenantId),
  );
  if (!row) return null;
  row.answer = answer === undefined || answer === null ? null : String(answer);
  row.status = "closed";
  row.answered_by = answeredBy || null;
  // COALESCE semantics: a re-close updates the answer but keeps the first
  // close time, mirroring `closed_at = COALESCE(closed_at, now())`.
  if (!row.closed_at) row.closed_at = new Date();
  return mapKnowledgeGapRow(row);
}

export function listKnowledgeGaps({ tenantId, status, from, to, limit = 100, offset = 0 } = {}) {
  // tenantId is optional: omitting it is the admin cross-tenant listing.
  const tenant = tenantId ? resolveTenantId(tenantId) : null;
  const wanted = status ? String(status) : null;
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  // Newest first, mirroring the PostgreSQL ORDER BY created_at DESC.
  return state.knowledgeGaps
    .filter((row) => {
      if (tenant && row.tenant_id !== tenant) return false;
      if (wanted && row.status !== wanted) return false;
      return timestampInRange(row.created_at, from, to);
    })
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(safeOffset, safeOffset + safeLimit)
    .map(mapKnowledgeGapRow);
}

export function summarizeKnowledgeGaps({ tenantId, from, to } = {}) {
  // Controller ruling (Task 10): an omitted tenantId summarizes across ALL
  // tenants (the admin no-tenantId summary) — the tenant clause drops
  // entirely, mirroring listKnowledgeGaps' optional-tenant listing.
  const tenant = tenantId ? resolveTenantId(tenantId) : null;
  let opened = 0;
  let closed = 0;
  let open = 0;
  let totalMs = 0;
  let closedCount = 0;
  for (const row of state.knowledgeGaps) {
    if (tenant && row.tenant_id !== tenant) continue;
    if (row.status === "open") open += 1;
    if (timestampInRange(row.created_at, from, to)) opened += 1;
    if (row.closed_at && timestampInRange(row.closed_at, from, to)) {
      closed += 1;
      totalMs += new Date(row.closed_at).getTime() - new Date(row.created_at).getTime();
      closedCount += 1;
    }
  }
  return {
    opened,
    closed,
    open,
    avgTimeToAnswerMs: closedCount ? Math.round(totalMs / closedCount) : 0,
  };
}

export const memoryStoreState = state;
