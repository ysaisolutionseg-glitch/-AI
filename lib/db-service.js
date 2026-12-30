// Database service layer — PostgreSQL (Neon) via pg when DATABASE_URL is set,
// in-memory fallback store otherwise. All SQL is parameterized; no string
// interpolation ever reaches the driver.

import { getClient, isDatabaseConfigured, query } from "./database.js";
import * as memory from "./memory-store.js";
import { createTtlCache } from "./cache.js";
import { budgetToColumns, mapChannelConfigRow, mapChannelSessionRow, mapConversationRow, mapFollowupJobRow, mapKnowledgeFileRow, mapKnowledgeChunkRow, mapKnowledgeRowRow, mapLeadRow, mapTenantRow, mapTenantUserRow } from "./lead-mapper.js";
import { normalizeStatus, statusVariants } from "./lead-status.js";
import { buildFollowupSchedule, validateQuietHours } from "./followup.js";
import { DEFAULT_TENANT_CONFIG, DEFAULT_TENANT_ID } from "./tenant-defaults.js";

const LEAD_COLUMNS = `
  id, tenant_id, name, property_type, purpose, budget_min, budget_max,
  budget_currency, location, phone, score, classification, status, source,
  utm_source, utm_campaign, transcript, summary, notes, attributes,
  contacted_at, status_changed_at, handoff_status, handoff_sent_at, handoff_error, handoff_method,
  created_at, updated_at
`;

export function resolveTenantId(tenantId) {
  const candidate = String(tenantId || "").trim();
  if (!candidate) return DEFAULT_TENANT_ID;
  return candidate;
}

function toBudgetColumns(budget) {
  const { min, max } = budgetToColumns(budget);
  return { min, max };
}

// ---- Leads ----------------------------------------------------------------

export async function saveLead(lead = {}) {
  if (!isDatabaseConfigured()) {
    const saved = memory.saveLead(lead);
    const { lead: storedLead } = await memory.getLead(saved?.id);
    return { ...saved, lead: storedLead };
  }
  const tenantId = resolveTenantId(lead.tenantId ?? lead.tenant_id ?? DEFAULT_TENANT_ID);
  // Idempotency (design §7.2): a repeated tenant-scoped key is a duplicate,
  // never a second lead. The pre-check answers the common replay; the unique
  // index catches the race between two concurrent inserts.
  const idempotencyKey = memory.extractIdempotencyKey(lead);
  if (idempotencyKey) {
    const existing = await query(
      `SELECT id FROM leads
        WHERE tenant_id = $1 AND attributes->>'idempotency_key' = $2
        LIMIT 1`,
      [tenantId, idempotencyKey],
    );
    if (existing?.rows?.[0]) {
      return { success: false, duplicate: true, id: existing.rows[0].id };
    }
  }
  const budget = toBudgetColumns(lead.budget ?? lead.Budget);
  const now = new Date().toISOString();
  const status = String(lead.status ?? lead.Status ?? "new").trim() || "new";
  const contactedAt = normalizeStatus(status) === "contacted" ? now : null;
  let result;
  try {
    result = await query(
      `INSERT INTO leads (
         tenant_id, name, property_type, purpose, budget_min, budget_max, budget_currency,
         location, phone, score, classification, status, source, utm_source, utm_campaign,
         transcript, summary, notes, attributes, contacted_at, status_changed_at, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
       RETURNING ${LEAD_COLUMNS}`,
      [
        tenantId,
        String(lead.name ?? lead.Name ?? "").trim(),
        lead.propertyType ?? lead.property_type ?? lead.PropertyType ?? null,
        lead.purpose ?? lead.Purpose ?? null,
        budget.min,
        budget.max,
        lead.budgetCurrency ?? lead.budget_currency ?? "EGP",
        lead.location ?? lead.Location ?? null,
        String(lead.phone ?? lead.Phone ?? "").trim(),
        Number(lead.score ?? lead.Score ?? 0) || 0,
        lead.classification ?? lead.Classification ?? "Unqualified",
        status,
        lead.source ?? lead.Source ?? "chat",
        lead.utmSource ?? lead.utm_source ?? null,
        lead.utmCampaign ?? lead.utm_campaign ?? null,
        lead.transcript ?? lead.Transcript ?? null,
        lead.summary ?? lead.Summary ?? null,
        lead.notes ?? lead.Notes ?? null,
        JSON.stringify(lead.attributes && typeof lead.attributes === "object" ? lead.attributes : {}),
        contactedAt,
        now,
        now,
        now,
      ],
    );
  } catch (err) {
    if (idempotencyKey && err?.code === "23505") {
      return { success: false, duplicate: true, id: null };
    }
    throw err;
  }
  const row = result?.rows?.[0];
  if (!row) {
    return { success: true, id: null, lead: null };
  }
  return { success: true, id: row.id, lead: mapLeadRow(row) };
}

export async function getLeads(filters = {}) {
  const { tenantId, classification, status, from, to, search, limit, offset } = filters || {};
  if (!isDatabaseConfigured()) {
    // The memory store answers { leads, count } with identical filter
    // semantics (tenant/classification/status-variants/date range/search/
    // limit/offset); filteredCount is the page size, mirroring the SQL path.
    const result = memory.getLeads(filters);
    return {
      ...result,
      filteredCount: Array.isArray(result?.leads) ? result.leads.length : 0,
    };
  }
  const conditions = ["1=1"];
  const params = [];
  let index = 0;

  if (tenantId) {
    params.push(tenantId);
    conditions.push(`tenant_id = $${++index}`);
  }
  if (classification) {
    params.push(classification);
    conditions.push(`classification = $${++index}`);
  }
  if (status) {
    params.push(statusVariants(status).map((value) => value.toLowerCase()));
    conditions.push(`lower(status) = ANY($${++index}::text[])`);
  } else {
    // Admin lists hide soft-deleted leads unless explicitly filtered.
    conditions.push(`status <> 'Deleted'`);
  }
  if (from) {
    params.push(from);
    conditions.push(`created_at >= $${++index}::timestamptz`);
  }
  if (to) {
    params.push(to);
    conditions.push(`created_at < ($${++index}::date + INTERVAL '1 day')`);
  }
  if (search) {
    params.push(`%${String(search)}%`);
    const term = `$${++index}`;
    conditions.push(`(
      name ILIKE ${term} OR phone ILIKE ${term}
      OR location ILIKE ${term} OR property_type ILIKE ${term}
      OR purpose ILIKE ${term}
    )`);
  }

  const where = conditions.join(" AND ");
  const countResult = await query(`SELECT COUNT(*)::int AS count FROM leads WHERE ${where}`, params);
  const total = Number(countResult?.rows?.[0]?.count || 0);

  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  const dataResult = await query(
    `SELECT ${LEAD_COLUMNS} FROM leads WHERE ${where}
     ORDER BY created_at DESC
     LIMIT $${++index} OFFSET $${++index}`,
    [...params, safeLimit, safeOffset],
  );

  const leads = (dataResult?.rows || []).map(mapLeadRow);
  // count = total rows matching the filters across all pages (pagination
  // total); filteredCount = leads present in this response (page size).
  return { leads, count: total, filteredCount: leads.length };
}

export async function getLead(id) {
  if (!isDatabaseConfigured()) {
    return memory.getLead(id);
  }
  const result = await query(`SELECT ${LEAD_COLUMNS} FROM leads WHERE id = $1`, [id]);
  const row = result?.rows?.[0];
  return { lead: mapLeadRow(row || null) };
}

/**
 * Rows for analytics reports, without the admin page-size cap.
 *
 * PostgreSQL path: aggregated in SQL (COUNT + GROUP BY day/status/
 * classification/source/location, UTC day bucketing identical to the report
 * builders' dateKey) so no unbounded full-row projection ever reaches Node
 * memory. Each row carries the group's `count` and a `phone_count`
 * (non-empty-phone rows in the group) so the /api/analytics funnel stays
 * accurate past the admin page cap; the analytics-report builders are
 * count-weighted and produce identical output from these aggregated rows and
 * from the raw rows the memory backend returns (parity pinned by
 * tests/analytics-sql-aggregation.test.js).
 *
 * @param {object} [filters]
 * @returns {Promise<object[]>} rows with { created_at, status, classification, source, location, count, phone_count }
 */
export async function getLeadsForAnalytics({ tenantId, from, to } = {}) {
  if (!isDatabaseConfigured()) {
    return memory.getLeadsForAnalytics({ tenantId, from, to });
  }
  const conditions = ["lower(status) <> 'deleted'"];
  const params = [];
  let index = 0;
  if (tenantId) {
    params.push(tenantId);
    conditions.push(`tenant_id = $${++index}`);
  }
  if (from) {
    params.push(from);
    conditions.push(`created_at >= $${++index}::date`);
  }
  if (to) {
    params.push(to);
    conditions.push(`created_at < ($${++index}::date + INTERVAL '1 day')`);
  }
  const result = await query(
    `SELECT
       to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
       status, classification, source, location,
       COUNT(*)::int AS count,
       COUNT(*) FILTER (WHERE phone IS NOT NULL AND btrim(phone) <> '')::int AS phone_count
     FROM leads
     WHERE ${conditions.join(" AND ")}
     GROUP BY 1, status, classification, source, location`,
    params,
  );
  return (result?.rows || []).map((row) => ({
    created_at: row.day,
    status: row.status,
    classification: row.classification,
    source: row.source,
    location: row.location,
    count: Number(row.count) || 0,
    phone_count: Number(row.phone_count) || 0,
  }));
}

export async function updateLead(id, updates = {}) {
  if (!isDatabaseConfigured()) {
    const result = memory.updateLead(id, updates);
    return { success: true, lead: result?.lead || null };
  }
  const allowed = [
    "name",
    "propertyType",
    "property_type",
    "purpose",
    "budgetMin",
    "budget_min",
    "budgetMax",
    "budget_max",
    "budgetCurrency",
    "budget_currency",
    "location",
    "phone",
    "score",
    "classification",
    "status",
    "source",
    "utmSource",
    "utm_source",
    "utmCampaign",
    "utm_campaign",
    "transcript",
    "summary",
    "notes",
    "handoffStatus",
    "handoff_status",
    "handoffSentAt",
    "handoff_sent_at",
    "handoffError",
    "handoff_error",
    "handoffMethod",
    "handoff_method",
  ];
  const fields = [];
  const params = [id];
  let index = 1;

  const setField = (column, value) => {
    if (!allowed.includes(column)) return;
    fields.push(`${column} = $${++index}`);
    params.push(value);
  };

  if (Object.prototype.hasOwnProperty.call(updates, "status")) {
    const status = String(updates.status ?? "").trim();
    fields.push(`status = $${++index}`);
    params.push(status);
    fields.push(`status_changed_at = now()`);
    if (normalizeStatus(status) === "contacted") {
      fields.push(`contacted_at = COALESCE(contacted_at, now())`);
    }
  }
  if (Object.prototype.hasOwnProperty.call(updates, "notes")) setField("notes", updates.notes);
  if (Object.prototype.hasOwnProperty.call(updates, "summary")) setField("summary", updates.summary);
  if (Object.prototype.hasOwnProperty.call(updates, "classification")) setField("classification", updates.classification);
  if (Object.prototype.hasOwnProperty.call(updates, "score")) setField("score", Number(updates.score) || 0);
  if (Object.prototype.hasOwnProperty.call(updates, "name")) setField("name", String(updates.name));
  if (Object.prototype.hasOwnProperty.call(updates, "phone")) setField("phone", String(updates.phone));
  if (Object.prototype.hasOwnProperty.call(updates, "location")) setField("location", updates.location);
  if (Object.prototype.hasOwnProperty.call(updates, "handoffStatus")) setField("handoff_status", updates.handoffStatus);
  if (Object.prototype.hasOwnProperty.call(updates, "handoffSentAt")) setField("handoff_sent_at", updates.handoffSentAt);
  if (Object.prototype.hasOwnProperty.call(updates, "handoffError")) setField("handoff_error", updates.handoffError);
  if (Object.prototype.hasOwnProperty.call(updates, "handoffMethod")) setField("handoff_method", updates.handoffMethod);

  if (fields.length === 0) {
    const current = await getLead(id);
    return { success: true, lead: current?.lead || null };
  }

  const result = await query(
    `UPDATE leads SET ${fields.join(", ")}, updated_at = now() WHERE id = $1 RETURNING ${LEAD_COLUMNS}`,
    params,
  );
  const row = result?.rows?.[0];
  if (row && ["won", "lost", "deleted"].includes(normalizeStatus(row.status))) {
    await cancelFollowupsForLead(id, "lead-closed");
  }
  return { success: true, lead: mapLeadRow(row || null) };
}

export async function deleteLead(id) {
  if (!isDatabaseConfigured()) {
    return memory.deleteLead(id);
  }
  return updateLead(id, { status: "Deleted" });
}

// ---- Conversations ---------------------------------------------------------

export async function saveConversation(leadId, tenantId, role, message, meta = {}) {
  if (!isDatabaseConfigured()) {
    return memory.saveConversation(leadId, tenantId, role, message, meta);
  }
  const result = await query(
    `INSERT INTO conversations (
       lead_id, tenant_id, role, message, channel, external_user_id, external_message_id, state
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     RETURNING id, lead_id, tenant_id, role, message, channel, external_user_id,
       external_message_id, state, created_at`,
    [
      leadId || null,
      resolveTenantId(tenantId) || DEFAULT_TENANT_ID,
      role || "user",
      String(message ?? ""),
      String(meta.channel || "web").trim().toLowerCase() || "web",
      meta.externalUserId === undefined || meta.externalUserId === null
        ? null
        : String(meta.externalUserId),
      meta.externalMessageId === undefined || meta.externalMessageId === null
        ? null
        : String(meta.externalMessageId),
      JSON.stringify(meta.state && typeof meta.state === "object" ? meta.state : {}),
    ],
  );
  const row = result?.rows?.[0];
  if (String(role || "user") === "user" && leadId) {
    await cancelFollowupsForLead(leadId, "replied");
  }
  return { success: true, id: row?.id };
}

