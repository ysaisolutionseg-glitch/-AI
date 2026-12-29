// Versioned database migrations.
//
// Migrations are applied by an explicit deploy step (`npm run migrate`), never
// from the request path. Each version is applied inside a transaction while a
// postgres advisory lock is held, so concurrent deploys cannot race and a
// failed version leaves the recorded schema version untouched.

import { getClient, isDatabaseConfigured, query } from "./database.js";

const BASE_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS tenants (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    slug          TEXT NOT NULL UNIQUE,
    config        JSONB NOT NULL DEFAULT '{}'::jsonb,
    status        TEXT NOT NULL DEFAULT 'active',
    subscription  TEXT NOT NULL DEFAULT 'trial',
    template_id   TEXT NOT NULL DEFAULT 'realestate',
    industry      TEXT NOT NULL DEFAULT 'real-estate',
    attributes    JSONB NOT NULL DEFAULT '{}'::jsonb,
    allowed_origins JSONB NOT NULL DEFAULT '[]'::jsonb,
    handoff_enabled BOOLEAN NOT NULL DEFAULT false,
    handoff_method TEXT NOT NULL DEFAULT 'email',
    handoff_email TEXT,
    handoff_webhook_url TEXT,
    handoff_on_status TEXT NOT NULL DEFAULT 'Hot',
    followup_enabled BOOLEAN NOT NULL DEFAULT false,
    followup_sequence JSONB NOT NULL DEFAULT '[]'::jsonb,
    followup_quiet_hours JSONB NOT NULL DEFAULT '{"start":"22:00","end":"08:00","timezone":"Africa/Cairo"}'::jsonb,
    followup_max_touches INTEGER NOT NULL DEFAULT 5,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS template_id TEXT NOT NULL DEFAULT 'realestate'`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS industry TEXT NOT NULL DEFAULT 'real-estate'`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS attributes JSONB NOT NULL DEFAULT '{}'::jsonb`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS allowed_origins JSONB NOT NULL DEFAULT '[]'::jsonb`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS handoff_enabled BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS handoff_method TEXT NOT NULL DEFAULT 'email'`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS handoff_email TEXT`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS handoff_webhook_url TEXT`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS handoff_on_status TEXT NOT NULL DEFAULT 'Hot'`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS followup_enabled BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS followup_sequence JSONB NOT NULL DEFAULT '[]'::jsonb`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS followup_quiet_hours JSONB NOT NULL DEFAULT '{"start":"22:00","end":"08:00","timezone":"Africa/Cairo"}'::jsonb`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS followup_max_touches INTEGER NOT NULL DEFAULT 5`,
  `CREATE TABLE IF NOT EXISTS leads (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name              TEXT NOT NULL,
    property_type     TEXT,
    purpose           TEXT,
    budget_min        NUMERIC,
    budget_max        NUMERIC,
    budget_currency   TEXT DEFAULT 'EGP',
    location          TEXT,
    phone             TEXT NOT NULL,
    score             INTEGER DEFAULT 0,
    classification    TEXT DEFAULT 'Unqualified',
    status            TEXT DEFAULT 'new',
    source            TEXT DEFAULT 'chat',
    utm_source        TEXT,
    utm_campaign      TEXT,
    transcript        JSONB,
    summary           TEXT,
    notes             TEXT,
    attributes        JSONB NOT NULL DEFAULT '{}'::jsonb,
    contacted_at      TIMESTAMPTZ,
    status_changed_at TIMESTAMPTZ,
    handoff_status    TEXT,
    handoff_sent_at   TIMESTAMPTZ,
    handoff_error     TEXT,
    handoff_method    TEXT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `ALTER TABLE leads ADD COLUMN IF NOT EXISTS attributes JSONB NOT NULL DEFAULT '{}'::jsonb`,
  `ALTER TABLE leads ADD COLUMN IF NOT EXISTS contacted_at TIMESTAMPTZ`,
  `ALTER TABLE leads ADD COLUMN IF NOT EXISTS status_changed_at TIMESTAMPTZ`,
  `ALTER TABLE leads ADD COLUMN IF NOT EXISTS handoff_status TEXT`,
  `ALTER TABLE leads ADD COLUMN IF NOT EXISTS handoff_sent_at TIMESTAMPTZ`,
  `ALTER TABLE leads ADD COLUMN IF NOT EXISTS handoff_error TEXT`,
  `ALTER TABLE leads ADD COLUMN IF NOT EXISTS handoff_method TEXT`,
  `ALTER TABLE leads ALTER COLUMN status SET DEFAULT 'new'`,
  `CREATE TABLE IF NOT EXISTS conversations (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    lead_id     UUID REFERENCES leads(id) ON DELETE CASCADE,
    tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    role        TEXT NOT NULL,
    message     TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `ALTER TABLE conversations ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT 'web'`,
  `ALTER TABLE conversations ADD COLUMN IF NOT EXISTS external_user_id TEXT`,
  `ALTER TABLE conversations ADD COLUMN IF NOT EXISTS external_message_id TEXT`,
  `ALTER TABLE conversations ADD COLUMN IF NOT EXISTS state JSONB NOT NULL DEFAULT '{}'::jsonb`,
  `CREATE TABLE IF NOT EXISTS channel_configs (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    channel     TEXT NOT NULL,
    config      JSONB NOT NULL DEFAULT '{}'::jsonb,
    enabled     BOOLEAN NOT NULL DEFAULT true,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, channel)
  )`,
  `CREATE TABLE IF NOT EXISTS channel_sessions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    channel         TEXT NOT NULL,
    external_user_id TEXT NOT NULL,
    lead_id         UUID REFERENCES leads(id) ON DELETE SET NULL,
    state           JSONB NOT NULL DEFAULT '{}'::jsonb,
    opted_out       BOOLEAN NOT NULL DEFAULT false,
    last_inbound_at TIMESTAMPTZ,
    last_outbound_at TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, channel, external_user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS followup_jobs (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    lead_id       UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    touch_index   INTEGER NOT NULL,
    delay_hours   NUMERIC NOT NULL DEFAULT 0,
    channel       TEXT NOT NULL DEFAULT 'email',
    message_ar    TEXT NOT NULL,
    message_en    TEXT,
    status        TEXT NOT NULL DEFAULT 'pending',
    attempts      INTEGER NOT NULL DEFAULT 0,
    scheduled_at  TIMESTAMPTZ NOT NULL,
    sent_at       TIMESTAMPTZ,
    last_error    TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (lead_id, touch_index)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_leads_tenant_id ON leads (tenant_id)`,
  `CREATE INDEX IF NOT EXISTS idx_leads_created_at ON leads (created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_leads_classification ON leads (classification)`,
  `CREATE INDEX IF NOT EXISTS idx_leads_status ON leads (status)`,
  `CREATE INDEX IF NOT EXISTS idx_leads_status_created ON leads (status, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_leads_phone ON leads (phone)`,
  `CREATE INDEX IF NOT EXISTS idx_leads_location ON leads (location)`,
  `CREATE INDEX IF NOT EXISTS idx_conversations_lead_id ON conversations (lead_id)`,
  `CREATE INDEX IF NOT EXISTS idx_conversations_tenant_id ON conversations (tenant_id)`,
  `CREATE INDEX IF NOT EXISTS idx_conversations_created_at ON conversations (created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_conversations_channel_user ON conversations (tenant_id, channel, external_user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_channel_configs_tenant ON channel_configs (tenant_id)`,
  `CREATE INDEX IF NOT EXISTS idx_channel_sessions_user ON channel_sessions (tenant_id, channel, external_user_id)`,
  `CREATE EXTENSION IF NOT EXISTS pg_trgm`,
  `CREATE TABLE IF NOT EXISTS knowledge_files (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name          TEXT NOT NULL,
    original_name TEXT NOT NULL,
    file_type     TEXT NOT NULL,
    mime_type     TEXT,
    size_bytes    BIGINT NOT NULL DEFAULT 0,
    row_count     INTEGER NOT NULL DEFAULT 0,
    error_count   INTEGER NOT NULL DEFAULT 0,
    columns       JSONB NOT NULL DEFAULT '[]'::jsonb,
    mapping       JSONB NOT NULL DEFAULT '{}'::jsonb,
    metadata      JSONB NOT NULL DEFAULT '{}'::jsonb,
    errors        JSONB NOT NULL DEFAULT '[]'::jsonb,
    checksum      TEXT,
    status        TEXT NOT NULL DEFAULT 'ready',
    file_data     BYTEA,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, checksum)
  )`,
  `CREATE TABLE IF NOT EXISTS knowledge_rows (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    file_id     UUID NOT NULL REFERENCES knowledge_files(id) ON DELETE CASCADE,
    row_index   INTEGER NOT NULL,
    data        JSONB NOT NULL DEFAULT '{}'::jsonb,
    search_text TEXT NOT NULL DEFAULT '',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (file_id, row_index)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_knowledge_files_tenant ON knowledge_files (tenant_id)`,
  `CREATE INDEX IF NOT EXISTS idx_knowledge_files_checksum ON knowledge_files (tenant_id, checksum)`,
  `CREATE INDEX IF NOT EXISTS idx_knowledge_rows_tenant_file ON knowledge_rows (tenant_id, file_id)`,
  `CREATE INDEX IF NOT EXISTS idx_knowledge_rows_search ON knowledge_rows USING GIN (search_text gin_trgm_ops)`,
  // pgvector extension for PDF embeddings
  `CREATE EXTENSION IF NOT EXISTS vector`,
  `CREATE TABLE IF NOT EXISTS knowledge_chunks (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    file_id             UUID NOT NULL REFERENCES knowledge_files(id) ON DELETE CASCADE,
    chunk_index         INTEGER NOT NULL,
    content             TEXT NOT NULL,
    embedding           vector(1536),
    tokens              INTEGER NOT NULL DEFAULT 0,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, file_id, chunk_index)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_tenant_file ON knowledge_chunks (tenant_id, file_id)`,
  // HNSW index with CONCURRENTLY-like safety via DO block
  `DO $$ BEGIN
    CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_embedding ON knowledge_chunks USING hnsw (embedding vector_cosine_ops);
  EXCEPTION WHEN duplicate_table THEN
    -- Index already exists, ignore
  END $$`,
  `CREATE INDEX IF NOT EXISTS idx_followup_jobs_due ON followup_jobs (status, scheduled_at)`,
  `CREATE INDEX IF NOT EXISTS idx_followup_jobs_lead ON followup_jobs (lead_id)`,
  `CREATE INDEX IF NOT EXISTS idx_followup_jobs_tenant ON followup_jobs (tenant_id)`,
  `CREATE TABLE IF NOT EXISTS llm_usage (
    tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    date        DATE NOT NULL,
    tokens      BIGINT NOT NULL DEFAULT 0,
    messages    INTEGER NOT NULL DEFAULT 0,
    cost        NUMERIC(10, 4) NOT NULL DEFAULT 0,
    by_provider JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, date)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_llm_usage_tenant ON llm_usage (tenant_id)`,
  `CREATE INDEX IF NOT EXISTS idx_llm_usage_date ON llm_usage (date)`,
  // AI Provider Registry
  `CREATE TABLE IF NOT EXISTS ai_providers (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           TEXT NOT NULL DEFAULT '',
    name                TEXT NOT NULL,
    base_url            TEXT NOT NULL,
    model               TEXT NOT NULL DEFAULT '',
    api_key_encrypted   TEXT NOT NULL,
    enabled             BOOLEAN NOT NULL DEFAULT true,
    priority            INTEGER NOT NULL DEFAULT 100,
    rate_limit_rpm      INTEGER NOT NULL DEFAULT 60,
    rate_limit_tpm      INTEGER NOT NULL DEFAULT 100000,
    monthly_budget_usd  NUMERIC(10, 2) NOT NULL DEFAULT 0,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, name)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ai_providers_tenant ON ai_providers (tenant_id)`,
  `CREATE INDEX IF NOT EXISTS idx_ai_providers_tenant_enabled ON ai_providers (tenant_id, enabled, priority)`,
  // Add model column for existing tables (idempotent)
  `ALTER TABLE ai_providers ADD COLUMN IF NOT EXISTS model TEXT NOT NULL DEFAULT ''`,
  // Add pgvector columns to knowledge_files
  `ALTER TABLE knowledge_files ADD COLUMN IF NOT EXISTS chunks_count INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE knowledge_files ADD COLUMN IF NOT EXISTS embedding_model TEXT`,
  `ALTER TABLE knowledge_files ADD COLUMN IF NOT EXISTS embedding_dimension INTEGER`,
  `ALTER TABLE knowledge_files ADD COLUMN IF NOT EXISTS vector_indexed_at TIMESTAMPTZ`,
  `CREATE OR REPLACE VIEW analytics_daily AS
   SELECT
     tenant_id,
     (created_at AT TIME ZONE 'UTC')::date AS day,
     COUNT(*)::int AS leads,
     COUNT(*) FILTER (WHERE classification = 'Hot')::int AS hot_leads,
     COUNT(*) FILTER (WHERE lower(status) = 'won')::int AS won_leads,
     COUNT(*) FILTER (WHERE lower(status) = 'lost')::int AS lost_leads
   FROM leads
   WHERE lower(status) <> 'deleted'
   GROUP BY tenant_id, (created_at AT TIME ZONE 'UTC')::date`,
  `INSERT INTO tenants (id, name, slug, config, status, subscription)
   VALUES ('demo', 'YS AI Solutions Demo', 'ys-demo',
           '{"primaryColor":"#14b8a6","accentColor":"#f59e0b","greeting":"","logo":"","phone":"","email":"","webhookUrl":"","webhookSecret":"","googleSheetId":""}'::jsonb,
           'active', 'trial')
   ON CONFLICT (id) DO NOTHING`,
  // Industry template fields: which qualification template a tenant uses and
  // which widget origins may embed the bot. Idempotent for existing databases.
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS template_id TEXT NOT NULL DEFAULT 'realestate'`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS industry TEXT NOT NULL DEFAULT 'real-estate'`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS attributes JSONB NOT NULL DEFAULT '{}'::jsonb`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS allowed_origins JSONB NOT NULL DEFAULT '[]'::jsonb`,
  // Brand rollout: tenants still on the legacy navy/gold palette move to the
  // brand palette. Tenants that customised either colour keep their values.
  `UPDATE tenants
   SET config = jsonb_set(
         jsonb_set(config, '{primaryColor}', '"#14b8a6"'),
         '{accentColor}', '"#f59e0b"'
       ),
       updated_at = now()
   WHERE config->>'primaryColor' = '#1a2332'
     AND config->>'accentColor' = '#d4af37'`,
];

// Ordered schema migrations. Version 1 is the original idempotent schema;
// every later version adds to it. Never edit an applied version — append a
// new one instead.
const MIGRATIONS = [
  {
    version: 1,
    statements: BASE_STATEMENTS,
  },
  {
    version: 2,
    statements: [
      // Admin audit log for tracking administrative write operations
      `CREATE TABLE IF NOT EXISTS admin_audit_log (
        id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        actor        TEXT NOT NULL,
        action       TEXT NOT NULL,
        tenant_id    TEXT REFERENCES tenants(id) ON DELETE SET NULL,
        target       TEXT,
        details      JSONB,
        request_id   TEXT NOT NULL,
        ip           TEXT,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_admin_audit_log_created ON admin_audit_log (created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_admin_audit_log_actor ON admin_audit_log (actor)`,
      `CREATE INDEX IF NOT EXISTS idx_admin_audit_log_action ON admin_audit_log (action)`,
      `CREATE INDEX IF NOT EXISTS idx_admin_audit_log_tenant ON admin_audit_log (tenant_id)`,
    ],
  },
  {
    version: 3,
    statements: [
      // Idempotency key for widget lead submissions (design §7.2): one lead
      // per (tenant, Idempotency-Key). The partial index leaves leads without
      // a key untouched, and IF NOT EXISTS keeps the migration idempotent.
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_leads_tenant_idempotency_key
       ON leads (tenant_id, (attributes->>'idempotency_key'))
       WHERE attributes ? 'idempotency_key'`,
    ],
  },
  {
    version: 4,
    statements: [
      // Catalog v1: projects table
      `CREATE TABLE IF NOT EXISTS projects (
        id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        name          TEXT NOT NULL,
        slug          TEXT NOT NULL,
        description   TEXT,
        location      TEXT,
        developer     TEXT,
        status        TEXT NOT NULL DEFAULT 'active',
        created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (tenant_id, slug)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_projects_tenant_id ON projects (tenant_id)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_projects_tenant_slug ON projects (tenant_id, slug)`,
      
      // Catalog v1: units table
      `CREATE TABLE IF NOT EXISTS units (
        id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id           TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        project_id          UUID REFERENCES projects(id) ON DELETE SET NULL,
        external_id         TEXT NOT NULL,
        name                TEXT NOT NULL,
        property_type       TEXT,
        purpose             TEXT,
        area_m2             NUMERIC,
        bedrooms            INTEGER,
        bathrooms           INTEGER,
        finishing           TEXT,
        price               NUMERIC,
        down_payment_pct    NUMERIC,
        installment_years   INTEGER,
        installment_freq    TEXT,
        maturity_payments   JSONB NOT NULL DEFAULT '[]'::jsonb,
        availability        TEXT NOT NULL DEFAULT 'available',
        description         TEXT,
        created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (tenant_id, external_id)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_units_tenant_id ON units (tenant_id)`,
      `CREATE INDEX IF NOT EXISTS idx_units_project_id ON units (project_id)`,
      `CREATE INDEX IF NOT EXISTS idx_units_availability ON units (availability)`,
      `CREATE INDEX IF NOT EXISTS idx_units_price ON units (price)`,
      `CREATE INDEX IF NOT EXISTS idx_units_type_purpose ON units (property_type, purpose)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_units_tenant_external_id ON units (tenant_id, external_id)`,
      `CREATE INDEX IF NOT EXISTS idx_units_search_text ON units USING GIN (to_tsvector('arabic', coalesce(name, '') || ' ' || coalesce(description, '')))`,
      
      // Catalog v1: bot_paused columns on channel_sessions
      `ALTER TABLE channel_sessions ADD COLUMN IF NOT EXISTS bot_paused BOOLEAN DEFAULT false`,
      `ALTER TABLE channel_sessions ADD COLUMN IF NOT EXISTS paused_by TEXT`,
      `ALTER TABLE channel_sessions ADD COLUMN IF NOT EXISTS paused_at TIMESTAMPTZ`,
      
      // Catalog v1: unique partial index on conversations for inbound dedupe
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_conversations_inbound ON conversations (tenant_id, channel, external_message_id) WHERE external_message_id IS NOT NULL`,
      
      // Knowledge files: add last_synced_at and content_hash
      `ALTER TABLE knowledge_files ADD COLUMN IF NOT EXISTS last_synced_at TIMESTAMPTZ`,
      `ALTER TABLE knowledge_files ADD COLUMN IF NOT EXISTS content_hash TEXT`,
    ],
  },
  {
    version: 5,
    statements: [
      // Client portal: per-tenant portal users, separate from platform admin
      // (which stays a single ADMIN_PASSWORD identity in lib/admin.js). Login
      // is by email alone, so the address is globally unique; tenant binding
      // always comes from the user row, never from request input.
      `CREATE TABLE IF NOT EXISTS tenant_users (
        id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        email         TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role          TEXT NOT NULL DEFAULT 'owner',
        status        TEXT NOT NULL DEFAULT 'active',
        created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
        last_login_at TIMESTAMPTZ,
        UNIQUE (email)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_tenant_users_tenant_id ON tenant_users (tenant_id)`,
    ],
  },
  {
    version: 6,
    statements: [
      // Client portal notifications: hot-lead alerts, handoff notices and
      // system messages. Tenant-scoped and read-tracked; the composite index
      // serves the portal's "newest first for one tenant" list query.
      `CREATE TABLE IF NOT EXISTS notifications (
        id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id  TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        type       TEXT NOT NULL CHECK (type IN ('hot_lead','handoff','knowledge_gap','system')),
        title      TEXT NOT NULL,
        body       TEXT,
        lead_id    UUID REFERENCES leads(id) ON DELETE SET NULL,
        channel    TEXT NOT NULL DEFAULT 'portal',
        read_at    TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_notifications_tenant_created ON notifications (tenant_id, created_at DESC)`,
    ],
  },
  {
    version: 7,
    statements: [
      // AI model layer: provider health/purpose/preset columns for the
      // multi-model pool (health checks, failover cooldowns, preset map and
      // per-role routing). All columns are idempotent additions with defaults
      // that keep existing provider rows healthy and chat-capable.
      `ALTER TABLE ai_providers ADD COLUMN IF NOT EXISTS preset TEXT NOT NULL DEFAULT 'custom'`,
      `ALTER TABLE ai_providers ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT 'chat-fast'`,
      `ALTER TABLE ai_providers ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'healthy'`,
      `ALTER TABLE ai_providers ADD COLUMN IF NOT EXISTS last_error TEXT`,
      `ALTER TABLE ai_providers ADD COLUMN IF NOT EXISTS consecutive_failures INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE ai_providers ADD COLUMN IF NOT EXISTS last_checked_at TIMESTAMPTZ`,
      `ALTER TABLE ai_providers ADD COLUMN IF NOT EXISTS cooldown_until TIMESTAMPTZ`,
      // One-time URL normalization: base_url values are stored without a
      // trailing /v1 (all call sites append the versioned prefix themselves).
      // Strips /v1, /v1/ and //v1 suffixes from rows stored before the
      // convention; Google's /v1beta/openai prefix is normalized on
      // read/create/update in lib/ai/presets.js instead of here.
      `UPDATE ai_providers SET base_url = regexp_replace(base_url, '/+v1/*$', '') WHERE base_url ~ '/+v1/*$'`,
      // Ask-and-learn loop: questions the bot could not answer. Tenant-scoped
      // and lifecycle-tracked; the composite index serves the portal's
      // "open gaps for one tenant, newest first" list query.
      `CREATE TABLE IF NOT EXISTS knowledge_gaps (
        id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        question        TEXT NOT NULL,
        answer          TEXT,
        status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
        channel         TEXT NOT NULL DEFAULT 'web',
        lead_id         UUID REFERENCES leads(id) ON DELETE SET NULL,
        conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
        answered_by     TEXT,
        closed_at       TIMESTAMPTZ,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_knowledge_gaps_tenant_status ON knowledge_gaps (tenant_id, status, created_at DESC)`,
      // LLM event audit log: provider failures/recoveries, guardrail
      // violations and rate-limit events. Deliberately has no foreign keys so
      // events survive provider/tenant row deletion. event_type values used
      // by the model layer: provider_failure, provider_down, provider_restored,
      // guardrail_violation, rate_limit_exceeded. detail must never contain
      // API keys, raw upstream bodies or full customer text (sanitized at write).
      `CREATE TABLE IF NOT EXISTS llm_events (
        id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id     TEXT,
        provider_id   UUID,
        provider_name TEXT,
        model         TEXT,
        event_type    TEXT NOT NULL,
        detail        TEXT,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_llm_events_created ON llm_events (created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_llm_events_tenant_type ON llm_events (tenant_id, event_type, created_at DESC)`,
    ],
  },
  {
    version: 8,
    statements: [
      // Leads search/filter performance (#11): the admin leads list filters
      // by tenant + status/date and searches five text columns with
      // ILIKE '%term%' — every one of them a sequential scan without these
      // indexes. The extension was already declared in the base schema;
      // re-declaring it keeps this version self-contained.
      `CREATE EXTENSION IF NOT EXISTS pg_trgm`,
      // Trigram GIN indexes serve the ILIKE search across the searched
      // columns (name/phone/location are the high-cardinality search
      // targets; property_type/purpose stay low-cardinality enums).
      `CREATE INDEX IF NOT EXISTS idx_leads_name_trgm ON leads USING GIN (name gin_trgm_ops)`,
      `CREATE INDEX IF NOT EXISTS idx_leads_phone_trgm ON leads USING GIN (phone gin_trgm_ops)`,
      `CREATE INDEX IF NOT EXISTS idx_leads_location_trgm ON leads USING GIN (location gin_trgm_ops)`,
      // The leads list is tenant-scoped and newest-first; the analytics
      // date-range filters ride the same (tenant_id, created_at) pair.
      `CREATE INDEX IF NOT EXISTS idx_leads_tenant_created ON leads (tenant_id, created_at DESC)`,
      // Status filtering goes through lower(status) = ANY(...) — an
      // expression index on lower(status) serves it (the plain status btree
      // from the base schema does not).
      `CREATE INDEX IF NOT EXISTS idx_leads_status_lower ON leads (lower(status))`,
    ],
  },
];

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

/**
 * Every statement across every migration version, flattened.
 * Kept exported for callers that inspect the full schema in one place.
 */
export const SCHEMA_STATEMENTS = MIGRATIONS.flatMap((migration) => migration.statements);

const SCHEMA_MIGRATIONS_TABLE = "schema_migrations";
const MIGRATION_LOCK_KEY = 20261216;

let migrationPromise = null;

function isMissingRelation(err) {
  return err?.code === "42P01" || /schema_migrations.*does not exist/i.test(err?.message || "");
}

/**
 * Read the highest applied schema version. Returns 0 when the database has
 * never been migrated (the tracking table does not exist yet).
 *
 * @returns {Promise<number>}
 */
export async function getAppliedSchemaVersion() {
  try {
    const result = await query(
      `SELECT COALESCE(MAX(version), 0) AS version FROM ${SCHEMA_MIGRATIONS_TABLE}`,
    );
    return Number(result?.rows?.[0]?.version || 0);
  } catch (err) {
    if (isMissingRelation(err)) return 0;
    throw err;
  }
}

/**
 * Compare the database schema version with the version this build expects.
 * The runtime only reads — applying migrations is a deploy step.
 *
 * @returns {Promise<{ok: boolean, applied: number|null, expected: number, skipped?: boolean}>}
 */
export async function verifySchemaVersion() {
  if (!isDatabaseConfigured()) {
    return { ok: true, applied: null, expected: SCHEMA_VERSION, skipped: true };
  }
  const applied = await getAppliedSchemaVersion();
  return { ok: applied === SCHEMA_VERSION, applied, expected: SCHEMA_VERSION };
}

/**
 * Apply every pending migration version. Safe to call repeatedly: applied
 * versions are skipped, and the work is serialized by a postgres advisory lock.
 *
 * @returns {Promise<{migrated: boolean, version?: number, reason?: string}>}
 */
export async function run() {
  if (migrationPromise) {
    return migrationPromise;
  }
  migrationPromise = (async () => {
    if (!isDatabaseConfigured()) {
      console.warn("DATABASE_URL is not set — skipping database migration, using in-memory fallback store.");
      return { migrated: false, reason: "DATABASE_URL is not set" };
    }

    const client = await getClient();
    try {
      await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_KEY]);
      await client.query(
        `CREATE TABLE IF NOT EXISTS ${SCHEMA_MIGRATIONS_TABLE} (
          version    INTEGER PRIMARY KEY,
          applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )`,
      );

      const appliedRows = await client.query(`SELECT version FROM ${SCHEMA_MIGRATIONS_TABLE}`);
      const applied = new Set((appliedRows?.rows || []).map((row) => Number(row.version)));

      for (const migration of MIGRATIONS) {
        if (applied.has(migration.version)) continue;
        await client.query("BEGIN");
        try {
          for (const statement of migration.statements) {
            await client.query(statement);
          }
          await client.query(
            `INSERT INTO ${SCHEMA_MIGRATIONS_TABLE} (version) VALUES ($1)`,
            [migration.version],
          );
          await client.query("COMMIT");
        } catch (err) {
          await client.query("ROLLBACK").catch(() => {});
          throw err;
        }
      }

      const version = await getAppliedSchemaVersion();
      console.log(`Database migration completed successfully (schema version ${version})`);
      return { migrated: true, version };
    } finally {
      await client
        .query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_KEY])
        .catch(() => {});
      client.release();
    }
  })().catch((err) => {
    // Never cache a failure: the next attempt must be able to retry.
    migrationPromise = null;
    throw err;
  });

  return migrationPromise;
}
