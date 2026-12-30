// Maps database rows (snake_case) to the PascalCase shape the admin UI, CSV
// export, and analytics helpers already consume.

export function budgetToColumns(budget) {
  if (!budget || typeof budget !== "object") {
    return { min: null, max: null };
  }
  if (budget.ready === false || budget.skipped) {
    return { min: null, max: null };
  }
  // Explicit null bounds are preserved: a bound-only budget
  // ("مش أكتر من 2 مليون" → { min: null, max: 2000000 }) must not collapse
  // into min=max=amount. Amounts without min/max keys (legacy/point budgets)
  // still fall back to amount for both bounds.
  const min = budget.min !== undefined ? budget.min : (budget.amount ?? null);
  const max = budget.max !== undefined ? budget.max : (budget.amount ?? null);
  return {
    min: min === null || min === undefined ? null : Number(min),
    max: max === null || max === undefined ? null : Number(max),
  };
}

export function formatBudgetColumns(row) {
  const min = row?.budget_min;
  const max = row?.budget_max;
  if (min === null && max === null) return "";
  if (min !== null && min !== undefined && max !== null && max !== undefined) {
    return Number(min) === Number(max) ? String(min) : `${min}-${max}`;
  }
  return String(min ?? max);
}

function toIso(value) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : value;
}

export function mapLeadRow(row) {
  if (!row) return null;
  const created = toIso(row.created_at);
  // NOTE: tenant_id handling differs between stores:
  // - In-memory: resolveTenantId() backfills DEFAULT_TENANT_ID for leads created
  //   without an explicit tenantId (legacy leads always have a string tenantId).
  // - PostgreSQL: tenant_id column is nullable; legacy leads (pre-tenant-scoping)
  //   have NULL tenant_id. Callers must handle null tenantId for legacy rows.
  // Scoped queries (tenantId filter) exclude null-tenant rows in both stores.
  const tenantId = row.tenant_id ?? null;
  return {
    id: row.id,
    // Legacy admin endpoints address leads by rowNumber; keep it as an alias.
    rowNumber: row.id,
    tenantId,
    Timestamp: created,
    Name: row.name,
    PropertyType: row.property_type,
    Purpose: row.purpose,
    Budget: formatBudgetColumns(row),
    BudgetMin: row.budget_min === null || row.budget_min === undefined ? null : Number(row.budget_min),
    BudgetMax: row.budget_max === null || row.budget_max === undefined ? null : Number(row.budget_max),
    BudgetCurrency: row.budget_currency,
    Location: row.location,
    Phone: row.phone,
    Score: row.score === null || row.score === undefined ? 0 : Number(row.score),
    Classification: row.classification,
    Status: row.status,
    Source: row.source,
    UtmSource: row.utm_source,
    UtmCampaign: row.utm_campaign,
    Transcript: row.transcript,
    Summary: row.summary,
    Notes: row.notes,
    Attributes: row.attributes && typeof row.attributes === "object" ? row.attributes : {},
    ContactedAt: toIso(row.contacted_at),
    StatusChangedAt: toIso(row.status_changed_at),
    contactedAt: toIso(row.contacted_at),
    statusChangedAt: toIso(row.status_changed_at),
    HandoffStatus: row.handoff_status ?? null,
    HandoffSentAt: toIso(row.handoff_sent_at),
    HandoffError: row.handoff_error ?? null,
    HandoffMethod: row.handoff_method ?? null,
    handoffStatus: row.handoff_status ?? null,
    handoffSentAt: toIso(row.handoff_sent_at),
    handoffError: row.handoff_error ?? null,
    handoffMethod: row.handoff_method ?? null,
    createdAt: created,
    updatedAt: toIso(row.updated_at),
  };
}

export function mapTenantRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    config: row.config && typeof row.config === "object" ? row.config : {},
    status: row.status,
    subscription: row.subscription,
    templateId: row.templateId ?? row.template_id ?? null,
    industry: row.industry ?? null,
    attributes: row.attributes ?? null,
    allowedOrigins: Array.isArray(row.allowedOrigins)
      ? row.allowedOrigins
      : Array.isArray(row.allowed_origins)
        ? row.allowed_origins
        : [],
    handoffEnabled: row.handoffEnabled ?? row.handoff_enabled ?? false,
    handoffMethod: row.handoffMethod ?? row.handoff_method ?? "email",
    handoffEmail: row.handoffEmail ?? row.handoff_email ?? "",
    handoffWebhookUrl: row.handoffWebhookUrl ?? row.handoff_webhook_url ?? "",
    handoffOnStatus: row.handoffOnStatus ?? row.handoff_on_status ?? "Hot",
    followupEnabled: row.followupEnabled ?? row.followup_enabled ?? false,
    followupSequence: row.followupSequence ?? row.followup_sequence ?? [],
    followupQuietHours: row.followupQuietHours ?? row.followup_quiet_hours ?? null,
    followupMaxTouches: row.followupMaxTouches ?? row.followup_max_touches ?? 5,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