export async function getConversations(leadId, options = {}) {
  if (!isDatabaseConfigured()) {
    return memory.getConversations(leadId, options);
  }
  const conditions = [];
  const params = [];
  if (leadId) {
    params.push(leadId);
    conditions.push(`lead_id = $${params.length}`);
  } else {
    conditions.push("lead_id IS NULL");
  }
  const channel = String(options.channel || "").trim().toLowerCase();
  if (channel) {
    params.push(channel);
    conditions.push(`lower(coalesce(channel, 'web')) = $${params.length}`);
  }
  const result = await query(
    `SELECT id, lead_id, tenant_id, role, message, channel, external_user_id,
       external_message_id, state, created_at
     FROM conversations
     WHERE ${conditions.join(" AND ")}
     ORDER BY created_at ASC`,
    params,
  );
  const conversations = (result?.rows || []).map(mapConversationRow);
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
 * @returns {Promise<{conversations: object[]}>} chronological rows
 */
export async function getRecentConversations({ tenantId, channel = "web", externalUserId, limit = 10 } = {}) {
  if (!isDatabaseConfigured()) {
    return memory.getRecentConversations({ tenantId, channel, externalUserId, limit });
  }
  const resolved = resolveTenantId(tenantId);
  const key = String(channel || "web").trim().toLowerCase() || "web";
  const userId = String(externalUserId ?? "").trim();
  if (!userId) return { conversations: [] };
  const safeLimit = Math.min(Math.max(Number(limit) || 10, 1), 50);
  const result = await query(
    `SELECT id, lead_id, tenant_id, role, message, channel, external_user_id,
       external_message_id, state, created_at
      FROM conversations
      WHERE tenant_id = $1
        AND lower(coalesce(channel, 'web')) = $2
        AND external_user_id = $3
      ORDER BY created_at DESC
      LIMIT $4`,
    [resolved, key, userId, safeLimit],
  );
  // Newest-first fetch, reversed to chronological for the provider's message
  // list (the registry expects oldest → newest).
  const conversations = (result?.rows || []).map(mapConversationRow).reverse();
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
 * @returns {Promise<object|null>}
 */
export async function findConversationByExternalMessageId({ tenantId, channel, externalMessageId } = {}) {
  if (!isDatabaseConfigured()) {
    return memory.findConversationByExternalMessageId({ tenantId, channel, externalMessageId });
  }
  const id = String(externalMessageId ?? "").trim();
  if (!id) return null;
  const result = await query(
    `SELECT id, lead_id, tenant_id, role, message, channel, external_user_id,
       external_message_id, state, created_at
     FROM conversations
     WHERE tenant_id = $1
       AND lower(coalesce(channel, 'web')) = $2
       AND external_message_id = $3
     ORDER BY created_at ASC
     LIMIT 1`,
    [resolveTenantId(tenantId), String(channel || "").trim().toLowerCase(), id],
  );
  return mapConversationRow(result?.rows?.[0] || null);
}

// ---- Channel configs and sessions -----------------------------------------

/**
 * List the channel configurations of a tenant.
 *
 * @param {string} tenantId
 * @returns {Promise<object[]>}
 */
export async function listChannelConfigs(tenantId) {
  if (!isDatabaseConfigured()) {
    return memory.listChannelConfigs(tenantId);
  }
  const result = await query(
    `SELECT id, tenant_id, channel, config, enabled, created_at, updated_at
     FROM channel_configs WHERE tenant_id = $1 ORDER BY channel ASC`,
    [resolveTenantId(tenantId)],
  );
  return (result?.rows || []).map(mapChannelConfigRow);
}

/**
 * Read one channel configuration.
 *
 * @param {string} tenantId
 * @param {string} channel
 * @returns {Promise<object|null>}
 */
export async function getChannelConfig(tenantId, channel) {
  if (!isDatabaseConfigured()) {
    return memory.getChannelConfig(tenantId, channel);
  }
  const result = await query(
    `SELECT id, tenant_id, channel, config, enabled, created_at, updated_at
     FROM channel_configs WHERE tenant_id = $1 AND channel = $2 LIMIT 1`,
    [resolveTenantId(tenantId), String(channel || "").trim().toLowerCase()],
  );
  return mapChannelConfigRow(result?.rows?.[0] || null);
}

/**
 * Create or patch a channel configuration.
 *
 * @param {string} tenantId
 * @param {string} channel
 * @param {object} [input]
 * @returns {Promise<object|null>}
 */
export async function upsertChannelConfig(tenantId, channel, { config, enabled } = {}) {
  if (!isDatabaseConfigured()) {
    return memory.upsertChannelConfig(tenantId, channel, { config, enabled });
  }
  const tenant = resolveTenantId(tenantId);
  const key = String(channel || "").trim().toLowerCase();
  if (!key) return null;
  const result = await query(
    `INSERT INTO channel_configs (tenant_id, channel, config, enabled, created_at, updated_at)
     VALUES ($1,$2,$3,coalesce($4,true),now(),now())
     ON CONFLICT (tenant_id, channel) DO UPDATE SET
       config = CASE WHEN $5::boolean THEN EXCLUDED.config ELSE channel_configs.config END,
       enabled = coalesce($4, channel_configs.enabled),
       updated_at = now()
     RETURNING id, tenant_id, channel, config, enabled, created_at, updated_at`,
    [
      tenant,
      key,
      JSON.stringify(config && typeof config === "object" ? config : {}),
      enabled === undefined ? null : Boolean(enabled),
      config !== undefined,
    ],
  );
  return mapChannelConfigRow(result?.rows?.[0] || null);
}

/**
 * Delete a channel configuration.
 *
 * @param {string} tenantId
 * @param {string} channel
 * @returns {Promise<{deleted: boolean}>}
 */
export async function deleteChannelConfig(tenantId, channel) {
  if (!isDatabaseConfigured()) {
    return memory.deleteChannelConfig(tenantId, channel);
  }
  const result = await query(
    `DELETE FROM channel_configs WHERE tenant_id = $1 AND channel = $2 RETURNING id`,
    [resolveTenantId(tenantId), String(channel || "").trim().toLowerCase()],
  );
  return { deleted: (result?.rowCount || 0) > 0 };
}

/**
 * Read one conversation session.
 *
 * @param {string} tenantId
 * @param {string} channel
 * @param {string} externalUserId
 * @returns {Promise<object|null>}
 */
export async function getChannelSession(tenantId, channel, externalUserId) {
  if (!isDatabaseConfigured()) {
    return memory.getChannelSession(tenantId, channel, externalUserId);
  }
  const result = await query(
    `SELECT id, tenant_id, channel, external_user_id, lead_id, state, opted_out,
       bot_paused, paused_by, paused_at, last_inbound_at, last_outbound_at, created_at, updated_at
     FROM channel_sessions
     WHERE tenant_id = $1 AND channel = $2 AND external_user_id = $3 LIMIT 1`,
    [
      resolveTenantId(tenantId),
      String(channel || "").trim().toLowerCase(),
      String(externalUserId ?? "").trim(),
    ],
  );
  return mapChannelSessionRow(result?.rows?.[0] || null);
}

/**
 * Create or patch a conversation session.
 *
 * @param {object} input
 * @returns {Promise<object|null>}
 */
export async function upsertChannelSession({
  tenantId,
  channel,
  externalUserId,
  leadId,
  state,
  optedOut,
  lastInboundAt,
  lastOutboundAt,
} = {}) {
  if (!isDatabaseConfigured()) {
    return memory.upsertChannelSession({
      tenantId,
      channel,
      externalUserId,
      leadId,
      state,
      optedOut,
      lastInboundAt,
      lastOutboundAt,
    });
  }
  const key = String(channel || "").trim().toLowerCase();
  const userId = String(externalUserId ?? "").trim();
  if (!key || !userId) return null;
  const result = await query(
    `INSERT INTO channel_sessions (
       tenant_id, channel, external_user_id, lead_id, state, opted_out,
       last_inbound_at, last_outbound_at, created_at, updated_at
     ) VALUES ($1,$2,$3,$4,$5,coalesce($6,false),$7,$8,now(),now())
     ON CONFLICT (tenant_id, channel, external_user_id) DO UPDATE SET
       lead_id = coalesce($4, channel_sessions.lead_id),
       state = CASE WHEN $9::boolean THEN EXCLUDED.state ELSE channel_sessions.state END,
       opted_out = coalesce($6, channel_sessions.opted_out),
       last_inbound_at = coalesce($7, channel_sessions.last_inbound_at),
       last_outbound_at = coalesce($8, channel_sessions.last_outbound_at),
       updated_at = now()
     RETURNING id, tenant_id, channel, external_user_id, lead_id, state, opted_out,
       bot_paused, paused_by, paused_at, last_inbound_at, last_outbound_at, created_at, updated_at`,
    [
      resolveTenantId(tenantId),
      key,
      userId,
      leadId || null,
      JSON.stringify(state && typeof state === "object" ? state : {}),
      optedOut === undefined ? null : Boolean(optedOut),
      lastInboundAt || null,
      lastOutboundAt || null,
      state !== undefined,
    ],
  );
  return mapChannelSessionRow(result?.rows?.[0] || null);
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
 * @returns {Promise<object|null>}
 */
export async function setChannelSessionPause(tenantId, sessionId, { paused, by } = {}) {
  if (!isDatabaseConfigured()) {
    return memory.setChannelSessionPause(tenantId, sessionId, { paused, by });
  }
  const id = String(sessionId ?? "").trim();
  if (!id) return null;
  const shouldPause = Boolean(paused);
  const result = await query(
    `UPDATE channel_sessions
     SET bot_paused = $1,
         paused_by = $2,
         paused_at = $3,
         updated_at = now()
     WHERE id = $4 AND tenant_id = $5
     RETURNING id, tenant_id, channel, external_user_id, lead_id, state, opted_out,
       bot_paused, paused_by, paused_at, last_inbound_at, last_outbound_at, created_at, updated_at`,
    [
      shouldPause,
      shouldPause ? String(by ?? "admin").trim() || "admin" : null,
      shouldPause ? new Date().toISOString() : null,
      id,
      resolveTenantId(tenantId),
    ],
  );
  return mapChannelSessionRow(result?.rows?.[0] || null);
}

/**
 * Attach earlier (lead-less) transcript rows of one channel user to a lead.
 *
 * @param {object} input
 * @returns {Promise<{linked: number}>}
 */
export async function linkConversationsToLead({ tenantId, channel, externalUserId, leadId } = {}) {
  if (!isDatabaseConfigured()) {
    return memory.linkConversationsToLead({ tenantId, channel, externalUserId, leadId });
  }
  if (!leadId) return { linked: 0 };
  const result = await query(
    `UPDATE conversations SET lead_id = $1
     WHERE lead_id IS NULL AND tenant_id = $2
       AND lower(coalesce(channel, 'web')) = $3
       AND coalesce(external_user_id, '') = $4`,
    [
      leadId,
      resolveTenantId(tenantId),
      String(channel || "").trim().toLowerCase(),
      String(externalUserId ?? "").trim(),
    ],
  );
  return { linked: result?.rowCount || 0 };
}

/**
 * Count leads and messages attributed to a channel.
 *
 * @param {string} tenantId
 * @param {string} channel
 * @returns {Promise<{leads: number, messages: number}>}
 */
export async function getChannelStats(tenantId, channel) {
  if (!isDatabaseConfigured()) {
    return memory.getChannelStats(tenantId, channel);
  }
  const tenant = resolveTenantId(tenantId);
  const key = String(channel || "").trim().toLowerCase();
  const [leads, messages] = await Promise.all([
    query(
      `SELECT COUNT(*)::int AS count FROM leads
       WHERE tenant_id = $1 AND status <> 'Deleted' AND lower(source) = $2`,
      [tenant, key],
    ),
    query(
      `SELECT COUNT(*)::int AS count FROM conversations
       WHERE tenant_id = $1 AND lower(coalesce(channel, 'web')) = $2`,
      [tenant, key],
    ),
  ]);
  return {
    leads: Number(leads?.rows?.[0]?.count || 0),
    messages: Number(messages?.rows?.[0]?.count || 0),
  };
}

// ---- Follow-up jobs ----------------------------------------------------------

/**
 * Schedule the tenant's follow-up sequence for a lead. The unique
 * (lead_id, touch_index) key makes repeated calls idempotent.
 *
 * @param {object} params
 * @returns {Promise<{scheduled: number, jobs: object[]}>}
 */
export async function scheduleFollowupsForLead({
  leadId,
  tenantId,
  settings,
  now = new Date(),
  startAt,
} = {}) {
  if (!isDatabaseConfigured()) {
    return memory.scheduleFollowupsForLead({ leadId, tenantId, settings, now, startAt });
  }
  const tenant = tenantId ? await getTenantById(tenantId) : null;
  const enabled = Boolean(settings?.enabled ?? tenant?.followupEnabled);
  if (!leadId || !enabled) return { scheduled: 0, jobs: [] };
  const sequence = settings?.sequence ?? tenant?.followupSequence ?? [];
  const maxTouches = settings?.maxTouches ?? tenant?.followupMaxTouches ?? 5;
  const quietValidation = validateQuietHours(settings?.quietHours ?? tenant?.followupQuietHours);
  const schedule = buildFollowupSchedule({
    sequence,
    maxTouches,
    startAt: startAt || now,
    quietHours: quietValidation.ok ? quietValidation.quietHours : undefined,
  });
  if (schedule.length === 0) return { scheduled: 0, jobs: [] };

  const resolvedTenantId = tenantId || tenant?.id;
  if (!resolvedTenantId) return { scheduled: 0, jobs: [] };
  const jobs = [];
  for (const touch of schedule) {
    const result = await query(
      `INSERT INTO followup_jobs (
         tenant_id, lead_id, touch_index, delay_hours, channel, message_ar, message_en,
         status, scheduled_at, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,'pending',$8,now(),now())
       ON CONFLICT (lead_id, touch_index) DO NOTHING
       RETURNING id, tenant_id, lead_id, touch_index, delay_hours, channel, message_ar, message_en,
         status, attempts, scheduled_at, sent_at, last_error, created_at, updated_at`,
      [
        resolvedTenantId,
        leadId,
        touch.touchIndex,
        touch.delayHours,
        touch.channel,
        touch.messageAr,
        touch.messageEn || null,
        touch.scheduledAt.toISOString(),
      ],
    );
    const row = result?.rows?.[0];
    if (row) jobs.push(mapFollowupJobRow(row));
  }
  return { scheduled: jobs.length, jobs };
}

/**
 * Cancel all pending follow-ups for a lead.
 *
 * @param {string} leadId
 * @param {string} [reason]
 * @returns {Promise<{cancelled: number}>}
 */
export async function cancelFollowupsForLead(leadId, reason = "cancelled") {
  if (!isDatabaseConfigured()) {
    return memory.cancelFollowupsForLead(leadId, reason);
  }
  const result = await query(
    `UPDATE followup_jobs
     SET status = 'cancelled', last_error = $2, updated_at = now()
     WHERE lead_id = $1 AND status = 'pending'
     RETURNING id`,
    [leadId, reason],
  );
  return { cancelled: result?.rowCount || 0 };
}

/**
 * List follow-up jobs, optionally filtered.
 *
 * @param {object} [filters]
 * @returns {Promise<{jobs: object[]}>}
 */
export async function getFollowupJobs({ leadId, tenantId, status, limit } = {}) {
  if (!isDatabaseConfigured()) {
    return memory.getFollowupJobs({ leadId, tenantId, status, limit });
  }
  const conditions = [];
  const params = [];
  let index = 0;
  if (leadId) {
    conditions.push(`lead_id = $${++index}`);
    params.push(leadId);
  }
  if (tenantId) {
    conditions.push(`tenant_id = $${++index}`);
    params.push(tenantId);
  }
  if (status) {
    conditions.push(`status = $${++index}`);
    params.push(status);
  }
  const limitClause = limit ? ` LIMIT $${++index}` : "";
  if (limit) params.push(Math.max(Number(limit) || 0, 0));
  const result = await query(
    `SELECT id, tenant_id, lead_id, touch_index, delay_hours, channel, message_ar, message_en,
       status, attempts, scheduled_at, sent_at, last_error, created_at, updated_at
     FROM followup_jobs
     ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""}
     ORDER BY scheduled_at ASC${limitClause}`,
    params,
  );
  return { jobs: (result?.rows || []).map(mapFollowupJobRow) };
}

/**
 * Atomically claim due follow-up jobs so concurrent cron runs never send the
 * same touch twice.
 *
 * @param {object} [params]
 * @returns {Promise<{jobs: object[]}>}
 */
export async function claimDueFollowupJobs({ now = new Date(), limit = 50 } = {}) {
  if (!isDatabaseConfigured()) {
    return memory.claimDueFollowupJobs({ now, limit });
  }
  const cutoff = now instanceof Date ? now.toISOString() : now;
  const result = await query(
    `UPDATE followup_jobs
     SET status = 'sending', attempts = attempts + 1, updated_at = now()
     WHERE id IN (
       SELECT id FROM followup_jobs
       WHERE status = 'pending' AND scheduled_at <= $1
       ORDER BY scheduled_at ASC
       LIMIT $2
       FOR UPDATE SKIP LOCKED
     )
     RETURNING id, tenant_id, lead_id, touch_index, delay_hours, channel, message_ar, message_en,
       status, attempts, scheduled_at, sent_at, last_error, created_at, updated_at`,
    [cutoff, Math.max(Number(limit) || 0, 0)],
  );
  return { jobs: (result?.rows || []).map(mapFollowupJobRow) };
}

/**
 * Persist a follow-up job after an attempted send.
 *
 * @param {string} id
 * @param {object} patch
 * @returns {Promise<{success: boolean, job: object | null}>}
 */
export async function updateFollowupJob(id, patch = {}) {
  if (!isDatabaseConfigured()) {
    return memory.updateFollowupJob(id, patch);
  }
  const fields = [];
  const params = [id];
  let index = 1;
  if (patch.status !== undefined) {
    fields.push(`status = $${++index}`);
    params.push(String(patch.status));
  }
  if (patch.attempts !== undefined) {
    fields.push(`attempts = $${++index}`);
    params.push(Number(patch.attempts) || 0);
  }
  if (patch.sentAt !== undefined) {
    fields.push(`sent_at = $${++index}`);
    params.push(patch.sentAt);
  }
  if (patch.lastError !== undefined) {
    fields.push(`last_error = $${++index}`);
    params.push(patch.lastError);
  }
  if (patch.scheduledAt !== undefined) {
    fields.push(`scheduled_at = $${++index}`);
    params.push(patch.scheduledAt);
  }
  if (fields.length === 0) return { success: false, job: null };
  const result = await query(
    `UPDATE followup_jobs SET ${fields.join(", ")}, updated_at = now() WHERE id = $1
     RETURNING id, tenant_id, lead_id, touch_index, delay_hours, channel, message_ar, message_en,
       status, attempts, scheduled_at, sent_at, last_error, created_at, updated_at`,
    params,
  );
  return { success: Boolean(result?.rows?.[0]), job: mapFollowupJobRow(result?.rows?.[0] || null) };
}

// ---- Analytics ---------------------------------------------------------------

export async function getAnalytics(tenantId, days = 7) {
  if (!isDatabaseConfigured()) {
    return memory.getAnalytics(tenantId, days);
  }
  const windowDays = Math.max(Number(days) || 7, 1);
  const result = await query(
    `SELECT
       COUNT(*)::int AS total,
       COUNT(*) FILTER (WHERE classification = 'Hot')::int AS hot,
       COUNT(*) FILTER (WHERE classification = 'Warm')::int AS warm,
       COUNT(*) FILTER (WHERE classification = 'Cold')::int AS cold,
       COUNT(*) FILTER (WHERE classification = 'Unqualified')::int AS unqualified,
       COUNT(*) FILTER (WHERE status = 'New Lead')::int AS newLeads,
       COUNT(*) FILTER (WHERE status = 'Contacted')::int AS contacted,
       COUNT(*) FILTER (WHERE status = 'Qualified')::int AS qualified,
       COUNT(*) FILTER (WHERE status = 'Lost')::int AS lost,
       COUNT(*) FILTER (WHERE source = 'chat')::int AS chatSources,
       COUNT(*) FILTER (WHERE source = 'widget')::int AS widgetSources
     FROM leads
     WHERE tenant_id = $1 AND status <> 'Deleted'
       AND created_at >= now() - ($2 || ' days')::interval`,
    [tenantId || DEFAULT_TENANT_ID, String(windowDays)],
  );
  const row = result?.rows?.[0] || {};
  return {
    total: Number(row.total || 0),
    byClassification: {
      Hot: Number(row.hot || 0),
      Warm: Number(row.warm || 0),
      Cold: Number(row.cold || 0),
      Unqualified: Number(row.unqualified || 0),
    },
    byStatus: {
      "New Lead": Number(row.newLeads || 0),
      Contacted: Number(row.contacted || 0),
      Qualified: Number(row.qualified || 0),
      Lost: Number(row.lost || 0),
    },
    bySource: { chat: Number(row.chatSources || 0), widget: Number(row.widgetSources || 0) },
    byDay: [],
  };
}

// ---- Tenants ----------------------------------------------------------------

export async function getTenantById(id) {
  if (!isDatabaseConfigured()) {
    return memory.getTenantById(id);
  }
  const result = await query(
    `SELECT id, name, slug, config, status, subscription, template_id, industry, attributes, allowed_origins, handoff_enabled, handoff_method, handoff_email, handoff_webhook_url, handoff_on_status, followup_enabled, followup_sequence, followup_quiet_hours, followup_max_touches, created_at, updated_at FROM tenants WHERE id = $1`,
    [id],
  );
  return mapTenantRow(result?.rows?.[0] || null);
}

export async function getTenantBySlug(slug) {
  if (!isDatabaseConfigured()) {
    return memory.getTenantBySlug(slug);
  }
  const result = await query(
    `SELECT id, name, slug, config, status, subscription, template_id, industry, attributes, allowed_origins, handoff_enabled, handoff_method, handoff_email, handoff_webhook_url, handoff_on_status, followup_enabled, followup_sequence, followup_quiet_hours, followup_max_touches, created_at, updated_at FROM tenants WHERE slug = $1`,
    [slug],
  );
  return mapTenantRow(result?.rows?.[0] || null);
}

export async function getTenantByClientId(clientId) {
  if (!isDatabaseConfigured()) {
    return memory.getTenantByClientId(clientId);
  }
  const result = await query(
    `SELECT id, name, slug, config, status, subscription, template_id, industry, attributes, allowed_origins, handoff_enabled, handoff_method, handoff_email, handoff_webhook_url, handoff_on_status, followup_enabled, followup_sequence, followup_quiet_hours, followup_max_touches, created_at, updated_at FROM tenants
     WHERE id = $1 OR slug = $1 LIMIT 1`,
    [String(clientId || "")],
  );
  return mapTenantRow(result?.rows?.[0] || null);
}

export async function listTenants() {
  if (!isDatabaseConfigured()) {
    return memory.listTenants();
  }
  const result = await query(
    `SELECT id, name, slug, config, status, subscription, template_id, industry, attributes, allowed_origins, handoff_enabled, handoff_method, handoff_email, handoff_webhook_url, handoff_on_status, followup_enabled, followup_sequence, followup_quiet_hours, followup_max_touches, created_at, updated_at FROM tenants ORDER BY created_at ASC`,
  );
  return (result?.rows || []).map(mapTenantRow);
}

export async function createTenant(tenant = {}) {
  if (!isDatabaseConfigured()) {
    return memory.createTenant(tenant);
  }
  const now = new Date().toISOString();
  const result = await query(
    `INSERT INTO tenants (id, name, slug, config, status, subscription, template_id, industry, attributes, allowed_origins, handoff_enabled, handoff_method, handoff_email, handoff_webhook_url, handoff_on_status, followup_enabled, followup_sequence, followup_quiet_hours, followup_max_touches, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
     ON CONFLICT (slug) DO NOTHING
     RETURNING id, name, slug, config, status, subscription, template_id, industry, attributes, allowed_origins, handoff_enabled, handoff_method, handoff_email, handoff_webhook_url, handoff_on_status, followup_enabled, followup_sequence, followup_quiet_hours, followup_max_touches, created_at, updated_at`,
    [
      String(tenant.id || `tenant-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`),
      String(tenant.name || "Untitled Agency"),
      String(tenant.slug || `agency-${Date.now()}`),
      JSON.stringify({ ...DEFAULT_TENANT_CONFIG, ...(tenant.config || {}) }),
      tenant.status || "active",
      tenant.subscription || "trial",
      String(tenant.templateId || "realestate"),
      String(tenant.industry || "real-estate"),
      JSON.stringify(tenant.attributes || {}),
      JSON.stringify(Array.isArray(tenant.allowedOrigins) ? tenant.allowedOrigins : []),
      Boolean(tenant.handoffEnabled),
      String(tenant.handoffMethod || "email"),
      tenant.handoffEmail ? String(tenant.handoffEmail) : null,
      tenant.handoffWebhookUrl ? String(tenant.handoffWebhookUrl) : null,
      String(tenant.handoffOnStatus || "Hot"),
      Boolean(tenant.followupEnabled),
      JSON.stringify(Array.isArray(tenant.followupSequence) ? tenant.followupSequence : []),
      JSON.stringify(
        tenant.followupQuietHours && typeof tenant.followupQuietHours === "object"
          ? tenant.followupQuietHours
          : { start: "22:00", end: "08:00", timezone: "Africa/Cairo" },
      ),
      Number.isFinite(Number(tenant.followupMaxTouches)) ? Number(tenant.followupMaxTouches) : 5,
      now,
      now,
    ],
  );
  // The insert is the arbiter: a conflicting slug swallows it, so expose the
  // conflict as null instead of re-selecting and returning the other tenant's
  // row as a successful create. Any other constraint violation still throws.
  return mapTenantRow(result?.rows?.[0] || null);
}

export async function updateTenant(id, patch = {}) {
  if (!isDatabaseConfigured()) {
    return memory.updateTenant(id, patch);
  }
  const fields = [];
  const params = [id];
  let index = 1;
  if (patch.name !== undefined) {
    fields.push(`name = $${++index}`);
    params.push(patch.name);
  }
  if (patch.slug !== undefined) {
    fields.push(`slug = $${++index}`);
    params.push(patch.slug);
  }
  if (patch.config !== undefined) {
    // Atomic JSONB merge: config = config || $n::jsonb
    // This merges the patch into the existing config in a single atomic operation,
    // eliminating the SELECT→merge→UPDATE race condition. The || operator merges
    // the incoming JSONB over the stored JSONB, so unrelated keys (webhookUrl,
    // webhookSecret, etc.) are preserved automatically.
    fields.push(`config = config || $${++index}::jsonb`);
    params.push(JSON.stringify(patch.config || {}));
  }
  if (patch.status !== undefined) {
    fields.push(`status = $${++index}`);
    params.push(patch.status);
  }
  if (patch.subscription !== undefined) {
    fields.push(`subscription = $${++index}`);
    params.push(patch.subscription);
  }
  if (patch.templateId !== undefined) {
    fields.push(`template_id = $${++index}`);
    params.push(String(patch.templateId || "realestate"));
  }
  if (patch.industry !== undefined) {
    fields.push(`industry = $${++index}`);
    params.push(String(patch.industry || "real-estate"));
  }
  if (patch.attributes !== undefined) {
    fields.push(`attributes = $${++index}`);
    params.push(JSON.stringify(patch.attributes || {}));
  }
  if (patch.allowedOrigins !== undefined) {
    fields.push(`allowed_origins = $${++index}`);
    params.push(JSON.stringify(Array.isArray(patch.allowedOrigins) ? patch.allowedOrigins : []));
  }
  if (patch.handoffEnabled !== undefined) {
    fields.push(`handoff_enabled = $${++index}`);
    params.push(Boolean(patch.handoffEnabled));
  }
  if (patch.handoffMethod !== undefined) {
    fields.push(`handoff_method = $${++index}`);
    params.push(String(patch.handoffMethod || "email"));
  }
  if (patch.handoffEmail !== undefined) {
    fields.push(`handoff_email = $${++index}`);
    params.push(patch.handoffEmail ? String(patch.handoffEmail) : null);
  }
  if (patch.handoffWebhookUrl !== undefined) {
    fields.push(`handoff_webhook_url = $${++index}`);
    params.push(patch.handoffWebhookUrl ? String(patch.handoffWebhookUrl) : null);
  }
  if (patch.handoffOnStatus !== undefined) {
    fields.push(`handoff_on_status = $${++index}`);
    params.push(String(patch.handoffOnStatus || "Hot"));
  }
  if (patch.followupEnabled !== undefined) {
    fields.push(`followup_enabled = $${++index}`);
    params.push(Boolean(patch.followupEnabled));
  }
  if (patch.followupSequence !== undefined) {
    fields.push(`followup_sequence = $${++index}`);
    params.push(JSON.stringify(Array.isArray(patch.followupSequence) ? patch.followupSequence : []));
  }
  if (patch.followupQuietHours !== undefined) {
    fields.push(`followup_quiet_hours = $${++index}`);
    params.push(JSON.stringify(patch.followupQuietHours || {}));
  }
  if (patch.followupMaxTouches !== undefined) {
    fields.push(`followup_max_touches = $${++index}`);
    params.push(Number(patch.followupMaxTouches) || 0);
  }
  if (fields.length === 0) {
    const current = await getTenantById(id);
    return current;
  }
  const result = await query(
    `UPDATE tenants SET ${fields.join(", ")}, updated_at = now() WHERE id = $1 RETURNING id, name, slug, config, status, subscription, template_id, industry, attributes, allowed_origins, handoff_enabled, handoff_method, handoff_email, handoff_webhook_url, handoff_on_status, followup_enabled, followup_sequence, followup_quiet_hours, followup_max_touches, created_at, updated_at`,
    params,
  );
  return mapTenantRow(result?.rows?.[0] || null);
}

export async function getTenantConfig(clientId) {
  const tenant = await getTenantByClientId(clientId);
  if (!tenant) return null;
  if (tenant.status !== "active") return null;
  return {
    clientId: tenant.id,
    tenantId: tenant.id,
    name: tenant.name,
    primaryColor: tenant.config?.primaryColor || "#14b8a6",
    accentColor: tenant.config?.accentColor || "#f59e0b",
    greeting: tenant.config?.greeting || "",
    logo: tenant.config?.logo || "",
    phone: tenant.config?.phone || "",
    email: tenant.config?.email || "",
    googleSheetId: tenant.config?.googleSheetId || "",
    webhookUrl: tenant.config?.webhookUrl || "",
    webhookSecret: tenant.config?.webhookSecret || "",
    status: tenant.status,
    subscription: tenant.subscription,
    templateId: tenant.templateId || tenant.config?.templateId || "realestate",
    industry: tenant.industry || tenant.config?.industry || "real-estate",
  };
}

// ---- Fallback dispatcher ----------------------------------------------------

export async function countLeadsToday() {
  if (isDatabaseConfigured()) {
    const result = await query(
      `SELECT COUNT(*)::int AS count FROM leads
       WHERE status <> 'Deleted' AND created_at::date = CURRENT_DATE`,
    );
    return Number(result?.rows?.[0]?.count || 0);
  }
  return memory.countLeadsToday();
}

// ---- LLM usage and provider counts (admin usage/overview APIs) --------------

// pg parses DATE into a JS Date and NUMERIC/BIGINT into strings; normalize
// every row to `{ tenantId, date, tokens, messages, cost, byProvider }` with
// the date as the stored `YYYY-MM-DD` string, matching the memory path.
function normalizeUsageDate(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value ?? "").slice(0, 10);
}

function normalizeByProvider(value) {
  if (!value) return {};
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof value === "object" ? value : {};
}

/**
 * Every llm_usage row whose stored date falls inside [from, to] (inclusive),
 * as camelCase rows sorted by tenantId then date. The WHERE clause compares
 * the stored `YYYY-MM-DD` date string directly — no local Date parsing — so
 * monthly aggregation boundaries are exact (Review Focus #5).
 *
 * @param {{from: string, to: string}} range
 * @returns {Promise<object[]>}
 */
export async function listLLMUsageInRange({ from, to } = {}) {
  if (!isDatabaseConfigured()) {
    return memory.listLLMUsageInRange({ from, to });
  }
  const result = await query(
    `SELECT tenant_id, date, tokens, messages, cost, by_provider
       FROM llm_usage
      WHERE date >= $1 AND date <= $2
      ORDER BY tenant_id ASC, date ASC`,
    [from, to],
  );
  return (result.rows || []).map((row) => ({
    tenantId: row.tenant_id,
    date: normalizeUsageDate(row.date),
    tokens: Number(row.tokens) || 0,
    messages: Number(row.messages) || 0,
    cost: Number(row.cost) || 0,
    byProvider: normalizeByProvider(row.by_provider),
  }));
}

/**
 * AI provider registry counts `{ total, enabled }` for the admin overview.
 *
 * @returns {Promise<{total: number, enabled: number}>}
 */
export async function getProviderCounts() {
  if (!isDatabaseConfigured()) {
    return memory.getProviderCounts();
  }
  const result = await query(
    `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE enabled)::int AS enabled
       FROM ai_providers`,
  );
  const row = result.rows?.[0] || {};
  return { total: Number(row.total) || 0, enabled: Number(row.enabled) || 0 };
}

// ---- Backup / restore -------------------------------------------------------

export async function exportSnapshot() {
  if (!isDatabaseConfigured()) {
    return memory.exportSnapshot();
  }
  const tenants = await query(`SELECT * FROM tenants ORDER BY created_at ASC`);
  const leads = await query(`SELECT * FROM leads ORDER BY created_at ASC`);
  const conversations = await query(`SELECT * FROM conversations ORDER BY created_at ASC`);
  const channelConfigs = await query(`SELECT * FROM channel_configs ORDER BY created_at ASC`);
  const channelSessions = await query(`SELECT * FROM channel_sessions ORDER BY created_at ASC`);
  const knowledgeFiles = await query(`SELECT * FROM knowledge_files ORDER BY created_at ASC`);
  const knowledgeRows = await query(`SELECT * FROM knowledge_rows ORDER BY created_at ASC`);
  return {
    tenants: tenants?.rows || [],
    leads: leads?.rows || [],
    conversations: conversations?.rows || [],
    channelConfigs: channelConfigs?.rows || [],
    channelSessions: channelSessions?.rows || [],
    knowledgeFiles: (knowledgeFiles?.rows || []).map((row) => ({
      ...row,
      file_data: row.file_data ? Buffer.from(row.file_data).toString("base64") : null,
    })),
    knowledgeRows: knowledgeRows?.rows || [],
    exportedAt: new Date().toISOString(),
  };
}

export async function restoreSnapshot(snapshot = {}) {
  // The snapshot replaces every table, so no cached knowledge count can
  // survive it — on either backend.
  invalidateKnowledgeCountCache();
  if (!isDatabaseConfigured()) {
    return memory.restoreSnapshot(snapshot);
  }
  const toBytea = (value) => {
    if (!value) return null;
    if (Buffer.isBuffer(value)) return value;
    if (typeof value === "string") return Buffer.from(value, "base64");
    if (value.type === "Buffer" && Array.isArray(value.data)) return Buffer.from(value.data);
    return null;
  };
  const client = await getClient();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM knowledge_rows");
    await client.query("DELETE FROM knowledge_files");
    await client.query("DELETE FROM channel_sessions");
    await client.query("DELETE FROM channel_configs");
    await client.query("DELETE FROM conversations");
    await client.query("DELETE FROM leads");
    await client.query("DELETE FROM tenants");
    for (const tenant of snapshot.tenants || []) {
      await client.query(
        `INSERT INTO tenants (id, name, slug, config, status, subscription, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          tenant.id,
          tenant.name,
          tenant.slug,
          JSON.stringify(tenant.config || {}),
          tenant.status || "active",
          tenant.subscription || "trial",
          tenant.created_at || new Date().toISOString(),
          tenant.updated_at || new Date().toISOString(),
        ],
      );
    }
    for (const lead of snapshot.leads || []) {
      await client.query(
        `INSERT INTO leads (
           id, tenant_id, name, property_type, purpose, budget_min, budget_max, budget_currency,
           location, phone, score, classification, status, source, utm_source, utm_campaign,
           transcript, summary, notes, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,
        [
          lead.id,
          lead.tenant_id,
          lead.name,
          lead.property_type,
          lead.purpose,
          lead.budget_min,
          lead.budget_max,
          lead.budget_currency,
          lead.location,
          lead.phone,
          lead.score,
          lead.classification,
          lead.status,
          lead.source,
          lead.utm_source,
          lead.utm_campaign,
          lead.transcript ? JSON.stringify(lead.transcript) : null,
          lead.summary,
          lead.notes,
          lead.created_at || new Date().toISOString(),
          lead.updated_at || new Date().toISOString(),
        ],
      );
    }
    for (const conversation of snapshot.conversations || []) {
      await client.query(
        `INSERT INTO conversations (
           id, lead_id, tenant_id, role, message, channel, external_user_id,
           external_message_id, state, created_at
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          conversation.id,
          conversation.lead_id,
          conversation.tenant_id,
          conversation.role,
          conversation.message,
          conversation.channel || "web",
          conversation.external_user_id || null,
          conversation.external_message_id || null,
          JSON.stringify(
            conversation.state && typeof conversation.state === "object" ? conversation.state : {},
          ),
          conversation.created_at || new Date().toISOString(),
        ],
      );
    }
    for (const config of snapshot.channelConfigs || []) {
      await client.query(
        `INSERT INTO channel_configs (id, tenant_id, channel, config, enabled, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          config.id,
          config.tenant_id,
          config.channel,
          JSON.stringify(config.config || {}),
          config.enabled === undefined ? true : Boolean(config.enabled),
          config.created_at || new Date().toISOString(),
          config.updated_at || new Date().toISOString(),
        ],
      );
    }
    for (const session of snapshot.channelSessions || []) {
      await client.query(
        `INSERT INTO channel_sessions (
           id, tenant_id, channel, external_user_id, lead_id, state, opted_out,
           last_inbound_at, last_outbound_at, created_at, updated_at
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          session.id,
          session.tenant_id,
          session.channel,
          session.external_user_id,
          session.lead_id || null,
          JSON.stringify(session.state && typeof session.state === "object" ? session.state : {}),
          Boolean(session.opted_out),
          session.last_inbound_at || null,
          session.last_outbound_at || null,
          session.created_at || new Date().toISOString(),
          session.updated_at || new Date().toISOString(),
        ],
      );
    }
    for (const file of snapshot.knowledgeFiles || []) {
      await client.query(
        `INSERT INTO knowledge_files (
           id, tenant_id, name, original_name, file_type, mime_type, size_bytes,
           row_count, error_count, columns, mapping, metadata, errors, checksum,
           status, file_data, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
        [
          file.id,
          file.tenant_id,
          file.name,
          file.original_name,
          file.file_type,
          file.mime_type || null,
          Number(file.size_bytes || 0),
          Number(file.row_count || 0),
          Number(file.error_count || 0),
          JSON.stringify(file.columns || []),
          JSON.stringify(file.mapping || {}),
          JSON.stringify(file.metadata || {}),
          JSON.stringify(file.errors || []),
          file.checksum || null,
          file.status || "ready",
          toBytea(file.file_data),
          file.created_at || new Date().toISOString(),
          file.updated_at || new Date().toISOString(),
        ],
      );
    }
    for (const row of snapshot.knowledgeRows || []) {
      await client.query(
        `INSERT INTO knowledge_rows (id, tenant_id, file_id, row_index, data, search_text, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          row.id,
          row.tenant_id,
          row.file_id,
          Number(row.row_index || 0),
          JSON.stringify(row.data || {}),
          row.search_text || "",
          row.created_at || new Date().toISOString(),
        ],
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
  return {
    restored: {
      tenants: (snapshot.tenants || []).length,
      leads: (snapshot.leads || []).length,
      conversations: (snapshot.conversations || []).length,
      channelConfigs: (snapshot.channelConfigs || []).length,
      channelSessions: (snapshot.channelSessions || []).length,
      knowledgeFiles: (snapshot.knowledgeFiles || []).length,
      knowledgeRows: (snapshot.knowledgeRows || []).length,
    },
  };
}

// ---- Knowledge base -------------------------------------------------------

const KNOWLEDGE_FILE_COLUMNS = `
  id, tenant_id, name, original_name, file_type, mime_type, size_bytes,
  row_count, error_count, columns, mapping, metadata, errors, checksum,
  status, created_at, updated_at
`;

function knowledgeJson(value, fallback) {
  if (value === undefined || value === null) return JSON.stringify(fallback);
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}

/**
 * Create a knowledge file. A repeated tenant checksum updates that file so a
 * re-upload is idempotent.
 *
 * @param {object} input
 * @returns {Promise<object>}
 */
export async function createKnowledgeFile(input = {}) {
  if (!isDatabaseConfigured()) {
    const created = await memory.createKnowledgeFile(input);
    invalidateKnowledgeCountCache(input.tenantId);
    return created;
  }
  const result = await query(
    `INSERT INTO knowledge_files (
       tenant_id, name, original_name, file_type, mime_type, size_bytes,
       row_count, error_count, columns, mapping, metadata, errors, checksum,
       status, file_data, created_at, updated_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,now(),now())
     ON CONFLICT (tenant_id, checksum) DO UPDATE SET
       name = EXCLUDED.name,
       original_name = EXCLUDED.original_name,
       file_type = EXCLUDED.file_type,
       mime_type = EXCLUDED.mime_type,
       size_bytes = EXCLUDED.size_bytes,
       row_count = EXCLUDED.row_count,
       error_count = EXCLUDED.error_count,
       columns = EXCLUDED.columns,
       mapping = EXCLUDED.mapping,
       metadata = EXCLUDED.metadata,
       errors = EXCLUDED.errors,
       status = EXCLUDED.status,
       file_data = EXCLUDED.file_data,
       updated_at = now()
     RETURNING ${KNOWLEDGE_FILE_COLUMNS}`,
    [
      resolveTenantId(input.tenantId),
      String(input.name ?? input.originalName ?? "file").trim() || "file",
      String(input.originalName ?? input.name ?? "file").trim() || "file",
      String(input.fileType ?? "xlsx").trim().toLowerCase(),
      input.mimeType ?? null,
      Number(input.sizeBytes ?? 0) || 0,
      Number(input.rowCount ?? 0) || 0,
      Number(input.errorCount ?? 0) || 0,
      knowledgeJson(input.columns, []),
      knowledgeJson(input.mapping, {}),
      knowledgeJson(input.metadata, {}),
      knowledgeJson(input.errors, []),
      input.checksum ? String(input.checksum) : null,
      String(input.status ?? "ready"),
      Buffer.isBuffer(input.buffer) ? input.buffer : input.fileData || null,
    ],
  );
  const file = mapKnowledgeFileRow(result?.rows?.[0] || null);
  invalidateKnowledgeCountCache(input.tenantId);
  return file;
}

/**
 * List a tenant's knowledge files, newest first.
 *
 * @param {string} tenantId
 * @returns {Promise<object[]>}
 */
export async function listKnowledgeFiles(tenantId) {
  if (!isDatabaseConfigured()) {
    return memory.listKnowledgeFiles(tenantId);
  }
  const result = await query(
    `SELECT ${KNOWLEDGE_FILE_COLUMNS} FROM knowledge_files
     WHERE tenant_id = $1 ORDER BY created_at DESC`,
    [resolveTenantId(tenantId)],
  );
  return (result?.rows || []).map(mapKnowledgeFileRow);
}

/**
 * Read one knowledge file inside its tenant.
 *
 * @param {string} tenantId
 * @param {string} id
 * @returns {Promise<object|null>}
 */
export async function getKnowledgeFile(tenantId, id) {
  if (!isDatabaseConfigured()) {
    return memory.getKnowledgeFile(tenantId, id);
  }
  const result = await query(
    `SELECT ${KNOWLEDGE_FILE_COLUMNS} FROM knowledge_files
     WHERE tenant_id = $1 AND id = $2 LIMIT 1`,
    [resolveTenantId(tenantId), String(id)],
  );
  return mapKnowledgeFileRow(result?.rows?.[0] || null);
}

/**
 * Look up a knowledge file by its tenant checksum.
 *
 * @param {string} tenantId
 * @param {string} checksum
 * @returns {Promise<object|null>}
 */
export async function getKnowledgeFileByChecksum(tenantId, checksum) {
  if (!isDatabaseConfigured()) {
    return memory.getKnowledgeFileByChecksum(tenantId, checksum);
  }
  const result = await query(
    `SELECT ${KNOWLEDGE_FILE_COLUMNS} FROM knowledge_files
     WHERE tenant_id = $1 AND checksum = $2 LIMIT 1`,
    [resolveTenantId(tenantId), String(checksum)],
  );
  return mapKnowledgeFileRow(result?.rows?.[0] || null);
}

const KNOWLEDGE_UPDATE_COLUMNS = {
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

const KNOWLEDGE_JSON_UPDATE_KEYS = new Set(["columns", "mapping", "metadata", "errors"]);

/**
 * Patch a knowledge file inside its tenant.
 *
 * @param {string} tenantId
 * @param {string} id
 * @param {object} patch
 * @returns {Promise<object|null>}
 */
export async function updateKnowledgeFile(tenantId, id, patch = {}) {
  if (!isDatabaseConfigured()) {
    return memory.updateKnowledgeFile(tenantId, id, patch);
  }
  const sets = [];
  const params = [];
  for (const [key, value] of Object.entries(patch)) {
    const column = KNOWLEDGE_UPDATE_COLUMNS[key];
    if (!column) continue;
    params.push(KNOWLEDGE_JSON_UPDATE_KEYS.has(key) ? knowledgeJson(value, key === "columns" ? [] : {}) : value);
    sets.push(`${column} = $${params.length}`);
  }
  if (sets.length === 0) {
    return getKnowledgeFile(tenantId, id);
  }
  params.push(resolveTenantId(tenantId));
  params.push(String(id));
  const result = await query(
    `UPDATE knowledge_files SET ${sets.join(", ")}, updated_at = now()
     WHERE tenant_id = $${params.length - 1} AND id = $${params.length}
     RETURNING ${KNOWLEDGE_FILE_COLUMNS}`,
    params,
  );
  return mapKnowledgeFileRow(result?.rows?.[0] || null);
}

/**
 * Hard-delete a file and its rows.
 *
 * @param {string} tenantId
 * @param {string} id
 * @returns {Promise<{deleted: boolean}>}
 */
export async function deleteKnowledgeFile(tenantId, id) {
  if (!isDatabaseConfigured()) {
    const deleted = await memory.deleteKnowledgeFile(tenantId, id);
    invalidateKnowledgeCountCache(tenantId);
    return deleted;
  }
  const result = await query(
    `DELETE FROM knowledge_files WHERE tenant_id = $1 AND id = $2 RETURNING id`,
    [resolveTenantId(tenantId), String(id)],
  );
  invalidateKnowledgeCountCache(tenantId);
  return { deleted: (result?.rowCount || 0) > 0 };
}

/**
 * Replace every row of a knowledge file inside one transaction.
 *
 * @param {string} tenantId
 * @param {string} fileId
 * @param {object[]} rows
 * @returns {Promise<{inserted: number}>}
 */
export async function replaceKnowledgeRows(tenantId, fileId, rows = []) {
  if (!isDatabaseConfigured()) {
    return memory.replaceKnowledgeRows(tenantId, fileId, rows);
  }
  const tenant = resolveTenantId(tenantId);
  const client = await getClient();
  try {
    await client.query("BEGIN");
    await client.query(`DELETE FROM knowledge_rows WHERE tenant_id = $1 AND file_id = $2`, [
      tenant,
      String(fileId),
    ]);
    for (const row of rows) {
      await client.query(
        `INSERT INTO knowledge_rows (tenant_id, file_id, row_index, data, search_text, created_at)
         VALUES ($1,$2,$3,$4,$5,now())`,
        [
          tenant,
          String(fileId),
          Number(row.rowIndex ?? row.row_index ?? 0) || 0,
          knowledgeJson(row.data, {}),
          String(row.searchText ?? row.search_text ?? ""),
        ],
      );
    }
    await client.query("COMMIT");
    return { inserted: rows.length };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Read a page of rows for one file inside its tenant.
 *
 * @param {string} tenantId
 * @param {string} fileId
 * @param {{limit?: number, offset?: number}} [options]
 * @returns {Promise<{rows: object[], total: number}>}
 */
export async function getKnowledgeRows(tenantId, fileId, { limit = 100, offset = 0 } = {}) {
  if (!isDatabaseConfigured()) {
    return memory.getKnowledgeRows(tenantId, fileId, { limit, offset });
  }
  const tenant = resolveTenantId(tenantId);
  const [count, page] = await Promise.all([
    query(`SELECT COUNT(*)::int AS count FROM knowledge_rows WHERE tenant_id = $1 AND file_id = $2`, [
      tenant,
      String(fileId),
    ]),
    query(
      `SELECT id, tenant_id, file_id, row_index, data, search_text, created_at
       FROM knowledge_rows
       WHERE tenant_id = $1 AND file_id = $2
       ORDER BY row_index ASC
       LIMIT $3 OFFSET $4`,
      [tenant, String(fileId), Math.max(0, Number(limit) || 0), Math.max(0, Number(offset) || 0)],
    ),
  ]);
  return {
    rows: (page?.rows || []).map(mapKnowledgeRowRow),
    total: Number(count?.rows?.[0]?.count || 0),
  };
}

/**
 * Search knowledge rows of one tenant. Every term must appear in the row text.
 *
 * @param {string} tenantId
 * @param {{terms?: string[], limit?: number}} [options]
 * @returns {Promise<object[]>}
 */
export async function searchKnowledgeRows(tenantId, { terms = [], limit = 5 } = {}) {
  if (!isDatabaseConfigured()) {
    return memory.searchKnowledgeRows(tenantId, { terms, limit });
  }
  const normalized = terms
    .map((term) => String(term || "").trim())
    .filter(Boolean);
  if (normalized.length === 0) return [];
  const params = [resolveTenantId(tenantId)];
  const conditions = normalized.map((term) => {
    params.push(`%${term}%`);
    return `search_text ILIKE $${params.length}`;
  });
  params.push(Math.max(1, Number(limit) || 5));
  const result = await query(
    `SELECT id, tenant_id, file_id, row_index, data, search_text, created_at
     FROM knowledge_rows
     WHERE tenant_id = $1 AND ${conditions.join(" AND ")}
     ORDER BY row_index ASC
     LIMIT $${params.length}`,
    params,
  );
  return (result?.rows || []).map(mapKnowledgeRowRow);
}

/**
 * Count the knowledge files of a tenant.
 *
 * @param {string} tenantId
 * @returns {Promise<number>}
 */
export async function countKnowledgeFiles(tenantId) {
  if (!isDatabaseConfigured()) {
    return memory.countKnowledgeFiles(tenantId);
  }
  const result = await query(
    `SELECT COUNT(*)::int AS count FROM knowledge_files WHERE tenant_id = $1`,
    [resolveTenantId(tenantId)],
  );
  return Number(result?.rows?.[0]?.count || 0);
}

// ---- Cached knowledge file counts (chat round-trip reduction) ----------------

// The chat path counts a tenant's knowledge files more than once per message
// (maybeAnswerKnowledge + the knowledgeCount lookup). A short-TTL bounded
// cache removes the duplicate reads; every knowledge-file mutation owned by
// this module (create/delete/restore) invalidates the cached count, so a
// number can never go stale through a mutation.
export const KNOWLEDGE_COUNT_CACHE_TTL_MS = 45_000;

const KNOWLEDGE_COUNT_KEY_PREFIX = "knowledge-count:";
const knowledgeCountCache = createTtlCache({
  maxEntries: 500,
  ttlMs: KNOWLEDGE_COUNT_CACHE_TTL_MS,
});

function knowledgeCountKey(tenantId) {
  return KNOWLEDGE_COUNT_KEY_PREFIX + resolveTenantId(tenantId);
}

/**
 * Drop cached knowledge-file counts. With a tenantId only that tenant's
 * entry is dropped; without one, every entry is cleared (restoreSnapshot).
 *
 * @param {string} [tenantId]
 */
export function invalidateKnowledgeCountCache(tenantId) {
  if (tenantId === undefined || tenantId === null || tenantId === "") {
    knowledgeCountCache.invalidate("");
    return;
  }
  knowledgeCountCache.delete(knowledgeCountKey(tenantId));
}

/**
 * countKnowledgeFiles behind a bounded 45s TTL cache. Same contract as
 * countKnowledgeFiles (a plain number for the tenant, both backends).
 *
 * @param {string} tenantId
 * @returns {Promise<number>}
 */
export async function countKnowledgeFilesCached(tenantId) {
  const key = knowledgeCountKey(tenantId);
  const cached = knowledgeCountCache.get(key);
  if (cached !== undefined) return cached;
  const count = await countKnowledgeFiles(tenantId);
  knowledgeCountCache.set(key, count);
  return count;
}

/**
 * Read the original upload bytes of a file inside its tenant.
 *
 * @param {string} tenantId
 * @param {string} id
 * @returns {Promise<Buffer|null>}
 */
export async function getKnowledgeFileData(tenantId, id) {
  if (!isDatabaseConfigured()) {
    return memory.getKnowledgeFileData(tenantId, id);
  }
  const result = await query(
    `SELECT file_data FROM knowledge_files WHERE tenant_id = $1 AND id = $2 LIMIT 1`,
    [resolveTenantId(tenantId), String(id)],
  );
  const value = result?.rows?.[0]?.file_data;
  if (!value) return null;
  return Buffer.isBuffer(value) ? Buffer.from(value) : Buffer.from(value);
}

// ---- Knowledge chunks (pgvector) -------------------------------------------

/**
 * Create knowledge chunks for a file.
 * @param {string} tenantId
 * @param {string} fileId
 * @param {object[]} chunks - Array of { chunkIndex, content, embedding?, tokens }
 * @returns {Promise<{inserted: number}>}
 */
export async function createKnowledgeChunks(tenantId, fileId, chunks = []) {
  if (!isDatabaseConfigured()) {
    return memory.createKnowledgeChunks(tenantId, fileId, chunks);
  }
  if (!chunks.length) return { inserted: 0 };
  const resolvedTenantId = resolveTenantId(tenantId);
  const now = new Date();
  const client = await getClient();
  try {
    await client.query("BEGIN");
    for (const chunk of chunks) {
      await client.query(
        `INSERT INTO knowledge_chunks (tenant_id, file_id, chunk_index, content, embedding, tokens, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (tenant_id, file_id, chunk_index) DO UPDATE SET
           content = EXCLUDED.content,
           embedding = EXCLUDED.embedding,
           tokens = EXCLUDED.tokens`,
        [
          resolvedTenantId,
          String(fileId),
          Number(chunk.chunkIndex ?? 0),
          String(chunk.content ?? ""),
          chunk.embedding ? JSON.stringify(chunk.embedding) : null,
          Number(chunk.tokens ?? 0),
          now,
        ],
      );
    }
    await client.query("COMMIT");
    return { inserted: chunks.length };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Read a page of chunks for one file inside its tenant.
 * @param {string} tenantId
 * @param {string} fileId
 * @param {{limit?: number, offset?: number}} [options]
 * @returns {Promise<{rows: object[], total: number}>}
 */
export async function getKnowledgeChunks(tenantId, fileId, { limit = 100, offset = 0 } = {}) {
  if (!isDatabaseConfigured()) {
    return memory.getKnowledgeChunks(tenantId, fileId, { limit, offset });
  }
  const resolvedTenantId = resolveTenantId(tenantId);
  const [rowsResult, countResult] = await Promise.all([
    query(
      `SELECT * FROM knowledge_chunks
       WHERE tenant_id = $1 AND file_id = $2
       ORDER BY chunk_index
       LIMIT $3 OFFSET $4`,
      [resolvedTenantId, String(fileId), Math.max(0, Number(limit) || 0), Math.max(0, Number(offset) || 0)],
    ),
    query(
      `SELECT COUNT(*)::int AS total FROM knowledge_chunks WHERE tenant_id = $1 AND file_id = $2`,
      [resolvedTenantId, String(fileId)],
    ),
  ]);
  return {
    rows: (rowsResult?.rows || []).map(mapKnowledgeChunkRow),
    total: Number(countResult?.rows?.[0]?.total || 0),
  };
}

/**
 * Delete all chunks for a file.
 * @param {string} tenantId
 * @param {string} fileId
 * @returns {Promise<{deleted: number}>}
 */
export async function deleteKnowledgeChunks(tenantId, fileId) {
  if (!isDatabaseConfigured()) {
    return memory.deleteKnowledgeChunks(tenantId, fileId);
  }
  const resolvedTenantId = resolveTenantId(tenantId);
  const result = await query(
    `DELETE FROM knowledge_chunks WHERE tenant_id = $1 AND file_id = $2`,
    [resolvedTenantId, String(fileId)],
  );
  return { deleted: result?.rowCount || 0 };
}

/**
 * Search knowledge chunks by embedding vector (cosine similarity).
 * @param {string} tenantId
 * @param {{embedding: number[], limit?: number}} options
 * @returns {Promise<object[]>}
 */
export async function searchKnowledgeChunks(tenantId, { embedding, limit = 5 } = {}) {
  if (!isDatabaseConfigured()) {
    return memory.searchKnowledgeChunks(tenantId, { embedding, limit });
  }
  if (!embedding || !Array.isArray(embedding) || embedding.length === 0) {
    return [];
  }
  const resolvedTenantId = resolveTenantId(tenantId);
  const max = Math.max(1, Number(limit) || 5);
  // Convert embedding array to pgvector format
  const vectorStr = `[${embedding.join(",")}]`;
  const result = await query(
    `SELECT *, (embedding <=> $1::vector) AS distance
     FROM knowledge_chunks
     WHERE tenant_id = $2
     ORDER BY distance
     LIMIT $3`,
    [vectorStr, resolvedTenantId, max],
  );
  return (result?.rows || []).map((row) => ({
    ...mapKnowledgeChunkRow(row),
    score: 1 - Number(row.distance || 0), // Convert distance to similarity score
  }));
}

/**
 * Set vector indexed timestamp on a knowledge file.
 * @param {string} tenantId
 * @param {string} fileId
 * @returns {Promise<object|null>}
 */
export async function setKnowledgeFileVectorIndexed(tenantId, fileId) {
  if (!isDatabaseConfigured()) {
    return memory.setKnowledgeFileVectorIndexed(tenantId, fileId);
  }
  const resolvedTenantId = resolveTenantId(tenantId);
  const result = await query(
    `UPDATE knowledge_files SET vector_indexed_at = now(), updated_at = now()
     WHERE tenant_id = $1 AND id = $2
     RETURNING *`,
    [resolvedTenantId, String(fileId)],
  );
  return result?.rows?.[0] ? mapKnowledgeFileRow(result.rows[0]) : null;
}

/**
 * Insert an admin audit log entry.
 * @param {Object} entry
 * @param {string} entry.actor
 * @param {string} entry.action
 * @param {string} [entry.tenantId]
 * @param {string} [entry.target]
 * @param {string} [entry.details] - JSON string
 * @param {string} entry.requestId
 * @param {string} [entry.ip]
 * @returns {Promise<object|null>}
 */
export async function insertAdminAudit({ actor, action, tenantId, target, details, requestId, ip }) {
  if (!isDatabaseConfigured()) {
    return memory.insertAdminAudit({ actor, action, tenantId, target, details, requestId, ip });
  }
  const result = await query(
    `INSERT INTO admin_audit_log (actor, action, tenant_id, target, details, request_id, ip, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now())
     RETURNING id, actor, action, tenant_id, target, details, request_id, ip, created_at`,
    [actor, action, tenantId, target, details, requestId, ip],
  );
  return result?.rows?.[0] || null;
}

/**
 * List admin audit log entries with optional filters.
 * @param {Object} [options]
 * @param {number} [options.limit=100]
 * @param {number} [options.offset=0]
 * @param {string} [options.actor]
 * @param {string} [options.action]
 * @param {string} [options.tenantId]
 * @returns {Promise<{entries: Array, total: number}>}
 */
export async function listAdminAudit({ limit = 100, offset = 0, actor, action, tenantId } = {}) {
  if (!isDatabaseConfigured()) {
    return memory.listAdminAudit({ limit, offset, actor, action, tenantId });
  }
  const conditions = ["1=1"];
  const params = [];
  if (actor) {
    params.push(actor);
    conditions.push(`actor = $${params.length}`);
  }
  if (action) {
    params.push(action);
    conditions.push(`action = $${params.length}`);
  }
  if (tenantId) {
    params.push(tenantId);
    conditions.push(`tenant_id = $${params.length}`);
  }
  const where = conditions.join(" AND ");
  const totalResult = await query(`SELECT COUNT(*) FROM admin_audit_log WHERE ${where}`, params);
  const total = Number(totalResult?.rows?.[0]?.count || 0);
  params.push(limit, offset);
  const result = await query(
    `SELECT id, actor, action, tenant_id, target, details, request_id, ip, created_at
     FROM admin_audit_log
     WHERE ${where}
     ORDER BY created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  const entries = (result?.rows || []).map((row) => ({
    id: row.id,
    actor: row.actor,
    action: row.action,
    tenantId: row.tenant_id,
    target: row.target,
    details: row.details ? JSON.parse(row.details) : null,
    requestId: row.request_id,
    ip: row.ip,
    createdAt: row.created_at,
  }));
  return { entries, total };
}

// ---- Catalog v1 --------------------------------------------------------------

const UNIT_COLUMNS = `
  id, tenant_id, project_id, external_id, name, property_type, purpose,
  area_m2, bedrooms, bathrooms, finishing, price, down_payment_pct,
  installment_years, installment_freq, maturity_payments, availability,
  description, created_at, updated_at
`;

const PROJECT_COLUMNS = `
  id, tenant_id, name, slug, description, location, developer, status,
  created_at, updated_at
`;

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

/**
 * Search units with structured filters.
 *
 * @param {object} params
 * @param {string} params.tenantId
 * @param {string} [params.projectId]
 * @param {string} [params.propertyType]
 * @param {string} [params.purpose]
 * @param {number} [params.minPrice]
 * @param {number} [params.maxPrice]
 * @param {number} [params.minArea]
 * @param {number} [params.maxArea]
 * @param {number} [params.bedrooms]
 * @param {number} [params.bathrooms]
 * @param {string} [params.availability]
 * @param {string} [params.locationText]
 * @param {number} [params.limit=20]
 * @param {number} [params.offset=0]
 * @returns {Promise<{units: object[], total: number}>}
 */
export async function searchUnits({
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
  if (!isDatabaseConfigured()) {
    return memory.searchUnits({
      tenantId: resolveTenantId(tenantId),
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
      limit,
      offset,
    });
  }

  const conditions = ["tenant_id = $1"];
  const params = [resolveTenantId(tenantId)];
  let paramIndex = 1;

  if (projectId) {
    params.push(projectId);
    conditions.push(`project_id = $${++paramIndex}`);
  }

  if (propertyType) {
    params.push(propertyType);
    conditions.push(`property_type = $${++paramIndex}`);
  }

  if (purpose) {
    params.push(purpose);
    conditions.push(`purpose = $${++paramIndex}`);
  }

  if (minPrice !== undefined && minPrice !== null) {
    params.push(minPrice);
    conditions.push(`price >= $${++paramIndex}`);
  }

  if (maxPrice !== undefined && maxPrice !== null) {
    params.push(maxPrice);
    conditions.push(`price <= $${++paramIndex}`);
  }

  if (minArea !== undefined && minArea !== null) {
    params.push(minArea);
    conditions.push(`area_m2 >= $${++paramIndex}`);
  }

  if (maxArea !== undefined && maxArea !== null) {
    params.push(maxArea);
    conditions.push(`area_m2 <= $${++paramIndex}`);
  }

  if (bedrooms !== undefined && bedrooms !== null) {
    params.push(bedrooms);
    conditions.push(`bedrooms = $${++paramIndex}`);
  }

  if (bathrooms !== undefined && bathrooms !== null) {
    params.push(bathrooms);
    conditions.push(`bathrooms = $${++paramIndex}`);
  }

  if (availability) {
    params.push(availability);
    conditions.push(`availability = $${++paramIndex}`);
  }

  if (locationText) {
    params.push(locationText);
    conditions.push(`to_tsvector('arabic', coalesce(name, '') || ' ' || coalesce(description, '')) @@ plainto_tsquery('arabic', $${++paramIndex})`);
  }

  const whereClause = conditions.join(" AND ");
  
  const countResult = await query(
    `SELECT COUNT(*)::int AS total FROM units WHERE ${whereClause}`,
    params
  );
  const total = Number(countResult?.rows?.[0]?.total || 0);

  params.push(Math.max(1, Math.min(Number(limit) || 20, 100)));
  params.push(Math.max(0, Number(offset) || 0));
  
  const dataResult = await query(
    `SELECT ${UNIT_COLUMNS} FROM units WHERE ${whereClause} ORDER BY created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  const units = (dataResult?.rows || []).map(mapUnitRow);
  return { units, total };
}

/**
 * Search projects with basic filters.
 *
 * @param {object} params
 * @param {string} params.tenantId
 * @param {string} [params.status]
 * @param {string} [params.locationText]
 * @param {number} [params.limit=20]
 * @param {number} [params.offset=0]
 * @returns {Promise<{projects: object[], total: number}>}
 */
export async function searchProjects({
  tenantId,
  status,
  locationText,
  limit = 20,
  offset = 0,
} = {}) {
  if (!isDatabaseConfigured()) {
    return memory.searchProjects({
      tenantId: resolveTenantId(tenantId),
      status,
      locationText,
      limit,
      offset,
    });
  }

  const conditions = ["tenant_id = $1"];
  const params = [resolveTenantId(tenantId)];
  let paramIndex = 1;

  if (status) {
    params.push(status);
    conditions.push(`status = $${++paramIndex}`);
  }

  if (locationText) {
    params.push(locationText);
    conditions.push(`to_tsvector('arabic', coalesce(name, '') || ' ' || coalesce(description, '') || ' ' || coalesce(location, '')) @@ plainto_tsquery('arabic', $${++paramIndex})`);
  }

  const whereClause = conditions.join(" AND ");
  
  const countResult = await query(
    `SELECT COUNT(*)::int AS total FROM projects WHERE ${whereClause}`,
    params
  );
  const total = Number(countResult?.rows?.[0]?.total || 0);

  params.push(Math.max(1, Math.min(Number(limit) || 20, 100)));
  params.push(Math.max(0, Number(offset) || 0));
  
  const dataResult = await query(
    `SELECT ${PROJECT_COLUMNS} FROM projects WHERE ${whereClause} ORDER BY created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  const projects = (dataResult?.rows || []).map(mapProjectRow);
  return { projects, total };
}

/**
 * Get a single unit by external_id.
 *
 * @param {string} tenantId
 * @param {string} externalId
 * @returns {Promise<object|null>}
 */
export async function getUnitByExternalId(tenantId, externalId) {
  if (!isDatabaseConfigured()) {
    return memory.getUnitByExternalId(resolveTenantId(tenantId), externalId);
  }

  const result = await query(
    `SELECT ${UNIT_COLUMNS} FROM units WHERE tenant_id = $1 AND external_id = $2 LIMIT 1`,
    [resolveTenantId(tenantId), externalId]
  );

  return mapUnitRow(result?.rows?.[0] || null);
}

/**
 * Get multiple units by external_ids.
 *
 * Rows are returned ordered by external_id so the result is deterministic
 * across PostgreSQL and the in-memory store (Postgres does not guarantee row
 * order without ORDER BY); catalog consumers that need requested-id order
 * (compareUnits) re-order explicitly on top of this.
 *
 * @param {string} tenantId
 * @param {string[]} externalIds
 * @returns {Promise<object[]>}
 */
export async function getUnitsByExternalIds(tenantId, externalIds) {
  if (!externalIds?.length) return [];

  if (!isDatabaseConfigured()) {
    return memory.getUnitsByExternalIds(resolveTenantId(tenantId), externalIds);
  }

  const placeholders = externalIds.map((_, i) => `$${i + 2}`).join(",");
  const result = await query(
    `SELECT ${UNIT_COLUMNS} FROM units WHERE tenant_id = $1 AND external_id IN (${placeholders})
     ORDER BY external_id`,
    [resolveTenantId(tenantId), ...externalIds]
  );

  return (result?.rows || []).map(mapUnitRow);
}

/**
 * Get a single project by id.
 *
 * @param {string} tenantId
 * @param {string} projectId
 * @returns {Promise<object|null>}
 */
export async function getProjectById(tenantId, projectId) {
  if (!isDatabaseConfigured()) {
    return memory.getProjectById(resolveTenantId(tenantId), projectId);
  }

  const result = await query(
    `SELECT ${PROJECT_COLUMNS} FROM projects WHERE tenant_id = $1 AND id = $2 LIMIT 1`,
    [resolveTenantId(tenantId), projectId]
  );

  return mapProjectRow(result?.rows?.[0] || null);
}

/**
 * Get a project by slug.
 *
 * @param {string} tenantId
 * @param {string} slug
 * @returns {Promise<object|null>}
 */
export async function getProjectBySlug(tenantId, slug) {
  if (!isDatabaseConfigured()) {
    return memory.getProjectBySlug(resolveTenantId(tenantId), slug);
  }

  const result = await query(
    `SELECT ${PROJECT_COLUMNS} FROM projects WHERE tenant_id = $1 AND slug = $2 LIMIT 1`,
    [resolveTenantId(tenantId), slug]
  );

  return mapProjectRow(result?.rows?.[0] || null);
}

/**
 * Create or update a project.
 *
 * @param {object} params
 * @returns {Promise<object>}
 */
export async function upsertProject({ tenantId, name, slug, description, location, developer, status = "active" } = {}) {
  if (!isDatabaseConfigured()) {
    return memory.upsertProject({ tenantId, name, slug, description, location, developer, status });
  }

  const resolvedTenantId = resolveTenantId(tenantId);
  const now = new Date().toISOString();
  
  const result = await query(
    `INSERT INTO projects (tenant_id, name, slug, description, location, developer, status, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (tenant_id, slug) DO UPDATE SET
       name = EXCLUDED.name,
       description = EXCLUDED.description,
       location = EXCLUDED.location,
       developer = EXCLUDED.developer,
       status = EXCLUDED.status,
       updated_at = now()
     RETURNING ${PROJECT_COLUMNS}`,
    [resolvedTenantId, name, slug, description, location, developer, status, now, now]
  );

  return mapProjectRow(result?.rows?.[0] || null);
}

/**
 * Create or update a unit (upsert by external_id).
 *
 * @param {object} params
 * @returns {Promise<object>}
 */
export async function upsertUnit({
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
  if (!isDatabaseConfigured()) {
    return memory.upsertUnit({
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
      maturityPayments,
      availability,
      description,
    });
  }

  const resolvedTenantId = resolveTenantId(tenantId);
  const now = new Date().toISOString();
  
  const result = await query(
    `INSERT INTO units (
      tenant_id, project_id, external_id, name, property_type, purpose,
      area_m2, bedrooms, bathrooms, finishing, price, down_payment_pct,
      installment_years, installment_freq, maturity_payments, availability,
      description, created_at, updated_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
    ON CONFLICT (tenant_id, external_id) DO UPDATE SET
      project_id = EXCLUDED.project_id,
      name = EXCLUDED.name,
      property_type = EXCLUDED.property_type,
      purpose = EXCLUDED.purpose,
      area_m2 = EXCLUDED.area_m2,
      bedrooms = EXCLUDED.bedrooms,
      bathrooms = EXCLUDED.bathrooms,
      finishing = EXCLUDED.finishing,
      price = EXCLUDED.price,
      down_payment_pct = EXCLUDED.down_payment_pct,
      installment_years = EXCLUDED.installment_years,
      installment_freq = EXCLUDED.installment_freq,
      maturity_payments = EXCLUDED.maturity_payments,
      availability = EXCLUDED.availability,
      description = EXCLUDED.description,
      updated_at = now()
    RETURNING ${UNIT_COLUMNS}`,
    [
      resolvedTenantId,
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
      JSON.stringify(maturityPayments),
      availability,
      description,
      now,
      now,
    ]
  );

  return mapUnitRow(result?.rows?.[0] || null);
}

/**
 * Mark units as reserved if they're not in the provided external_ids list.
 *
 * @param {string} tenantId
 * @param {string[]} externalIds - List of external_ids that should remain available
 * @returns {Promise<{updated: number}>}
 */
export async function markUnitsNotInListAsReserved(tenantId, externalIds) {
  if (!externalIds?.length) return { updated: 0 };
  
  if (!isDatabaseConfigured()) {
    return memory.markUnitsNotInListAsReserved(resolveTenantId(tenantId), externalIds);
  }

  const placeholders = externalIds.map((_, i) => `$${i + 2}`).join(",");
  const result = await query(
    `UPDATE units SET availability = 'reserved', updated_at = now()
     WHERE tenant_id = $1 AND external_id NOT IN (${placeholders})
     RETURNING id`,
    [resolveTenantId(tenantId), ...externalIds]
  );

  return { updated: result?.rowCount || 0 };
}

/**
 * Update knowledge_file with last_synced_at and content_hash.
 *
 * @param {string} tenantId
 * @param {string} fileId
 * @param {object} patch
 * @returns {Promise<object|null>}
 */
export async function updateKnowledgeFileSyncInfo(tenantId, fileId, { lastSyncedAt, contentHash } = {}) {
  if (!isDatabaseConfigured()) {
    return memory.updateKnowledgeFileSyncInfo(resolveTenantId(tenantId), fileId, { lastSyncedAt, contentHash });
  }

  const sets = [];
  const params = [];
  // Placeholders are numbered from the value's final 1-based position
  // (params.length + 1 BEFORE the push) — `++params.length` inside the set
  // would misnumber every placeholder after the first.
  if (lastSyncedAt) {
    sets.push(`last_synced_at = $${params.length + 1}`);
    params.push(lastSyncedAt);
  }
  if (contentHash) {
    sets.push(`content_hash = $${params.length + 1}`);
    params.push(contentHash);
  }
  // Mirror the sync info into the metadata JSONB. Both keys must be written by
  // ONE assignment: a second `metadata = ...` in the same UPDATE evaluates
  // against the pre-update row in Postgres and silently drops the first key,
  // and jsonb_set(NULL, ...) yields NULL — hence the single chained
  // jsonb_set(COALESCE(metadata, '{}'::jsonb), ...) expression.
  if (lastSyncedAt || contentHash) {
    let metadataExpr = "COALESCE(metadata, '{}'::jsonb)";
    if (lastSyncedAt) {
      metadataExpr = `jsonb_set(${metadataExpr}, '{lastSyncedAt}', to_jsonb($${params.length + 1}::text))`;
      params.push(lastSyncedAt);
    }
    if (contentHash) {
      metadataExpr = `jsonb_set(${metadataExpr}, '{contentHash}', to_jsonb($${params.length + 1}::text))`;
      params.push(contentHash);
    }
    sets.push(`metadata = ${metadataExpr}`);
  }
  if (sets.length === 0) return getKnowledgeFile(tenantId, fileId);

  params.push(resolveTenantId(tenantId));
  params.push(String(fileId));
  
  const result = await query(
    `UPDATE knowledge_files SET ${sets.join(", ")}, updated_at = now()
     WHERE tenant_id = $${params.length - 1} AND id = $${params.length}
     RETURNING *`,
    params
  );

  return result?.rows?.[0] ? mapKnowledgeFileRow(result.rows[0]) : null;
}

// ---- Tenant users (client portal) ------------------------------------------
// Portal accounts live in `tenant_users` (migration v5), separate from the
// platform admin identity. Email is globally unique, so it is always trimmed
// and lowercased before a lookup or insert — "Ali@X.COM " and "ali@x.com"
// are one account. Every function mirrors lib/memory-store.js exactly.

const TENANT_USER_COLUMNS = `id, tenant_id, email, password_hash, role, status, created_at, last_login_at`;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value) {
  return UUID_PATTERN.test(String(value || ""));
}

function normalizeTenantUserEmail(email) {
  return String(email || "").trim().toLowerCase();
}

export async function createTenantUser({ tenantId, email, passwordHash } = {}) {
  const normalizedEmail = normalizeTenantUserEmail(email);
  const normalizedTenantId = String(tenantId || "").trim();
  if (!normalizedTenantId || !normalizedEmail || !passwordHash) {
    throw new Error("INVALID_INPUT");
  }
  if (!isDatabaseConfigured()) {
    return memory.createTenantUser({
      tenantId: normalizedTenantId,
      email: normalizedEmail,
      passwordHash,
    });
  }
  // The pre-check answers the common duplicate; the UNIQUE (email) index is
  // the arbiter for the race between two concurrent inserts (same pattern as
  // saveLead's idempotency key).
  const existing = await query(`SELECT 1 FROM tenant_users WHERE email = $1 LIMIT 1`, [
    normalizedEmail,
  ]);
  if (existing?.rows?.[0]) {
    throw new Error("EMAIL_TAKEN");
  }
  let result;
  try {
    result = await query(
      `INSERT INTO tenant_users (tenant_id, email, password_hash, role, status, created_at)
       VALUES ($1, $2, $3, 'owner', 'active', now())
       RETURNING ${TENANT_USER_COLUMNS}`,
      [normalizedTenantId, normalizedEmail, String(passwordHash)],
    );
  } catch (err) {
    if (err?.code === "23505") {
      throw new Error("EMAIL_TAKEN");
    }
    throw err;
  }
  return mapTenantUserRow(result?.rows?.[0]);
}

export async function getTenantUserByEmail(email) {
  const normalizedEmail = normalizeTenantUserEmail(email);
  if (!normalizedEmail) return null;
  if (!isDatabaseConfigured()) {
    return memory.getTenantUserByEmail(normalizedEmail);
  }
  const result = await query(
    `SELECT ${TENANT_USER_COLUMNS} FROM tenant_users WHERE email = $1 LIMIT 1`,
    [normalizedEmail],
  );
  return mapTenantUserRow(result?.rows?.[0] || null);
}

export async function getTenantUserById(id) {
  const userId = String(id || "");
  if (!userId) return null;
  if (!isDatabaseConfigured()) {
    return memory.getTenantUserById(userId);
  }
  // A malformed id is "not found", not a driver type error — the memory
  // store simply finds nothing for it either.
  if (!isUuid(userId)) return null;
  const result = await query(
    `SELECT ${TENANT_USER_COLUMNS} FROM tenant_users WHERE id = $1`,
    [userId],
  );
  return mapTenantUserRow(result?.rows?.[0] || null);
}

export async function setTenantUserStatus(userId, status) {
  if (status !== "active" && status !== "disabled") {
    throw new Error("INVALID_STATUS");
  }
  const id = String(userId || "");
  if (!isDatabaseConfigured()) {
    return memory.setTenantUserStatus(id, status);
  }
  if (!isUuid(id)) return null;
  const result = await query(
    `UPDATE tenant_users SET status = $2 WHERE id = $1 RETURNING ${TENANT_USER_COLUMNS}`,
    [id, status],
  );
  return mapTenantUserRow(result?.rows?.[0] || null);
}

export async function updateTenantUserPassword(userId, passwordHash) {
  const id = String(userId || "");
  if (!isDatabaseConfigured()) {
    return memory.updateTenantUserPassword(id, passwordHash);
  }
  if (!isUuid(id)) return null;
  const result = await query(
    `UPDATE tenant_users SET password_hash = $2 WHERE id = $1 RETURNING ${TENANT_USER_COLUMNS}`,
    [id, String(passwordHash)],
  );
  return mapTenantUserRow(result?.rows?.[0] || null);
}

export async function touchTenantUserLogin(userId) {
  const id = String(userId || "");
  if (!isDatabaseConfigured()) {
    memory.touchTenantUserLogin(id);
    return;
  }
  if (!isUuid(id)) return;
  await query(`UPDATE tenant_users SET last_login_at = now() WHERE id = $1`, [id]);
}

export async function listTenantUsersByTenant(tenantId) {
  const id = String(tenantId || "").trim();
  if (!id) return [];
  if (!isDatabaseConfigured()) {
    return memory.listTenantUsersByTenant(id);
  }
  const result = await query(
    `SELECT ${TENANT_USER_COLUMNS} FROM tenant_users WHERE tenant_id = $1 ORDER BY created_at ASC`,
    [id],
  );
  return (result?.rows || []).map(mapTenantUserRow);
}

// ---- Notifications (client portal) -----------------------------------------
// Portal notifications (migration v6): hot-lead alerts, handoff notices and
// system messages, tenant-scoped and read-tracked. The mapped row omits
// tenantId — the portal API contract pins the row keys the UI consumes.

const NOTIFICATION_COLUMNS = `id, type, title, body, lead_id, channel, read_at, created_at`;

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

/**
 * Create one portal notification for a tenant.
 *
 * @param {object} input
 * @param {string} input.tenantId
 * @param {string} input.type - hot_lead | handoff | knowledge_gap | system
 * @param {string} input.title
 * @param {string} [input.body]
 * @param {string} [input.leadId]
 * @param {string} [input.channel]
 * @returns {Promise<object|null>}
 */
export async function createNotification({ tenantId, type, title, body, leadId, channel } = {}) {
  if (!isDatabaseConfigured()) {
    return memory.createNotification({ tenantId, type, title, body, leadId, channel });
  }
  const result = await query(
    `INSERT INTO notifications (tenant_id, type, title, body, lead_id, channel)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING ${NOTIFICATION_COLUMNS}`,
    [
      resolveTenantId(tenantId),
      String(type || "system"),
      String(title ?? ""),
      body === undefined || body === null ? null : String(body),
      leadId || null,
      String(channel || "portal"),
    ],
  );
  return mapNotificationRow(result?.rows?.[0]);
}

/**
 * List a tenant's notifications, newest first.
 *
 * @param {string} tenantId
 * @param {{unreadOnly?: boolean, limit?: number, offset?: number}} [options]
 * @returns {Promise<object[]>}
 */
export async function listNotifications(tenantId, { unreadOnly = false, limit = 20, offset = 0 } = {}) {
  if (!isDatabaseConfigured()) {
    return memory.listNotifications(tenantId, { unreadOnly, limit, offset });
  }
  // The WHERE conditions stay separate from ORDER/LIMIT: values never enter
  // the conditions array and ORDER BY is never AND-joined into the WHERE.
  const conditions = [`tenant_id = $1`];
  const params = [resolveTenantId(tenantId)];
  if (unreadOnly) {
    conditions.push(`read_at IS NULL`);
  }
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  const result = await query(
    `SELECT ${NOTIFICATION_COLUMNS} FROM notifications
     WHERE ${conditions.join(" AND ")}
     ORDER BY created_at DESC
     LIMIT $2 OFFSET $3`,
    [...params, safeLimit, safeOffset],
  );
  return (result?.rows || []).map(mapNotificationRow);
}

/**
 * Mark one of a tenant's notifications read. Idempotent: an already-read row
 * keeps its original read time and is still returned. Another tenant's id —
 * or a missing one — answers null (the route turns that into a 404).
 *
 * @param {string} tenantId
 * @param {string} notificationId
 * @returns {Promise<object|null>}
 */
export async function markNotificationRead(tenantId, notificationId) {
  if (!isDatabaseConfigured()) {
    return memory.markNotificationRead(tenantId, notificationId);
  }
  const id = String(notificationId ?? "").trim();
  // A malformed id is "not found", not a driver type error.
  if (!id || !isUuid(id)) return null;
  const result = await query(
    `UPDATE notifications SET read_at = COALESCE(read_at, now())
     WHERE id = $1 AND tenant_id = $2
     RETURNING ${NOTIFICATION_COLUMNS}`,
    [id, resolveTenantId(tenantId)],
  );
  return mapNotificationRow(result?.rows?.[0] || null);
}

/**
 * Count a tenant's unread notifications.
 *
 * @param {string} tenantId
 * @returns {Promise<number>}
 */
export async function countUnreadNotifications(tenantId) {
  if (!isDatabaseConfigured()) {
    return memory.countUnreadNotifications(tenantId);
  }
  const result = await query(
    `SELECT COUNT(*)::int AS count FROM notifications
     WHERE tenant_id = $1 AND read_at IS NULL`,
    [resolveTenantId(tenantId)],
  );
  return Number(result?.rows?.[0]?.count || 0);
}

// ---- LLM events + knowledge gaps (AI model layer) ---------------------------
// PostgreSQL mirrors of lib/memory-store.js for the migration v7 tables.
// `llm_events` is a deliberately tenant-optional audit log (no foreign keys);
// `knowledge_gaps` is tenant-scoped and a foreign gap id answers null, never
// a distinguishable error. Every function switches on isDatabaseConfigured()
// exactly like the notifications section above.

const LLM_EVENT_COLUMNS = `id, tenant_id, provider_id, provider_name, model, event_type, detail, created_at`;

const KNOWLEDGE_GAP_COLUMNS = `
  id, tenant_id, question, answer, status, channel, lead_id, conversation_id,
  answered_by, closed_at, created_at
`;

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

/**
 * Append one row to the `llm_events` audit log.
 *
 * @param {object} input
 * @param {string} [input.tenantId] - null for provider-level events; an
 *   empty string normalizes to null (one canonical "no tenant" value)
 * @param {string} [input.providerId]
 * @param {string} [input.providerName]
 * @param {string} [input.model]
 * @param {string} input.eventType - required
 * @param {*} [input.detail] - stringified and truncated to 500 chars here
 * @returns {Promise<object>} mapped event
 */
export async function insertLLMEvent({
  tenantId = null,
  providerId = null,
  providerName = null,
  model = null,
  eventType,
  detail = null,
} = {}) {
  if (!isDatabaseConfigured()) {
    return memory.insertLLMEvent({ tenantId, providerId, providerName, model, eventType, detail });
  }
  const type = String(eventType ?? "").trim();
  if (!type) throw new Error("EVENT_TYPE_REQUIRED");
  const result = await query(
    `INSERT INTO llm_events (tenant_id, provider_id, provider_name, model, event_type, detail)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING ${LLM_EVENT_COLUMNS}`,
    [
      // Canonical "no tenant": "" normalizes to NULL (Task 2 contract).
      tenantId ? String(tenantId) : null,
      providerId ?? null,
      providerName ? String(providerName) : null,
      model ? String(model) : null,
      type,
      normalizeEventDetail(detail),
    ],
  );
  return mapLLMEventRow(result?.rows?.[0]);
}

/**
 * List `llm_events` rows, newest first. Every filter is optional; `eventType`
 * is an exact match and `from`/`to` bound `created_at` inclusively.
 * `tenantId` semantics: `undefined`/`null` skip the tenant filter (all
 * events); `""` selects the global bucket — rows whose `tenant_id` is NULL
 * or `''` (the canonical no-tenant representation `insertLLMEvent` stores,
 * plus legacy `''` rows); any other string is an exact match. `limit` is
 * clamped to 1..500 (Task 6's usage consumer needs the full 500).
 *
 * @param {{tenantId?: string, eventType?: string, from?: string, to?: string, limit?: number}} [filters]
 * @returns {Promise<object[]>}
 */
export async function listLLMEvents({ tenantId, eventType, from, to, limit = 50 } = {}) {
  if (!isDatabaseConfigured()) {
    return memory.listLLMEvents({ tenantId, eventType, from, to, limit });
  }
  // The WHERE conditions stay separate from ORDER/LIMIT: values never enter
  // the conditions array and ORDER BY is never AND-joined into the WHERE.
  const conditions = [];
  const params = [];
  let index = 0;
  if (tenantId === "") {
    // Global bucket: the canonical no-tenant representation (NULL, written
    // by insertLLMEvent) plus legacy '' rows. Constant SQL — no param.
    conditions.push(`(tenant_id IS NULL OR tenant_id = '')`);
  } else if (tenantId !== undefined && tenantId !== null) {
    params.push(String(tenantId));
    conditions.push(`tenant_id = $${++index}`);
  }
  if (eventType) {
    params.push(String(eventType));
    conditions.push(`event_type = $${++index}`);
  }
  if (from) {
    params.push(from);
    conditions.push(`created_at >= $${++index}::timestamptz`);
  }
  if (to) {
    params.push(to);
    conditions.push(`created_at <= $${++index}::timestamptz`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 500);
  const result = await query(
    `SELECT ${LLM_EVENT_COLUMNS} FROM llm_events ${where}
     ORDER BY created_at DESC
     LIMIT $${++index}`,
    [...params, safeLimit],
  );
  return (result?.rows || []).map(mapLLMEventRow);
}

/**
 * Record one unanswered question as an open knowledge gap for a tenant.
 *
 * @param {object} input
 * @param {string} input.tenantId
 * @param {string} input.question
 * @param {string} [input.channel] - defaults to "web"
 * @param {string} [input.leadId]
 * @param {string} [input.conversationId]
 * @returns {Promise<object>} mapped gap
 */
export async function createKnowledgeGap({
  tenantId,
  question,
  channel = "web",
  leadId = null,
  conversationId = null,
} = {}) {
  if (!isDatabaseConfigured()) {
    return memory.createKnowledgeGap({ tenantId, question, channel, leadId, conversationId });
  }
  const tenant = String(tenantId ?? "").trim();
  if (!tenant) throw new Error("TENANT_REQUIRED");
  const text = String(question ?? "").trim();
  if (!text) throw new Error("QUESTION_REQUIRED");
  const result = await query(
    `INSERT INTO knowledge_gaps (tenant_id, question, channel, lead_id, conversation_id)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING ${KNOWLEDGE_GAP_COLUMNS}`,
    [
      resolveTenantId(tenant),
      text,
      String(channel || "web"),
      leadId || null,
      conversationId || null,
    ],
  );
  return mapKnowledgeGapRow(result?.rows?.[0]);
}

/**
 * Load one gap by id within its own tenant. A missing id — or another
 * tenant's id — answers null (the route turns that into a 404); the two are
 * never distinguishable.
 *
 * @param {string} tenantId
 * @param {string} gapId
 * @returns {Promise<object|null>}
 */
export async function getKnowledgeGap(tenantId, gapId) {
  if (!isDatabaseConfigured()) {
    return memory.getKnowledgeGap(tenantId, gapId);
  }
  const id = String(gapId ?? "").trim();
  // A malformed id is "not found", not a driver type error.
  if (!id || !isUuid(id)) return null;
  const result = await query(
    `SELECT ${KNOWLEDGE_GAP_COLUMNS} FROM knowledge_gaps
     WHERE id = $1 AND tenant_id = $2`,
    [id, resolveTenantId(tenantId)],
  );
  return mapKnowledgeGapRow(result?.rows?.[0] || null);
}

/**
 * Close a gap with its answer. Idempotent re-close: the answer and answered_by
 * are replaced while `closed_at = COALESCE(closed_at, now())` keeps the first
 * close time. Another tenant's gap id — or a missing one — answers null.
 *
 * @param {object} input
 * @param {string} input.tenantId
 * @param {string} input.gapId
 * @param {string} [input.answer]
 * @param {string} [input.answeredBy]
 * @returns {Promise<object|null>}
 */
export async function closeKnowledgeGap({ tenantId, gapId, answer, answeredBy = null } = {}) {
  if (!isDatabaseConfigured()) {
    return memory.closeKnowledgeGap({ tenantId, gapId, answer, answeredBy });
  }
  const id = String(gapId ?? "").trim();
  // A malformed id is "not found", not a driver type error.
  if (!id || !isUuid(id)) return null;
  const result = await query(
    `UPDATE knowledge_gaps
     SET answer = $2, status = 'closed', answered_by = $3,
         closed_at = COALESCE(closed_at, now())
     WHERE id = $1 AND tenant_id = $4
     RETURNING ${KNOWLEDGE_GAP_COLUMNS}`,
    [
      id,
      answer === undefined || answer === null ? null : String(answer),
      answeredBy || null,
      resolveTenantId(tenantId),
    ],
  );
  return mapKnowledgeGapRow(result?.rows?.[0] || null);
}

/**
 * List knowledge gaps, newest first. `tenantId` is optional — omitting it is
 * the admin cross-tenant listing. `status` matches `open|closed` exactly;
 * `from`/`to` bound `created_at` inclusively; `limit` is clamped to 1..500.
 *
 * @param {{tenantId?: string, status?: string, from?: string, to?: string, limit?: number, offset?: number}} [filters]
 * @returns {Promise<object[]>}
 */
export async function listKnowledgeGaps({ tenantId, status, from, to, limit = 100, offset = 0 } = {}) {
  if (!isDatabaseConfigured()) {
    return memory.listKnowledgeGaps({ tenantId, status, from, to, limit, offset });
  }
  const conditions = [];
  const params = [];
  let index = 0;
  if (tenantId) {
    params.push(resolveTenantId(tenantId));
    conditions.push(`tenant_id = $${++index}`);
  }
  if (status) {
    params.push(String(status));
    conditions.push(`status = $${++index}`);
  }
  if (from) {
    params.push(from);
    conditions.push(`created_at >= $${++index}::timestamptz`);
  }
  if (to) {
    params.push(to);
    conditions.push(`created_at <= $${++index}::timestamptz`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  const result = await query(
    `SELECT ${KNOWLEDGE_GAP_COLUMNS} FROM knowledge_gaps ${where}
     ORDER BY created_at DESC
     LIMIT $${++index} OFFSET $${++index}`,
    [...params, safeLimit, safeOffset],
  );
  return (result?.rows || []).map(mapKnowledgeGapRow);
}

/**
 * Dashboard summary for knowledge gaps. `opened` counts rows created in
 * [from, to], `closed` counts rows whose `closed_at` falls in the range,
 * `open` counts currently-open rows (all time), and `avgTimeToAnswerMs` is
 * the mean close-minus-create duration over rows closed in range, rounded —
 * 0 when none. `tenantId` is optional: when given it scopes the summary to
 * that tenant; when omitted the summary is computed across ALL tenants (the
 * admin no-tenantId view — Task 10 controller ruling, mirroring
 * listKnowledgeGaps' optional-tenant listing).
 *
 * @param {{tenantId?: string, from?: string, to?: string}} [range]
 * @returns {Promise<{opened: number, closed: number, open: number, avgTimeToAnswerMs: number}>}
 */
export async function summarizeKnowledgeGaps({ tenantId, from, to } = {}) {
  if (!isDatabaseConfigured()) {
    return memory.summarizeKnowledgeGaps({ tenantId, from, to });
  }
  // One aggregate: each metric carries its own range predicate (opened reads
  // created_at, closed/avg read closed_at) via FILTER clauses, so a gap
  // opened before the window but closed inside it still counts. A NULL bound
  // is unbounded, mirroring the memory store's range check. The tenant
  // clause drops entirely when tenantId is omitted (cross-tenant summary).
  const conditions = [];
  const params = [];
  let index = 0;
  if (tenantId) {
    params.push(resolveTenantId(tenantId));
    conditions.push(`tenant_id = $${++index}`);
  }
  params.push(from || null);
  const fromParam = `$${++index}`;
  params.push(to || null);
  const toParam = `$${++index}`;
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const result = await query(
    `SELECT
       COUNT(*) FILTER (
         WHERE (${fromParam}::timestamptz IS NULL OR created_at >= ${fromParam}::timestamptz)
           AND (${toParam}::timestamptz IS NULL OR created_at <= ${toParam}::timestamptz)
       )::int AS opened,
       COUNT(*) FILTER (
         WHERE closed_at IS NOT NULL
           AND (${fromParam}::timestamptz IS NULL OR closed_at >= ${fromParam}::timestamptz)
           AND (${toParam}::timestamptz IS NULL OR closed_at <= ${toParam}::timestamptz)
       )::int AS closed,
       COUNT(*) FILTER (WHERE status = 'open')::int AS open,
       AVG(EXTRACT(EPOCH FROM (closed_at - created_at)) * 1000) FILTER (
         WHERE closed_at IS NOT NULL
           AND (${fromParam}::timestamptz IS NULL OR closed_at >= ${fromParam}::timestamptz)
           AND (${toParam}::timestamptz IS NULL OR closed_at <= ${toParam}::timestamptz)
       )::float AS avg_ms
     FROM knowledge_gaps ${where}`,
    params,
  );
  const row = result?.rows?.[0] || {};
  const avgMs = row.avg_ms === null || row.avg_ms === undefined ? 0 : Number(row.avg_ms);
  return {
    opened: Number(row.opened || 0),
    closed: Number(row.closed || 0),
    open: Number(row.open || 0),
    avgTimeToAnswerMs: Number.isFinite(avgMs) ? Math.round(avgMs) : 0,
  };
}