export function mapConversationRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    leadId: row.lead_id,
    tenantId: row.tenant_id,
    role: row.role,
    message: row.message,
    channel: row.channel || "web",
    externalUserId: row.external_user_id ?? null,
    externalMessageId: row.external_message_id ?? null,
    state: row.state && typeof row.state === "object" ? row.state : {},
    createdAt: toIso(row.created_at),
  };
}

export function mapChannelConfigRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    channel: row.channel,
    config: row.config && typeof row.config === "object" ? row.config : {},
    enabled: Boolean(row.enabled),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

export function mapChannelSessionRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    channel: row.channel,
    externalUserId: row.external_user_id,
    leadId: row.lead_id ?? null,
    state: row.state && typeof row.state === "object" ? row.state : {},
    optedOut: Boolean(row.opted_out),
    // Human takeover (design §9.2): who paused the bot on this session and when.
    botPaused: Boolean(row.bot_paused),
    pausedBy: row.paused_by ?? null,
    pausedAt: toIso(row.paused_at),
    lastInboundAt: toIso(row.last_inbound_at),
    lastOutboundAt: toIso(row.last_outbound_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

export function mapKnowledgeFileRow(row) {
  if (!row) return null;
  const metadata = row.metadata && typeof row.metadata === "object" ? { ...row.metadata } : {};
  if (row.last_synced_at && !metadata.lastSyncedAt) metadata.lastSyncedAt = toIso(row.last_synced_at);
  if (row.content_hash && !metadata.contentHash) metadata.contentHash = row.content_hash;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    name: row.name,
    originalName: row.original_name,
    fileType: row.file_type,
    mimeType: row.mime_type || null,
    sizeBytes: Number(row.size_bytes ?? 0),
    rowCount: Number(row.row_count ?? 0),
    errorCount: Number(row.error_count ?? 0),
    columns: Array.isArray(row.columns) ? row.columns : [],
    mapping: row.mapping && typeof row.mapping === "object" ? row.mapping : {},
    metadata,
    errors: Array.isArray(row.errors) ? row.errors : [],
    checksum: row.checksum || null,
    status: row.status || "ready",
    chunksCount: Number(row.chunks_count ?? 0),
    embeddingModel: row.embedding_model || null,
    embeddingDimension: row.embedding_dimension ? Number(row.embedding_dimension) : null,
    vectorIndexedAt: toIso(row.vector_indexed_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

export function mapKnowledgeRowRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    fileId: row.file_id,
    rowIndex: Number(row.row_index ?? 0),
    data: row.data && typeof row.data === "object" ? row.data : {},
    searchText: row.search_text || "",
    createdAt: toIso(row.created_at),
  };
}

export function mapKnowledgeChunkRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    fileId: row.file_id,
    chunkIndex: Number(row.chunk_index ?? 0),
    content: row.content || "",
    // embedding is not included in the public mapper (too large)
    tokens: Number(row.tokens ?? 0),
    createdAt: toIso(row.created_at),
  };
}

export function mapFollowupJobRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    leadId: row.lead_id,
    tenantId: row.tenant_id,
    touchIndex: Number(row.touch_index ?? 0),
    delayHours: Number(row.delay_hours ?? 0),
    channel: row.channel || "email",
    messageAr: row.message_ar || "",
    messageEn: row.message_en || "",
    status: row.status || "pending",
    attempts: Number(row.attempts ?? 0),
    scheduledAt: toIso(row.scheduled_at),
    sentAt: toIso(row.sent_at),
    lastError: row.last_error ?? null,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

// Client-portal tenant user (migration v5 `tenant_users`).
// NOTE: `passwordHash` is internal credential material — API responses must
// select fields explicitly (e.g. { id, email, status, createdAt }) and never
// serialize the user object as-is.
export function mapTenantUserRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    email: row.email,
    role: row.role || "owner",
    status: row.status || "active",
    createdAt: toIso(row.created_at),
    lastLoginAt: toIso(row.last_login_at),
    passwordHash: row.password_hash,
  };
}
